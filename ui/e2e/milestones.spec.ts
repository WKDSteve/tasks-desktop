import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { zoomTimeline } from './menu';
import { removeFile } from './hub';
import { closeOptions, openOptions } from './options';

// The tile "Milestones" of the statistics and the dialog of one milestone, against the real engine: the files of
// `<area>/ROADMAP/milestones/` are read, the state of each is a word and a mark, and a milestone opens its members.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

const file = (title: string, front: string[], body: string[] = []): string =>
  ['---', `title: "${title}"`, ...front, 'created: 2025-12-01', 'updated: 2025-12-21', '---', '', ...body, ''].join('\n');

// Titles and slugs of this test alone: the vault is shared with every other test.
const LATE = 'E2E milestone that is late';
const AHEAD = 'E2E milestone still ahead';
const REACHED = 'E2E milestone reached by hand';

/** Three milestones for the statistics: one late, one ahead, one reached; the files to take away again. */
function threeStates(): string[] {
  const dir = join(state().vault, 'cascade.nvim', 'ROADMAP', 'milestones');
  mkdirSync(dir, { recursive: true });
  const files = {
    late: join(dir, 'e2e-ms-late.md'),
    ahead: join(dir, 'e2e-ms-ahead.md'),
    reached: join(dir, 'e2e-ms-reached.md'),
  };
  writeFileSync(files.late, file(LATE, ['status: doing', 'due: 2026-01-01', 'includes: [cascade.nvim/eta, lib.nvim/old-done]'], ['What was due long ago.']));
  writeFileSync(files.ahead, file(AHEAD, ['status: doing', 'due: 2099-01-01', 'includes: [lib.nvim/the-plan]']));
  writeFileSync(
    files.reached,
    file(REACHED, ['status: done', 'includes: [lib.nvim/old-done]', 'close: manual', 'reached: 2026-01-02'], ['## Verlauf', '', '- 2026-01-02 reached']),
  );
  return Object.values(files);
}

test('the milestones of the vault stand in the statistics with their state in words', async ({ page }) => {
  const files = threeStates();
  try {
    const problems = await pair(page, '/#view=stats');
    const tile = page.getByRole('region', { name: /^Milestones/ });
    await expect(tile).toBeVisible();
    const row = (title: string) => tile.locator('[data-milestone]').filter({ hasText: title });
    await expect(row(LATE)).toHaveAttribute('data-state', 'overdue');
    await expect(row(LATE).locator('[data-milestone-when]')).toHaveText('overdue, due on 2026-01-01');
    await expect(row(LATE).locator('[data-milestone-progress]')).toHaveText('1 of 2 done');
    await expect(row(AHEAD)).toHaveAttribute('data-state', 'open');
    await expect(row(AHEAD).locator('[data-milestone-when]')).toHaveText('open, due on 2099-01-01');
    await expect(row(REACHED)).toHaveAttribute('data-state', 'reached');
    await expect(row(REACHED).locator('[data-milestone-when]')).toHaveText('reached on 2026-01-02');
    // the order they are read in: what is late before what is ahead, what is reached last
    const titles = await tile.locator('[data-milestone] button').allTextContents();
    const at = (title: string) => titles.indexOf(title);
    expect(at(LATE)).toBeGreaterThanOrEqual(0);
    expect(at(LATE)).toBeLessThan(at(AHEAD));
    expect(at(AHEAD)).toBeLessThan(at(REACHED));
    // a bar a screen reader is told by name
    await expect(row(LATE).getByRole('progressbar', { name: `${LATE}: 50 % done` })).toBeVisible();

    const shots = process.env['W16_SHOTS'];
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the statistics with the milestones, ${scheme}`);
      if (shots) await tile.screenshot({ path: `${shots}/milestones-tile-${scheme}.png` });
    }
    await page.emulateMedia({ colorScheme: 'light' });

    // narrow: the tiles stand under each other and nothing scrolls sideways
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(tile).toBeVisible();
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
    await expectAccessible(page, 'the statistics with the milestones, narrow');
    if (shots) await tile.screenshot({ path: `${shots}/milestones-tile-narrow.png` });
    expect(problems).toEqual([]);
  } finally {
    for (const f of files) removeFile(f);
  }
});

test('a milestone of the statistics opens with its members, and Escape goes back to it', async ({ page }) => {
  const files = threeStates();
  try {
    const problems = await pair(page, '/#view=stats');
    const tile = page.getByRole('region', { name: /^Milestones/ });
    const row = (title: string) => tile.locator('[data-milestone]').filter({ hasText: title });
    const shots = process.env['W16_SHOTS'];
    await row(LATE).getByRole('button', { name: LATE }).click();
    const dialog = page.getByRole('dialog', { name: LATE });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-milestone-state]')).toHaveAttribute('data-milestone-state', 'overdue');
    const open = dialog.locator('[data-member="cascade.nvim/eta"]');
    await expect(open).toHaveAttribute('data-member-state', 'open');
    await expect(dialog.locator('[data-member="lib.nvim/old-done"]')).toHaveAttribute('data-member-state', 'done');
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the dialog of a milestone, ${scheme}`);
      if (shots) await dialog.screenshot({ path: `${shots}/milestone-dialog-${scheme}.png` });
    }
    await page.emulateMedia({ colorScheme: 'light' });
    // Escape closes it and the focus is back on what opened it
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(row(LATE).getByRole('button', { name: LATE })).toBeFocused();
    expect(problems).toEqual([]);
  } finally {
    for (const f of files) removeFile(f);
  }
});

/** A day from today, as the page counts it (the local date). */
function dayFrom(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const SOON = 'E2E milestone due this week';
const SLIPPED = 'E2E milestone that slipped';
const MET = 'E2E milestone met today';

/** Three milestones around today, and a task with a date; the files to take away again (the fixture takes the task). */
function threeDays(): string[] {
  const dir = join(state().vault, 'cascade.nvim', 'ROADMAP', 'milestones');
  mkdirSync(dir, { recursive: true });
  const files = {
    soon: join(dir, 'e2e-ms-days-soon.md'),
    slipped: join(dir, 'e2e-ms-days-slipped.md'),
    met: join(dir, 'e2e-ms-days-met.md'),
  };
  // the fixture vault has no task with a date, and the timeline draws days only around tasks that have one (the fixture
  // takes this one away after the test)
  writeFileSync(
    join(state().vault, 'cascade.nvim', 'ROADMAP', 'tasks', 'e2e-ms-days-dated-task.md'),
    ['---', 'title: E2E milestone days dated task', 'status: open', `start: ${dayFrom(-5)}`, `due: ${dayFrom(6)}`, `created: ${dayFrom(0)}`, `updated: ${dayFrom(0)}`, '---', '', 'A dated task.', ''].join('\n'),
  );
  writeFileSync(files.soon, file(SOON, ['status: doing', `due: ${dayFrom(2)}`, 'includes: [cascade.nvim/eta]']));
  writeFileSync(files.slipped, file(SLIPPED, ['status: doing', `due: ${dayFrom(-2)}`, 'includes: [cascade.nvim/eta]']));
  writeFileSync(files.met, file(MET, ['status: done', `due: ${dayFrom(1)}`, 'includes: [lib.nvim/old-done]', 'close: manual', `reached: ${dayFrom(0)}`]));
  return Object.values(files);
}

test('the milestones stand on their days in the timeline, the state as a shape and in words; close ones stand as one', async ({ page }) => {
  const files = threeDays();
  try {
    // Room for a mark per day in the week, beside the rail.
    await page.setViewportSize({ width: 1440, height: 800 });
    const problems = await pair(page, '/#view=timeline');
    const shots = process.env['W16_SHOTS'];
    const lane = page.locator('[data-timeline-milestones]');
    await expect(lane).toBeVisible();
    await expect(lane.locator('.label')).toContainText('Milestones');
    // in the month the days are narrower than a mark: the three neighbours stand as one, which opens the list of them
    const several = lane.locator('[data-milestone-several]').first();
    await expect(several).toHaveAttribute('data-milestone-several', /^[2-9]$/);
    if (shots) await page.locator('section.timeline .scroll').screenshot({ path: `${shots}/milestones-several.png` });
    await several.click();
    const list = page.locator('[data-milestone-list]');
    await expect(list.getByRole('button', { name: `Milestone ${MET}: reached on ${dayFrom(0)}` })).toBeVisible();
    await expectAccessible(page, 'the list of the milestones of one place');
    if (shots) await list.screenshot({ path: `${shots}/milestones-several-list.png` });
    await page.keyboard.press('Escape');
    await expect(several).toBeFocused();
    // in the week each has its own place
    await zoomTimeline(page, 'week');
    const mark = (title: string, kind: 'due' | 'reached') => lane.locator(`[data-milestone-mark][data-kind="${kind}"]`).and(page.getByRole('button', { name: new RegExp(`^Milestone ${title}:`) }));
    await expect(mark(SOON, 'due')).toHaveAttribute('data-state', 'open');
    await expect(mark(SOON, 'due')).toHaveAccessibleName(`Milestone ${SOON}: open, due on ${dayFrom(2)}`);
    await expect(mark(SOON, 'due').locator('.sign')).toHaveText('◇');
    await expect(mark(SLIPPED, 'due')).toHaveAccessibleName(`Milestone ${SLIPPED}: overdue, due on ${dayFrom(-2)}`);
    await expect(mark(SLIPPED, 'due').locator('.sign')).toHaveText('◇!');
    await expect(mark(MET, 'reached')).toHaveAccessibleName(`Milestone ${MET}: reached on ${dayFrom(0)}`);
    await expect(mark(MET, 'reached').locator('.sign')).toHaveText('◆');
    await expect(mark(MET, 'due')).toHaveAccessibleName(`Milestone ${MET}: target day ${dayFrom(1)}, reached on ${dayFrom(0)}`);
    // each on its day: what slipped is left of today, what is due is right of it
    const x = async (title: string, kind: 'due' | 'reached') => (await mark(title, kind).boundingBox())!.x;
    expect(await x(SLIPPED, 'due')).toBeLessThan(await x(MET, 'reached'));
    expect(await x(MET, 'reached')).toBeLessThan(await x(MET, 'due'));
    expect(await x(MET, 'due')).toBeLessThan(await x(SOON, 'due'));
    await mark(MET, 'reached').scrollIntoViewIfNeeded();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the timeline with the milestones, ${scheme}`);
      if (shots) await page.locator('section.timeline .scroll').screenshot({ path: `${shots}/milestones-timeline-${scheme}.png` });
    }
    await page.emulateMedia({ colorScheme: 'light' });
    // a mark is reached with the keyboard and opens the milestone; Escape gives the focus back
    await mark(SOON, 'due').focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: SOON });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(mark(SOON, 'due')).toBeFocused();

    await page.setViewportSize({ width: 390, height: 800 });
    await expect(lane).toBeVisible();
    await mark(MET, 'reached').scrollIntoViewIfNeeded();
    await expectAccessible(page, 'the timeline with the milestones, narrow');
    if (shots) await page.locator('section.timeline .scroll').screenshot({ path: `${shots}/milestones-timeline-narrow.png` });
    expect(problems).toEqual([]);
  } finally {
    for (const f of files) removeFile(f);
  }
});

test('the milestones stand on their days in the calendar', async ({ page }) => {
  const files = threeDays();
  try {
    const problems = await pair(page, '/#view=calendar');
    const shots = process.env['W16_SHOTS'];
    const calendar = page.locator('section.calendar');
    const cell = (day: string) => calendar.locator(`td[data-day="${day}"]`);
    const chip = (day: string, title: string) => cell(day).getByRole('button', { name: new RegExp(`^Milestone ${title}:`) });
    await expect(chip(dayFrom(0), MET)).toHaveText(`◆${MET}`);
    await expect(chip(dayFrom(0), MET)).toHaveAccessibleName(`Milestone ${MET}: reached on ${dayFrom(0)}`);
    // a day of the next month may not be on view: the ones of this month are
    const sameMonth = (days: number) => dayFrom(days).slice(0, 7) === dayFrom(0).slice(0, 7);
    if (sameMonth(2)) await expect(chip(dayFrom(2), SOON)).toHaveText(`◇${SOON}`);
    if (sameMonth(-2)) await expect(chip(dayFrom(-2), SLIPPED)).toHaveText(`◇!${SLIPPED}`);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the calendar with the milestones, ${scheme}`);
      if (shots) {
        await chip(dayFrom(0), MET).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${shots}/milestones-calendar-${scheme}.png` });
      }
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await chip(dayFrom(0), MET).click();
    await expect(page.getByRole('dialog', { name: MET })).toBeVisible();
    await page.keyboard.press('Escape');

    // narrow: the marks are still there and named
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(chip(dayFrom(0), MET)).toBeVisible();
    await expectAccessible(page, 'the calendar with the milestones, narrow');
    if (shots) {
      await chip(dayFrom(0), MET).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${shots}/milestones-calendar-narrow.png` });
    }
    expect(problems).toEqual([]);
  } finally {
    for (const f of files) removeFile(f);
  }
});

test('a milestone is made with its members, changed and reached by hand, and the engine says what holds it', async ({ page }) => {
  const dir = join(state().vault, 'cascade.nvim', 'ROADMAP', 'milestones');
  const made = join(dir, 'e2e-ms-form-made.md');
  removeFile(made);
  const shots = process.env['W16_SHOTS'];
  try {
    const problems = await pair(page, '/#view=stats');
    const tile = page.getByRole('region', { name: /^Milestones/ });
    await tile.getByRole('button', { name: 'New milestone' }).click();
    const form = page.getByRole('dialog', { name: 'New milestone' });
    await expect(form).toBeVisible();
    // nothing typed: the send says what is missing and goes there
    await form.getByRole('button', { name: 'Create milestone' }).click();
    const title = form.getByRole('textbox', { name: /^Title|^Name/ });
    await expect(title).toHaveAttribute('aria-invalid', 'true');
    await expect(title).toBeFocused();
    await title.fill('E2E ms form made');
    await form.locator('[data-milestone-field="area"]').selectOption('cascade.nvim');
    await form.locator('[data-milestone-field="due"]').fill(dayFrom(3));
    await form.getByRole('radio', { name: 'by hand' }).check();
    // a member by the keys alone: typed, chosen with Enter
    const search = form.getByRole('combobox', { name: /^Search tasks/ });
    await search.fill('cascade.nvim/eta');
    await search.press('Enter');
    await expect(form.locator('[data-milestone-members] [data-member="cascade.nvim/eta"]')).toBeVisible();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the form of a milestone, ${scheme}`);
      if (shots) await form.screenshot({ path: `${shots}/milestone-form-${scheme}.png` });
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await form.getByRole('button', { name: 'Create milestone' }).click();
    await expect(form).toBeHidden({ timeout: 15_000 });
    await expect.poll(() => readFileSync(made, 'utf8')).toContain('cascade.nvim/eta');
    const row = tile.locator('[data-milestone="cascade.nvim/e2e-ms-form-made"]');
    await expect(row.locator('[data-milestone-when]')).toHaveText(`open, due on ${dayFrom(3)}`, { timeout: 15_000 });

    // by hand it is not reached while a member is open: the engine names it
    // it stands open after it was made, to be looked over
    const dialog = page.getByRole('dialog', { name: 'E2E ms form made' });
    await expect(dialog.getByRole('button', { name: 'Edit' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Mark as reached' }).click();
    await expect(dialog.locator('[data-milestone-refused]')).toContainText('Not saved: "E2E ms form made"', { timeout: 15_000 });
    await expect(dialog.locator('[data-milestone-refused]')).toContainText('not done');
    await expectAccessible(page, 'the dialog of a milestone that is held open');
    if (shots) await dialog.screenshot({ path: `${shots}/milestone-refused.png` });

    // changed: another day, and the member that holds it for one that is finished is refused nowhere
    await dialog.getByRole('button', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit milestone' });
    await edit.locator('[data-milestone-field="due"]').fill(dayFrom(5));
    await page.setViewportSize({ width: 390, height: 800 });
    await expectAccessible(page, 'the form of a milestone, narrow');
    if (shots) await edit.screenshot({ path: `${shots}/milestone-form-narrow.png` });
    await page.setViewportSize({ width: 1280, height: 720 });
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit).toBeHidden({ timeout: 15_000 });
    await expect(dialog).toContainText(dayFrom(5), { timeout: 15_000 });
    await expect(dialog.getByRole('button', { name: 'Edit' })).toBeFocused();
    expect(readFileSync(made, 'utf8')).toContain(`due: ${dayFrom(5)}`);
    expect(problems).toEqual([]);
  } finally {
    removeFile(made);
  }
});

/** Finish a task past the page, as another client does: with the confirm token of what finishing it would do. */
function finish(page: Page, id: string): Promise<{ status: number; text: string }> {
  return page.evaluate(
    async ({ token, id }) => {
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
      const preview = (await (await fetch(`/api/tasks/done_preview?id=${id}`, { headers })).json()) as { confirm?: string };
      const r = await fetch('/api/tasks/ops', { method: 'POST', headers, body: JSON.stringify({ ops: [{ op: 'done', id, confirm: preview.confirm }] }) });
      return { status: r.status, text: await r.text() };
    },
    { token: state().token, id },
  );
}

test('a milestone that is reached is congratulated on once: in one of two windows, and not again after a reload', async ({ page, context }) => {
  const dir = join(state().vault, 'cascade.nvim', 'ROADMAP', 'milestones');
  mkdirSync(dir, { recursive: true });
  const cheered = join(dir, 'e2e-ms-cheer.md');
  const slug = 'e2e-ms-cheer-the-last-task';
  writeFileSync(
    join(state().vault, 'cascade.nvim', 'ROADMAP', 'tasks', `${slug}.md`),
    ['---', 'title: E2E ms cheer the last task', 'status: open', `created: ${dayFrom(0)}`, `updated: ${dayFrom(0)}`, '---', '', 'The last one.', ''].join('\n'),
  );
  writeFileSync(cheered, file('E2E ms cheer', ['status: doing', `includes: [cascade.nvim/${slug}]`]));
  const shots = process.env['W16_SHOTS'];
  try {
    const other = await context.newPage();
    // what each window was told of the milestone; in the list nothing but the congratulation asks for the milestones
    const heard = new Map<Page, string[]>([page, other].map((p) => [p, []]));
    for (const [p, states] of heard) {
      p.on('response', (r) => {
        if (new URL(r.url()).pathname !== '/api/tasks/milestones' || r.status() !== 200) return;
        void r.json().then(
          (doc: { items: { id: string; status: string }[] }) => states.push(doc.items.find((m) => m.id === 'cascade.nvim/e2e-ms-cheer')?.status ?? 'none'),
          () => undefined,
        );
      });
    }
    const last = () => [...heard.values()].map((states) => states.at(-1));
    const problems = await pair(page, '/#view=list');
    const otherProblems = await pair(other, '/#view=list');
    // both looked while the milestone was not reached
    await expect.poll(last, { timeout: 15_000 }).toEqual(['doing', 'doing']);
    const words = (p: Page) => p.locator('[data-milestone-reached] [role="status"]');
    await expect(words(page)).toBeEmpty();

    // the last member is finished: the engine reaches the milestone, both windows hear of it
    const answer = await finish(page, `cascade.nvim/${slug}`);
    expect(answer.status, answer.text).toBe(200);
    expect(answer.text).toContain('milestones_reached');
    await expect.poll(last, { timeout: 15_000 }).toEqual(['done', 'done']);
    const told = async (): Promise<number> => (await Promise.all([page, other].map((p) => words(p).textContent()))).filter((x) => x?.includes('E2E ms cheer')).length;
    await expect.poll(told, { timeout: 15_000 }).toBe(1);
    // both have looked: it stays at one
    await page.waitForTimeout(500);
    expect(await told()).toBe(1);

    const winner = (await words(page).textContent())?.includes('E2E ms cheer') ? page : other;
    await expect(words(winner)).toContainText('Milestone reached: E2E ms cheer. Well done!');
    for (const scheme of ['light', 'dark'] as const) {
      await winner.emulateMedia({ colorScheme: scheme });
      await expectAccessible(winner, `the congratulation, ${scheme}`);
      if (shots) await winner.screenshot({ path: `${shots}/milestone-cheer-${scheme}.png` });
    }
    await winner.emulateMedia({ colorScheme: 'light' });
    await winner.setViewportSize({ width: 390, height: 800 });
    if (shots) await winner.screenshot({ path: `${shots}/milestone-cheer-narrow.png` });
    // no view that loads on demand was opened here: the dialog brings the words of the views with it
    const cheer = winner.getByRole('region', { name: 'Milestones reached' });
    await cheer.getByRole('button', { name: 'Show E2E ms cheer' }).click();
    const dialog = winner.getByRole('dialog', { name: 'E2E ms cheer' });
    await expect(dialog.locator('[data-milestone-state]')).toContainText('reached');
    await winner.keyboard.press('Escape');
    await expect(cheer.getByRole('button', { name: 'Show E2E ms cheer' })).toBeFocused();
    await cheer.getByRole('button', { name: 'Close' }).click();
    await expect(words(winner)).toBeEmpty();

    // a reload has nothing to say
    const looks = heard.get(winner)!.length;
    await winner.reload();
    await expect(winner.getByRole('menubar')).toBeVisible();
    await expect.poll(() => heard.get(winner)!.length, { timeout: 15_000 }).toBeGreaterThan(looks);
    await winner.waitForTimeout(500);
    await expect(words(winner)).toBeEmpty();
    expect([...problems, ...otherProblems]).toEqual([]);
  } finally {
    removeFile(cheered);
  }
});

test('switched off in the options, a milestone that is reached is not asked about and not congratulated on', async ({ page }) => {
  const dir = join(state().vault, 'cascade.nvim', 'ROADMAP', 'milestones');
  mkdirSync(dir, { recursive: true });
  const quiet = join(dir, 'e2e-ms-quiet.md');
  const slug = 'e2e-ms-quiet-the-last-task';
  writeFileSync(
    join(state().vault, 'cascade.nvim', 'ROADMAP', 'tasks', `${slug}.md`),
    ['---', 'title: E2E ms quiet the last task', 'status: open', `created: ${dayFrom(0)}`, `updated: ${dayFrom(0)}`, '---', '', 'The last one.', ''].join('\n'),
  );
  writeFileSync(quiet, file('E2E ms quiet', ['status: doing', `includes: [cascade.nvim/${slug}]`]));
  const shots = process.env['W16_SHOTS'];
  try {
    let asked = 0;
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/tasks/milestones') asked += 1;
    });
    const problems = await pair(page, '/#view=list');
    await expect.poll(() => asked, { timeout: 15_000 }).toBeGreaterThan(0);
    const options = await openOptions(page, 'look');
    const cheer = options.getByRole('checkbox', { name: 'Congratulate when a milestone is reached' });
    await expect(cheer).toBeChecked();
    await cheer.uncheck();
    await cheer.scrollIntoViewIfNeeded();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the switch of the congratulation, ${scheme}`);
      if (shots) await page.screenshot({ path: `${shots}/milestone-cheer-switch-${scheme}.png` });
    }
    await closeOptions(page);
    asked = 0;
    const answer = await finish(page, `cascade.nvim/${slug}`);
    expect(answer.status, answer.text).toBe(200);
    expect(answer.text).toContain('milestones_reached');
    // the list is read again, the milestones are not: longer than a look waits after a change
    await expect(page.getByText('E2E ms quiet the last task')).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(3000);
    expect(asked).toBe(0);
    await expect(page.locator('[data-milestone-reached] [role="status"]')).toBeEmpty();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      if (shots) await page.screenshot({ path: `${shots}/milestone-cheer-off-${scheme}.png` });
    }
    expect(problems).toEqual([]);
  } finally {
    removeFile(quiet);
  }
});
