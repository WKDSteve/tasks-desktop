import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { removeTree, tempDir } from '../web/tmp.mjs';
import { withEnd } from './time-form';

// The layer "time" of the calendar (calendar entries that are no meetings) against the real hub and the real engine: a
// time-blocks/1 file (as casedesk's `:Cases worklog blocks` writes it) is a trial run first and imported on confirm, its
// entries stand in the lane of the week with the work of the day under its name, a second import changes nothing, an
// entry opened is changed and removed through the form. Every rule is the engine's: the test reads the day file it
// wrote. The case numbers and titles are invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** How long a write may take to be answered (the engine's 5 s for a call, and a call it may wait behind). */
const WRITE_BUDGET = 15_000;

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const dayFile = (): string => join(state().vault, 'lib.nvim', 'TIME', `${today()}.md`);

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

/** The day files of today in every area of the vault: a new entry goes to the area the page names first, not to this test's. */
const dayFilesOfToday = (): string[] =>
  readdirSync(state().vault, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => join(state().vault, d.name, 'TIME', `${today()}.md`))
    .filter((f) => existsSync(f));

// The day files of other areas that were there before a test: the entry a test makes in one of them is taken out again by
// its line, never the whole file (it may be the person's own); a file the test made is removed.
let daysBefore = new Set<string>();
const OWN_TITLES = ['Slack messages', 'Joined between', 'Typed call'];
test.beforeEach(() => {
  daysBefore = new Set(dayFilesOfToday());
});
test.afterEach(() => {
  if (existsSync(dayFile())) removeFile(dayFile());
  for (const f of dayFilesOfToday()) {
    if (f === dayFile()) continue;
    if (!daysBefore.has(f)) {
      removeFile(f);
      continue;
    }
    const lines = readFileSync(f, 'utf8').split(/\r?\n/);
    const kept = lines.filter((l) => !OWN_TITLES.some((t) => l.includes(t)));
    if (kept.length !== lines.length) writeFileSync(f, kept.join('\n'));
  }
});

test('time: a time-blocks/1 file is a trial run, imported on confirm, shown in the lane of the week, changed and removed', async ({ page }) => {
  const dir = tempDir('time-e2e');
  const file = join(dir, 'blocks.json');
  writeFileSync(
    file,
    JSON.stringify({
      schema: 'time-blocks/1',
      source: 'casedesk',
      days: [today()],
      entries: [
        { date: today(), start: '09:00', end: '10:15', type: 'work', title: 'SAP 100001', tags: ['sap-100001'], key: 'm:1', certainty: 'likely' },
        { date: today(), start: '11:00', end: '11:15', type: 'work', title: 'CS 0200002', tags: ['cs-0200002'], key: 'm:2', certainty: 'measured' },
      ],
    }),
  );
  try {
    const problems = await pair(page, '/#view=calendar');
    await page.locator('[data-time-import-open]').click();
    const dialog = page.getByRole('dialog', { name: 'Import calendar entries' });
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-time-import-area]').selectOption('lib.nvim');
    await dialog.locator('[data-time-file]').setInputFiles(file);

    // the trial run: two would be added, nothing is written yet
    await expect(dialog.locator('[data-time-import-summary]')).toContainText('2 new');
    expect(existsSync(dayFile())).toBe(false);
    await expectAccessible(page, 'the trial run of an import of calendar entries');

    // confirmed: the day file is there, with the source and the key of each entry
    await dialog.locator('[data-time-import-run]').click();
    await expect(dialog.locator('[data-time-import-done]')).toBeVisible({ timeout: WRITE_BUDGET });
    const written = readFileSync(dayFile(), 'utf8');
    expect(written).toContain('- 09:00-10:15 work: SAP 100001 #sap-100001 {source=casedesk key=m:1 certainty=likely');
    expect(written).toContain('- 11:00-11:15 work: CS 0200002 #cs-0200002 {source=casedesk key=m:2 certainty=measured');
    await dialog.locator('[data-time-import-close]').click();
    await expect(dialog).toBeHidden();

    // the week: the entries in the lane, the work of the day under its name
    await page.getByRole('combobox', { name: 'Show' }).selectOption('week');
    const grid = page.locator('[data-timegrid="week"]');
    await expect(grid).toBeVisible();
    const first = grid.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
    await expect(first).toBeVisible();
    await expect(grid.locator(`[data-time-sums="${today()}"]`)).toHaveText('Work: 1:30 h');
    await expectAccessible(page, 'the week of the calendar with calendar entries');

    // again: nothing to change
    await page.locator('[data-time-import-open]').click();
    await dialog.locator('[data-time-import-area]').selectOption('lib.nvim');
    await dialog.locator('[data-time-file]').setInputFiles(file);
    await expect(dialog.locator('[data-time-import-summary]')).toContainText('2 unchanged');
    await expect(dialog.locator('[data-time-import-run]')).toBeDisabled();
    await dialog.locator('[data-time-import-close]').click();

    // the form: a title changed by hand (an import of the day leaves it then), then the entry removed
    await first.click();
    const form = page.getByRole('dialog', { name: 'Calendar entry' });
    await expect(form).toBeVisible();
    await expect(form.locator('[data-time-origin]')).toContainText('from casedesk');
    await form.locator('[data-time-title]').fill('SAP 100001 checked');
    await form.locator('[data-time-save]').click();
    await expect(form).toBeHidden({ timeout: WRITE_BUDGET });
    await expect.poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET }).toContain('work: SAP 100001 checked #sap-100001');
    await expect(first).toHaveAttribute('aria-label', /changed by hand/, { timeout: WRITE_BUDGET });

    await first.click();
    await expect(form).toBeVisible();
    await form.locator('[data-time-remove]').click();
    await expect(form).toBeHidden({ timeout: WRITE_BUDGET });
    await expect.poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET }).not.toContain('SAP 100001');

    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    removeTree(dir);
  }
});

// The note of an entry reads as Markdown in its form: a link relative to the day file opens the task over the form, a file
// the page shows nowhere stays text, one press makes it the field, which grows with its text; no finding of axe.
for (const theme of ['light', 'dark'] as const) {
  test(`time: the note of an entry is read with its links and written in a field that grows (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(
      dayFile(),
      ['- 09:00-10:00 work: Alpha', '  **Prepared**, see [a finished one](../ROADMAP/tasks/no-such-task.md),', '  [the page](https://example.org/x) and [the slides](slides.pdf)', ''].join('\n'),
    );
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=calendar');
    await page.getByRole('combobox', { name: 'Show' }).selectOption('day');
    const entry = page.locator(`[data-timegrid="day"] .entry[data-time-entry="lib.nvim/${today()}#1"]`);
    await expect(entry).toHaveAttribute('aria-label', /has a note/);
    await entry.click();
    const form = page.getByRole('dialog', { name: 'Calendar entry' });
    const note = form.locator('[data-time-note-text]');
    await expect(note.locator('strong')).toHaveText('Prepared');
    await expect(note.getByRole('link')).toHaveText(['a finished one', 'the page']);
    await expect(note.getByRole('link', { name: 'the page' })).toHaveAttribute('target', '_blank');
    // in sight, as it is read: below the edge of the dialog axe takes the first link with a fragment for a skip link
    await note.scrollIntoViewIfNeeded();
    await expect(note.getByRole('link', { name: 'a finished one' })).toBeInViewport();
    await expectAccessible(page, `the note of an entry, read (${theme})`);

    await form.locator('[data-time-note-edit]').click();
    const field = form.locator('[data-time-note]');
    await expect(field).toBeFocused();
    const before = (await field.boundingBox())!.height;
    await field.fill(Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n'));
    await expect.poll(async () => (await field.boundingBox())!.height).toBeGreaterThan(before + 40);
    await expectAccessible(page, `the note of an entry, written (${theme})`);
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

// The gaps of a day: the button of the day view lists the stretches between the entries, a text in a gap's field makes an
// entry over exactly that stretch (the engine writes it), the gap is gone after it; light and dark, no finding of axe.
for (const theme of ['light', 'dark'] as const) {
  test(`time: the gaps of the day are listed and filled with a free text (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(dayFile(), ['- 09:00-10:00 work: Alpha', '- 11:00-12:00 work: Beta', ''].join('\n'));
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=calendar');
    await page.getByRole('combobox', { name: 'Show' }).selectOption('day');
    await expect(page.locator('[data-timegrid="day"]')).toBeVisible();
    await page.locator('[data-time-gaps-open]').click();
    const row = page.locator('[data-time-gap="10:00"]');
    await expect(row).toContainText('10:00–11:00 (1h)');
    await expectAccessible(page, `the gaps of the day (${theme})`);

    await row.locator('input').fill('Slack messages');
    await row.locator('input').press('Enter');
    await expect.poll(() => dayFilesOfToday().map((f) => readFileSync(f, 'utf8')).join('\n'), { timeout: WRITE_BUDGET }).toContain('10:00-11:00 work: Slack messages');
    await expect(page.locator('[data-time-gap]')).toHaveCount(0, { timeout: WRITE_BUDGET });
    await expect(page.locator('[data-time-gaps-none]')).toBeVisible();
    // the focus went on to the sentence that is left, not to the page's body
    await expect(page.locator('[data-time-gaps-none]')).toBeFocused();
    await expectAccessible(page, `no gap left (${theme})`);
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

// The form of an entry joins its neighbours: "join the one before" sets the beginning a minute after the end of the entry before,
// "up to the next one" the end a minute before the beginning of the next; the engine writes the entry.
for (const theme of ['light', 'dark'] as const) {
  test(`time: the form joins the entry before and the next one (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(dayFile(), ['- 09:00-10:00 work: Alpha', '- 11:00-12:00 work: Beta', ''].join('\n'));
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=calendar');
    await page.getByRole('combobox', { name: 'Show' }).selectOption('day');
    await expect(page.locator('[data-timegrid="day"]')).toBeVisible();
    await page.locator('[data-time-new]').click();
    const form = page.getByRole('dialog', { name: 'Calendar entry' });
    await expect(form).toBeVisible();
    await form.locator('[data-time-start]').fill('10:30');
    await withEnd(form);
    await form.locator('[data-time-end]').fill('10:45');
    await form.locator('[data-time-title]').fill('Joined between');

    await form.locator('[data-time-start-prev]').click();
    await expect(form.locator('[data-time-start]')).toHaveValue('10:01');
    await form.locator('[data-time-end-next]').click();
    await expect(form.locator('[data-time-end]')).toHaveValue('10:59');
    await expectAccessible(page, `the form with its joint buttons (${theme})`);

    await form.locator('[data-time-save]').click();
    await expect(form).toBeHidden({ timeout: WRITE_BUDGET });
    await expect
      .poll(() => dayFilesOfToday().map((f) => readFileSync(f, 'utf8')).join('\n'), { timeout: WRITE_BUDGET })
      .toContain('10:01-10:59 work: Joined between');
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

// The types of the entries: the choice in the form is grouped by the categories of the engine, a customer call is made
// through it and written as that type, the entries of one category share a colour and differ by their mark, the legend
// explains the marks; light and dark, no finding of axe.
for (const theme of ['light', 'dark'] as const) {
  test(`time: the types are grouped, marked and counted as work time (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(
      dayFile(),
      ['- all-day vacation', '- 09:00-10:00 meeting: Alpha', '- 10:00-11:00 internal_call: Beta', '- 12:00-12:30 lunch_break', '- 13:00-13:30 online_training: Course', ''].join('\n'),
    );
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=calendar');
    await page.getByRole('combobox', { name: 'Show' }).selectOption('day');
    await expect(page.locator('[data-timegrid="day"]')).toBeVisible();
    const entries = page.locator('[data-timegrid="day"] .entry[data-time-entry]');
    await expect(entries).toHaveCount(4);
    await expect(entries.nth(0)).toHaveClass(/tc-work_time/);
    await expect(entries.nth(1)).toHaveClass(/tc-work_time/);
    await expect(entries.nth(2)).toHaveClass(/tc-break/);
    await expect(entries.nth(0)).toContainText('M ');
    await expect(entries.nth(1)).toContainText('I ');
    await expect(entries.nth(2)).toContainText('L ');
    await expect(entries.nth(3)).toHaveClass(/tc-work_time/);
    await expect(entries.nth(3)).toContainText('OT ');
    await expect(page.locator('[data-time-legend]')).toContainText('Remote customer call');
    // the day view names every type of the day on its own (the week adds the types that count as work up)
    await expect(page.locator('[data-time-sums]').first()).toContainText('Meeting: 1:00 h · Internal call: 1:00 h · Online training: 0:30 h · Lunch break: 0:30 h');
    await expectAccessible(page, `the types in the grid (${theme})`);

    await page.locator('[data-time-new]').click();
    const form = page.getByRole('dialog', { name: 'Calendar entry' });
    await expect(form).toBeVisible();
    const choice = form.locator('[data-time-type]');
    await expect(choice.locator('optgroup')).toHaveCount(4);
    await expect(choice.locator('optgroup').first().locator('option')).toHaveCount(8);
    await expect(choice.locator('option[value="administrative"]')).toHaveCount(1);
    await choice.selectOption('customer_call');
    await form.locator('[data-time-start]').fill('15:00');
    await withEnd(form);
    await form.locator('[data-time-end]').fill('15:30');
    await form.locator('[data-time-title]').fill('Typed call');
    await expectAccessible(page, `the form with the grouped types (${theme})`);
    await form.locator('[data-time-save]').click();
    await expect(form).toBeHidden({ timeout: WRITE_BUDGET });
    await expect
      .poll(() => dayFilesOfToday().map((f) => readFileSync(f, 'utf8')).join('\n'), { timeout: WRITE_BUDGET })
      .toContain('15:00-15:30 customer_call: Typed call');
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}
