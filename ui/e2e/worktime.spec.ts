import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { withEnd } from './time-form';

// The view Worktime of the tab Office against the real hub and the real engine: a day file of calendar entries gives
// the hours of the day in the month (the engine's `time_stats`), a day opens its plan in quarter hours, a click there
// makes an entry of a quarter hour through the form (the test reads the day file the engine wrote), a drag the quarter
// hours it covers, an open entry is dragged with the pointer, and the year is a heatmap. The case numbers and titles are invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

/** Where a block lies in its column, in px from the top: as drawn, not as its style says. */
async function placeOf(block: Locator): Promise<number> {
  const [box, col] = [(await block.boundingBox())!, (await block.locator('xpath=ancestor::*[@data-col][1]').boundingBox())!];
  return box.y - col.y;
}

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** How long a write may take to be answered (the engine's 5 s for a call, and a call it may wait behind). */
const WRITE_BUDGET = 15_000;
/** The height of a minute in the hour grid (24 px a half hour). */
const PX_PER_MIN = 24 / 30;
/** The height of an open entry: one line, as high as any button (a quarter hour of the grid is lower). */
const LINE = 24;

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

test.afterEach(() => {
  if (existsSync(dayFile())) removeFile(dayFile());
});

test('worktime: the hours of a day in the month, a click in its plan makes a quarter hour, a drag a span, the year a heatmap', async ({ page }) => {
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(dayFile(), ['---', `date: ${today()}`, '---', '', '- 09:00-10:15 work: SAP 300003 #sap-300003', ''].join('\n'));
  const problems = await pair(page, '/#view=worktime');

  // the month: the engine's hours of the day on its tile
  const tile = page.locator(`td[data-day="${today()}"]`);
  await expect(tile.locator('.hours')).toHaveText('1:15', { timeout: WRITE_BUDGET });
  await expect(tile).toHaveAttribute('aria-label', /1:15 h work/);
  await expectAccessible(page, 'the month of Worktime');

  // the plan of the day: the entry in the hour grid of one day
  await tile.click();
  const plan = page.locator(`[data-worktime-plan="${today()}"]`);
  const entry = plan.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(entry).toBeVisible();
  // the entry at the top, so that the hours below it that the test clicks and drags are on the screen: the plan
  // opens at 08:00 (`WorktimeView`), and in a short window "if needed" would leave the 09:00 entry at the bottom edge,
  // with 11:05 below it
  await entry.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const col = plan.locator(`[data-col="${today()}"]`);
  const at = async (minutes: number): Promise<{ x: number; y: number }> => {
    // the top of the entry is 09:00; an hour without an entry is empty time over the whole width of the column
    const e = (await entry.boundingBox())!;
    const c = (await col.boundingBox())!;
    return { x: c.x + c.width * 0.8, y: e.y + (minutes - 9 * 60) * PX_PER_MIN + 2 };
  };

  // a click at 11:05: the quarter hour 11:00-11:15, written through the form
  const click = await at(11 * 60 + 5);
  await page.mouse.click(click.x, click.y);
  const form = page.getByRole('dialog', { name: 'Calendar entry' });
  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-start]')).toHaveValue('11:00');
  await withEnd(form);
  await expect(form.locator('[data-time-end]')).toHaveValue('11:15');
  await form.locator('[data-time-area]').selectOption('lib.nvim');
  await form.locator('[data-time-title]').fill('SAP 300003 call');
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: WRITE_BUDGET });
  await expect.poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET }).toContain('- 11:00-11:15 work: SAP 300003 call');
  // the tile reads the figures again
  await expect(tile.locator('.hours')).toHaveText('1:30', { timeout: WRITE_BUDGET });
  await expectAccessible(page, 'the plan of a day in Worktime');

  // a drag from 13:10 to 14:20: the quarter hours 13:00-14:30, the form only (cancelled)
  const from = await at(13 * 60 + 10);
  const to = await at(14 * 60 + 20);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-start]')).toHaveValue('13:00');
  await expect(form.locator('[data-time-end]')).toHaveValue('14:30');
  await form.locator('[data-time-cancel]').click();
  await expect(form).toBeHidden();

  // the year: a heatmap of the days, today among the darkest
  await page.locator('[data-worktime-span]').selectOption('year');
  await expect(page.locator('[data-worktime-year] table.heat')).toHaveCount(12);
  await expect(page.locator(`[data-worktime-year] td[data-day="${today()}"]`)).toHaveClass(/level-4/);
  await expectAccessible(page, 'the year of Worktime');

  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('worktime: a line of the quick entry says what it does, ends the running entry and begins its own, Undo gives both back', async ({ page }) => {
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(dayFile(), ['---', `date: ${today()}`, '---', '', '- 09:00-12:00 meeting: Round 300010', ''].join('\n'));
  const problems = await pair(page, '/#view=worktime');
  const quick = page.getByRole('form', { name: 'Quick entry' });
  await quick.getByLabel('Area').selectOption('lib.nvim');
  const said = quick.locator('[data-worktime-quick-said]');
  await quick.getByLabel('Quick entry').fill('10:32 SAP 300011 beginnen #sap-300011');
  // the engine rounds, reads the tag and names the entry that ends; nothing is written yet
  await expect(said).toHaveText(/^From 10:30, open · .+: SAP 300011 #sap-300011\. “Round 300010” ends at 10:30\.$/, { timeout: WRITE_BUDGET });
  expect(readFileSync(dayFile(), 'utf8')).toContain('- 09:00-12:00 meeting: Round 300010');
  await expectAccessible(page, 'the quick entry of Worktime');
  await page.keyboard.press('Enter');
  await expect.poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET }).toContain('- 10:30- work: SAP 300011 #sap-300011');
  expect(readFileSync(dayFile(), 'utf8')).toContain('- 09:00-10:30 meeting: Round 300010');
  await expect(quick.getByLabel('Quick entry')).toHaveValue('', { timeout: WRITE_BUDGET });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET }).toContain('- 09:00-12:00 meeting: Round 300010');
  expect(readFileSync(dayFile(), 'utf8')).not.toContain('300011');

  // a line without a time is refused at the field once it is left
  await quick.getByLabel('Quick entry').fill('SAP 300012');
  await quick.locator('[data-worktime-quick-end]').focus();
  await expect(said).toContainText('HH:MM', { timeout: WRITE_BUDGET });
  await expect(quick.getByLabel('Quick entry')).toHaveAttribute('aria-invalid', 'true');
  await expectAccessible(page, 'a refused line of the quick entry');
  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

/** The day `n` days from `day` (ISO dates, by the calendar). */
const plusDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The same day a month away, or the last day of a shorter month. */
function plusMonth(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

test('worktime: the plan steps a day with its arrows and the span with the double arrows, the view above goes with it', async ({ page }) => {
  const problems = await pair(page, '/#view=worktime');
  await page.locator('[data-worktime-span]').selectOption('week');
  const now = today();
  await page.locator(`td[data-day="${now}"]`).click();
  const plan = page.locator('[data-worktime-plan]');
  await expect(plan).toHaveAttribute('data-worktime-plan', now);
  await expectAccessible(page, 'the plan of a day with its arrows');
  const heading = page.locator('[data-worktime-heading]');
  const week = await heading.textContent();

  // a day back and on, then past the Sunday: the week above goes with it, the plan stays open on the new day
  await plan.locator('[data-worktime-plan-prev]').click();
  await expect(plan).toHaveAttribute('data-worktime-plan', plusDays(now, -1));
  await plan.locator('[data-worktime-plan-next]').click();
  await expect(plan).toHaveAttribute('data-worktime-plan', now);
  const toMonday = 7 - ((new Date(`${now}T00:00:00Z`).getUTCDay() + 6) % 7);
  for (let i = 0; i < toMonday; i += 1) {
    const before = await plan.getAttribute('data-worktime-plan');
    await plan.locator('[data-worktime-plan-next]').click();
    await expect(plan).toHaveAttribute('data-worktime-plan', plusDays(before!, 1));
  }
  const monday = plusDays(now, toMonday);
  await expect(heading).not.toHaveText(week!);
  await expect(page.locator('td.chosen')).toHaveAttribute('data-day', monday);

  // the double arrows go by the span: a week to the same weekday, then a month to the same day (or the last of the month)
  await plan.locator('[data-worktime-plan-on]').click();
  await expect(plan).toHaveAttribute('data-worktime-plan', plusDays(monday, 7));
  await page.locator('[data-worktime-span]').selectOption('month');
  await expect(plan).toHaveAttribute('data-worktime-plan', plusDays(monday, 7));
  await expect(plan.locator('[data-worktime-plan-back]')).toHaveAccessibleName('A month back');
  await plan.locator('[data-worktime-plan-back]').click();
  await expect(plan).toHaveAttribute('data-worktime-plan', plusMonth(plusDays(monday, 7), -1));
  // Shift and a click on an arrow: the same jump
  await plan.locator('[data-worktime-plan-next]').click({ modifiers: ['Shift'] });
  await expect(plan).toHaveAttribute('data-worktime-plan', plusMonth(plusMonth(plusDays(monday, 7), -1), 1));
  await plan.locator('[data-worktime-plan-today]').click();
  await expect(plan).toHaveAttribute('data-worktime-plan', now);
  await expect(page.locator('td.chosen')).toHaveAttribute('data-day', now);

  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('worktime: an open entry of today counts up to now, runs in the plan, and "End now" gives it its end', async ({ page }) => {
  // the engine counts with the clock of this machine: begun an hour ago (n/a in the first hour of the day)
  const d = new Date();
  const minutes = d.getHours() * 60 + d.getMinutes();
  if (minutes < 70) {
    console.log('n/a  the first hour of the day has no hour before it');
    return;
  }
  const hhmm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const start = hhmm(minutes - 60);
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(dayFile(), ['---', `date: ${today()}`, '---', '', `- ${start}- work: SAP 300004 open #sap-300004`, ''].join('\n'));
  const problems = await pair(page, '/#view=worktime');

  // the month: the engine counted it up to now (an hour, a minute more when the clock turned meanwhile)
  const tile = page.locator(`td[data-day="${today()}"]`);
  await expect(tile.locator('.hours')).toHaveText(/^1:0[0-2]$/, { timeout: WRITE_BUDGET });

  // the plan: the block is open and runs
  await tile.click();
  const plan = page.locator(`[data-worktime-plan="${today()}"]`);
  const entry = plan.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(entry).toHaveAttribute('data-open', '');
  await expect(entry).toHaveAttribute('data-running', '');
  await expect(entry).toHaveAccessibleName(new RegExp(`${start}–end open`));
  // one line at its beginning, however long it runs, at the right of the column; the line says how long
  await expect(entry).toHaveCSS('height', `${LINE}px`);
  expect(Math.abs((await placeOf(entry)) - (minutes - 60) * PX_PER_MIN)).toBeLessThan(1);
  await expect(entry.locator('[data-span]')).toHaveText(new RegExp(`^${start}→….*1:0[0-2]$`));
  const [box, col] = [(await entry.boundingBox())!, (await plan.locator('[data-col]').boundingBox())!];
  expect(Math.abs(box.x + box.width - (col.x + col.width))).toBeLessThan(4);
  expect(box.x).toBeGreaterThan(col.x + col.width / 2);
  await expectAccessible(page, 'an open entry in the plan of a day');

  // "End now": the end of now, the entry is closed
  await page.locator('[data-worktime-end]').click();
  await expect
    .poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET })
    .toMatch(new RegExp(`- ${start}-\\d\\d:\\d\\d work: SAP 300004 open`));
  await expect(entry).not.toHaveAttribute('data-open');

  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

// An open entry dragged with the pointer late in the day: begun at 18:30, it is 23:50 on the clock of the page. It runs for
// 5 h 20 min, which would not fit below 18:40 if its length held it; only its beginning is written and it stays open.
// While it is dragged it is drawn as it stands after the drop: one line on its own day, and in the week over another day
// one at the right of that day. Put back where it was, it writes nothing. Light and dark, no finding of
// axe during the drag and after it.
for (const theme of ['light', 'dark'] as const) {
  test(`worktime: an open entry is dragged late in the day, its beginning moves and it stays open (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(dayFile(), ['---', `date: ${today()}`, '---', '', '- 18:30- work: SAP 300005 late #sap-300005', ''].join('\n'));
    const late = new Date();
    late.setHours(23, 50, 0, 0);
    await page.clock.setFixedTime(late);
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=worktime');
    const writes: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops') writes.push(r.postData() ?? '');
    });

    await page.locator(`td[data-day="${today()}"]`).click();
    const plan = page.locator(`[data-worktime-plan="${today()}"]`);
    const entry = plan.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
    await expect(entry).toHaveAttribute('data-open', '');
    // the whole block in view, in the grid and in the window (the plan stands below the month)
    await entry.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const px = (minutes: number): string => `${minutes * PX_PER_MIN}px`;
    await expect(entry).toHaveCSS('top', px(18 * 60 + 30));
    expect(Math.abs((await placeOf(entry)) - (18 * 60 + 30) * PX_PER_MIN)).toBeLessThan(1);
    await expect(entry).toHaveCSS('height', `${LINE}px`);
    // dashed all round, but for the edge with the colour of its type; no edge to pull
    await expect(entry).toHaveCSS('border-style', 'dashed dashed dashed solid');
    await expect(entry.locator('[data-time-resize]')).toHaveCount(0);

    // half an hour down: past 18:40, where the length it runs for would have stopped it
    const box = (await entry.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + 8;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 30 * PX_PER_MIN, { steps: 5 });
    // on its way: one line at the new beginning, as it is drawn after the drop
    await expect(entry).toHaveCSS('top', px(19 * 60));
    await expect(entry).toHaveCSS('height', `${LINE}px`);
    await expectAccessible(page, `an open entry on its way (${theme})`);
    await page.mouse.up();
    await expect.poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET }).toContain('- 19:00- work: SAP 300005 late #sap-300005');
    await expect(entry).toHaveAccessibleName(/19:00–end open/, { timeout: WRITE_BUDGET });
    await expect(entry).toHaveCSS('top', px(19 * 60));
    await expect(entry).toHaveCSS('height', `${LINE}px`);
    await expectAccessible(page, `an open entry after its drag (${theme})`);
    expect(writes).toHaveLength(1);

    // the week of the calendar: over a day without entries it is drawn at the right, where it would stand
    await page.goto('/#view=calendar');
    await page.getByRole('combobox', { name: 'Show' }).selectOption('week');
    const grid = page.locator('[data-timegrid="week"]');
    const block = grid.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
    await expect(block).toBeVisible();
    expect(Math.abs((await placeOf(block)) - 19 * 60 * PX_PER_MIN)).toBeLessThan(1);
    await block.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // by its date: the block on its way over the column is an `.entry` too
    const empty = await grid.locator(`[data-col]:not([data-col="${today()}"]):not(:has(.entry))`).first().getAttribute('data-col');
    const other = grid.locator(`[data-col="${empty}"]`);
    const from = (await block.boundingBox())!;
    const to = (await other.boundingBox())!;
    const start = { x: from.x + from.width / 2, y: from.y + 8 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, start.y, { steps: 5 });
    const ghost = other.locator('[data-time-ghost]');
    await expect(ghost).toBeVisible();
    const way = (await ghost.boundingBox())!;
    expect(way.width).toBeGreaterThan(to.width * 0.25);
    expect(Math.abs(way.x + way.width - (to.x + to.width))).toBeLessThan(4);
    expect(way.height).toBeLessThan(LINE + 2);
    // back to where it was picked up: nothing to write, and no click that opens the form
    await page.mouse.move(start.x, start.y, { steps: 5 });
    await expect(ghost).toHaveCount(0);
    await page.mouse.up();
    await expect(page.getByRole('dialog', { name: 'Calendar entry' })).toBeHidden();
    await expect(block).toHaveAccessibleName(/19:00–end open/);
    // a write goes out in the same turn as the release: a round trip to the page is after it
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
    expect(writes).toHaveLength(1);

    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

// An entry of which only the end is known (`- -10:00 work: ...`, capability `time_open_start`): one line that ends at its
// end, dashed and on the right; a drag moves that end and leaves the beginning open; the form gives it a beginning, and
// makes a new one of the kind. Light and dark, no finding of axe.
for (const theme of ['light', 'dark'] as const) {
  test(`worktime: an entry with an open beginning stands at its end, is dragged by it and gets its beginning in the form (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(dayFile(), ['---', `date: ${today()}`, '---', '', '- -10:00 work: SAP 300006 review #sap-300006', ''].join('\n'));
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=worktime');
    await page.locator(`td[data-day="${today()}"]`).click();
    const plan = page.locator(`[data-worktime-plan="${today()}"]`);
    const entry = plan.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
    await expect(entry).toHaveAttribute('data-open-start', '');
    await expect(entry).toHaveAccessibleName(/beginning open–10:00/);
    await expect(entry.locator('[data-span]')).toHaveText('…→10:00');
    await entry.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // its lower edge is at 10:00, one line high, at the right of the column
    await expect(entry).toHaveCSS('height', `${LINE}px`);
    expect(Math.abs((await placeOf(entry)) + LINE - 600 * PX_PER_MIN)).toBeLessThan(1);
    await expect(entry).toHaveCSS('border-style', 'dashed dashed dashed solid');
    const [box, col] = [(await entry.boundingBox())!, (await plan.locator('[data-col]').boundingBox())!];
    expect(Math.abs(box.x + box.width - (col.x + col.width))).toBeLessThan(4);
    expect(box.x).toBeGreaterThan(col.x + col.width / 2);
    await expectAccessible(page, `an entry with an open beginning (${theme})`);

    // half an hour down: the end moves, no beginning is written
    const [x, y] = [box.x + box.width / 2, box.y + 8];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 30 * PX_PER_MIN, { steps: 5 });
    await expect(entry).toHaveCSS('height', `${LINE}px`);
    await page.mouse.up();
    await expect.poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET }).toContain('- -10:30 work: SAP 300006 review #sap-300006');
    await expect(entry).toHaveAccessibleName(/beginning open–10:30/, { timeout: WRITE_BUDGET });

    // the form: the beginning is open there too; given one, the entry is a plain range
    const form = page.getByRole('dialog', { name: 'Calendar entry' });
    await entry.click();
    await expect(form.locator('[data-time-start-is-open]')).toBeVisible();
    await expect(form.locator('[data-time-start-open]')).toHaveAttribute('aria-pressed', 'true');
    await expectAccessible(page, `the form of an entry with an open beginning (${theme})`);
    await form.locator('[data-time-start-open]').click();
    await form.locator('[data-time-start]').fill('09:15');
    await form.locator('[data-time-save]').click();
    await expect(form).toBeHidden({ timeout: WRITE_BUDGET });
    await expect.poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET }).toContain('- 09:15-10:30 work: SAP 300006 review #sap-300006');
    await expect(entry).not.toHaveAttribute('data-open-start');

    // and back again, from the form
    await entry.click();
    await form.locator('[data-time-start-open]').click();
    await form.locator('[data-time-save]').click();
    await expect(form).toBeHidden({ timeout: WRITE_BUDGET });
    await expect.poll(() => readFileSync(dayFile(), 'utf8'), { timeout: WRITE_BUDGET }).toContain('- -10:30 work: SAP 300006 review #sap-300006');

    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

// The categories of the engine in the month: the total counts the types that count as work time (not the lunch break),
// the sums per category stand under it, a day of PTO is marked as an absence; light and dark, no finding of axe.
for (const theme of ['light', 'dark'] as const) {
  test(`worktime: the sums per category and a day of PTO (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(
      dayFile(),
      ['---', `date: ${today()}`, '---', '', '- 09:00-10:00 meeting: Alpha', '- 10:00-11:00 customer_call: Beta', '- 12:00-12:30 lunch_break', '- all-day pto', ''].join('\n'),
    );
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=worktime');
    const tile = page.locator(`td[data-day="${today()}"]`);
    await expect(tile.locator('.hours')).toHaveText('2:00', { timeout: WRITE_BUDGET });
    await expect(tile).toHaveAttribute('aria-label', /PTO/);
    const sums = page.locator('[data-worktime-categories]');
    await expect(sums).toContainText('Work time: 2:00 h');
    await expect(sums).toContainText('Breaks: 0:30 h');
    await expect(sums).toContainText('Absence: 1 d');
    await expect(page.locator('[data-time-legend]')).toBeAttached();
    await expectAccessible(page, `the month with the sums per category (${theme})`);
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

// The statistics below the plan: the hours by type of the period shown, per tag, per weekday and over the day, each with
// a table of the same figures; a tag cuts the plan to its entries; a free window is counted by the engine. Light and
// dark, no finding of axe.
for (const theme of ['light', 'dark'] as const) {
  test(`worktime: the statistics by type and tag, a tag cuts the plan, a free window (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(
      dayFile(),
      ['---', `date: ${today()}`, '---', '', '- 09:00-10:30 work: Figures one #sap-300011', '- 10:30-11:00 meeting: Figures two #sap-300012', '- 12:00-12:30 lunch_break', ''].join('\n'),
    );
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=worktime');
    await expect(page.locator(`td[data-day="${today()}"] .hours`)).toHaveText('2:00', { timeout: WRITE_BUDGET });
    await page.locator('[data-worktime-figures] > summary').click();
    const main = page.locator('[data-time-bars="figures-main"]');
    await expect(main.locator('[data-seg]')).toHaveCount(3);
    // the tallest bar fills its column, a type as high as its share: 90 of 150 minutes
    const heights = await main.locator('[data-seg]').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
    expect(heights[0]! / heights.reduce((n, h) => n + h, 0)).toBeCloseTo(0.6, 1);
    await expectAccessible(page, `the statistics of Worktime as charts (${theme})`);
    await main.getByRole('button', { name: 'As table' }).click();
    await expect(main.locator(`tr[data-time-bar="${today()}"] td`)).toHaveText(['2:00', '1:30', '0:30', '0:30']);
    await expectAccessible(page, `the statistics of Worktime as a table (${theme})`);
    await expect(page.locator('[data-time-bars="figures-quarters"] tbody tr')).toHaveCount(16);

    // a tag: the plan opens with its entries alone
    const tag = page.locator('[data-figures-tag="sap-300011"]');
    await expect(tag.locator('td').first()).toHaveText('1:30');
    await tag.getByRole('button').click();
    const plan = page.locator(`[data-worktime-plan="${today()}"]`);
    await expect(plan).toContainText('Figures one');
    await expect(plan).not.toContainText('Figures two');
    await expectAccessible(page, `the plan cut to a tag (${theme})`);
    await page.locator('[data-worktime-only-off]').click();
    await expect(plan).toContainText('Figures two');

    // a free window: today alone
    await page.locator('[data-figures-window]').selectOption('free');
    await page.locator('[data-figures-from]').fill(today());
    await page.locator('[data-figures-to]').fill(today());
    await expect(main.locator('tbody tr')).toHaveCount(1);

    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

// The week says two figures per day, the whole time entered and the paid one, and their sum under the row: a lunch break
// within the work is taken off (the sums per type of the engine cannot say this). Light and dark, no finding of axe.
for (const theme of ['light', 'dark'] as const) {
  test(`worktime: the week shows the whole and the paid time of a day and of the week (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(dayFile(), ['---', `date: ${today()}`, '---', '', '- 09:00-17:25 work: Alpha', '- 12:00-12:40 lunch_break', ''].join('\n'));
    await page.addInitScript((th) => {
      localStorage.setItem('tasks-desktop.theme', th);
      localStorage.setItem('tasks-desktop.worktime', 'week');
    }, theme);
    const problems = await pair(page, '/#view=worktime');
    const tile = page.locator(`td[data-day="${today()}"]`);
    await expect(tile.locator('[data-worktime-whole]')).toHaveText('8:25', { timeout: WRITE_BUDGET });
    await expect(tile.locator('[data-worktime-net]')).toHaveText('paid 7:45');
    await expect(page.locator('[data-worktime-weeksum]')).toHaveText('Week: 8:25 h entered · 7:45 h paid');
    await page.locator('[data-worktime-grid]').screenshot({ path: test.info().outputPath(`week-${theme}.png`) });
    if (process.env.SHOT_DIR) await page.locator('section.worktime').screenshot({ path: join(process.env.SHOT_DIR, `week-${theme}.png`) });
    await expectAccessible(page, `the week with the whole and the paid time (${theme})`);
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}
