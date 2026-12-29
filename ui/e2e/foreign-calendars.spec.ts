import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { removeTree, tempDir } from '../web/tmp.mjs';

// The calendar of another program against the real hub and the real engine: an .ics file is added in the dialog, its
// events stand in the week and the month in light and dark, their details name the calendar and link out, the switch
// hides them over a reload, a file that is gone is said with what was read before, and the source goes again. Nothing of
// an event gets into the vault. The titles are invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
/** How long an answer may take (the engine reads each source, and a call it may wait behind). */
const READ_BUDGET = 15_000;
const TITLE = 'Quarterly fair with Contoso';
const NAME = 'Outlook e2e';

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}
const calendar = (): string =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//example//e2e//EN',
    'BEGIN:VEVENT',
    'UID:e2e-one@example.org',
    `DTSTART:${today()}T093000`,
    `DTEND:${today()}T110000`,
    `SUMMARY:${TITLE}`,
    'URL:https://calendar.example.org/event/1',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:e2e-two@example.org',
    `DTSTART;VALUE=DATE:${today()}`,
    'SUMMARY:Trade day',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');

let out = '';
const file = (): string => join(out, 'outlook.ics');
/** The day file an event of today is taken over into (the area is chosen in the form). */
const dayFile = (): string => join(state().vault, 'lib.nvim', 'TIME', `${today().replace(/(....)(..)(..)/, '$1-$2-$3')}.md`);
const auth = () => ({ authorization: `Bearer ${state().token}` });

test.beforeEach(() => {
  out = tempDir('e2e-foreign-calendars');
  writeFileSync(file(), calendar());
});
test.afterEach(async ({ request }) => {
  const known = (await (await request.get('/api/tasks/calendars', { headers: auth() })).json()) as { sources: { id: string }[] };
  for (const { id } of known.sources) await request.post('/api/tasks/calendars', { data: { remove: id }, headers: auth() });
  removeTree(out);
  removeFile(dayFile());
});

async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=calendar');
  await expect(page.locator('[data-foreign-manage]')).toBeVisible({ timeout: READ_BUDGET });
  return problems;
}

async function add(page: Page): Promise<void> {
  await page.locator('[data-foreign-manage]').click();
  const dialog = page.getByRole('dialog', { name: 'Other calendars' });
  await expect(dialog.locator('[data-foreign-none]')).toBeVisible({ timeout: READ_BUDGET });
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the dialog of the other calendars, ${colorScheme}`);
  }
  await dialog.getByLabel('Name', { exact: true }).fill(NAME);
  await dialog.locator('[data-foreign-field="path"]').fill(file());
  await dialog.locator('[data-foreign-field="icon"]').selectOption('outlook');
  await dialog.locator('[data-foreign-field="path"]').press('Enter');
  await expect(dialog.locator('[data-foreign-added]')).toContainText(NAME, { timeout: READ_BUDGET });
  await dialog.locator('[data-foreign-close]').click();
  await expect(dialog).toBeHidden();
}

/** Every file of the vault that names `text`. */
function filesWith(dir: string, text: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith('.md'))
    .map((f) => join(f.parentPath, f.name))
    .filter((path) => readFileSync(path, 'utf8').includes(text));
}

test('calendar: the events of an .ics file beside the own ones, hidden, stale and gone again', async ({ page }) => {
  test.slow();
  const problems = await open(page);
  await add(page);

  // the month, then the week with its hour grid
  await expect(page.locator('td [data-foreign-event]')).toHaveCount(2, { timeout: READ_BUDGET });
  await page.locator('.calendar .mode.push select').selectOption('week');
  const grid = page.locator('[data-timegrid="week"]');
  const block = grid.locator('[data-col] [data-foreign-event]');
  await expect(block).toHaveAccessibleName(`${TITLE}, 09:30 to 11:00, source: ${NAME}`, { timeout: READ_BUDGET });
  await expect(grid.locator('[data-allday] [data-foreign-event]')).toHaveCount(1);
  // its symbol, and its link beside it, which lies on it and is hit where it is drawn
  await expect(block.locator('[data-source-icon="outlook"]')).toBeVisible();
  const out2 = grid.getByRole('link', { name: `Open ${TITLE} at calendar.example.org` });
  await expect(out2).toHaveAttribute('href', 'https://calendar.example.org/event/1');
  await out2.click({ trial: true });
  const [linkBox, blockBox] = [await out2.boundingBox(), await block.boundingBox()];
  expect(linkBox!.y + linkBox!.height).toBeLessThanOrEqual(blockBox!.y + blockBox!.height + 1);
  expect(linkBox!.x).toBeGreaterThanOrEqual(blockBox!.x - 3);
  // it lies inside its column, on the right of it
  const [col, box] = [await block.locator('xpath=..').boundingBox(), await block.boundingBox()];
  expect(box!.x).toBeGreaterThan(col!.x + col!.width / 2);
  expect(box!.x + box!.width).toBeLessThanOrEqual(col!.x + col!.width + 1);
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the week with another calendar, ${colorScheme}`);
  }

  // the details, by the keyboard
  await block.press('Enter');
  const details = page.getByRole('dialog', { name: TITLE });
  await expect(details.locator('[data-foreign-from]')).toHaveText(NAME);
  await expect(details.locator('[data-foreign-link]')).toHaveAttribute('href', 'https://calendar.example.org/event/1');
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the details of an event, ${colorScheme}`);
  }
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(block).toBeFocused();

  // hidden, also after the page is loaded again
  await page.getByRole('checkbox', { name: NAME }).uncheck();
  await expect(page.locator('[data-foreign-event]')).toHaveCount(0);
  await page.reload();
  const box2 = page.getByRole('checkbox', { name: NAME });
  await expect(box2).not.toBeChecked({ timeout: READ_BUDGET });
  await expect(page.locator('[data-foreign-event]')).toHaveCount(0);
  await box2.check();
  await expect(page.locator('td [data-foreign-event]')).toHaveCount(2, { timeout: READ_BUDGET });

  // the file is gone: said, and what was read before stays
  removeTree(out);
  expect(existsSync(file())).toBe(false);
  await page.locator('[data-foreign-again]').click();
  await expect(page.locator('[data-foreign-error]')).toContainText('the file is not there', { timeout: READ_BUDGET });
  await expect(page.locator('td [data-foreign-event]')).toHaveCount(2);

  // taken away, after a question
  await page.locator('[data-foreign-manage]').click();
  const dialog = page.getByRole('dialog', { name: 'Other calendars' });
  await dialog.locator('[data-foreign-remove]').click();
  await dialog.locator('[data-foreign-sure]').click();
  await expect(dialog.locator('[data-foreign-none]')).toBeVisible({ timeout: READ_BUDGET });
  await expect(page.locator('[data-foreign-event]')).toHaveCount(0);

  expect(filesWith(state().vault, 'Contoso')).toEqual([]);
  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('calendar: an event is taken over as an entry of the own calendar, once and only when it is saved', async ({ page }) => {
  test.slow();
  const problems = await open(page);
  await add(page);
  await page.locator('.calendar .mode.push select').selectOption('day');
  const grid = page.locator('[data-timegrid="day"]');
  const block = grid.locator('[data-col] [data-foreign-event]');
  await expect(block).toBeVisible({ timeout: READ_BUDGET });

  // a whole day has no time: the details say so, and the key reaches the button
  await grid.locator('[data-allday] [data-foreign-event]').press('t');
  const details = page.locator('[data-foreign-dialog]');
  await expect(details.locator('[data-foreign-why]')).toContainText('has no time to take over');
  await expect(details.locator('[data-foreign-take]')).toHaveAttribute('aria-disabled', 'true');
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `an event that cannot be taken over, ${colorScheme}`);
  }
  await details.locator('[data-foreign-details-close]').click();

  // the form, filled; nothing is written before it is saved
  await block.press('t');
  const form = page.locator('[data-time-dialog]');
  await expect(form.locator('[data-time-title]')).toHaveValue(TITLE, { timeout: READ_BUDGET });
  await expect(form.locator('[data-time-start]')).toHaveValue('09:30');
  await expect(form.locator('[data-time-end]')).toHaveValue('11:00');
  await expect(form.locator('[data-time-origin]')).toContainText('ics.outlook-e2e');
  expect(existsSync(dayFile())).toBe(false);
  await form.locator('[data-time-area]').selectOption('lib.nvim');
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: READ_BUDGET });
  await expect.poll(() => (existsSync(dayFile()) ? readFileSync(dayFile(), 'utf8') : ''), { timeout: READ_BUDGET }).toMatch(/09:30-11:00 work: Quarterly fair with Contoso .*source=ics\.outlook-e2e/);

  // an entry like any other, and the event is known as taken
  await expect(grid.locator('[data-col] [data-time-entry]')).toHaveCount(1, { timeout: READ_BUDGET });
  await expect(block).toHaveAccessibleName(/already one of your entries/, { timeout: READ_BUDGET });
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `an event taken over, ${colorScheme}`);
  }
  await block.press('t');
  await expect(details.locator('[data-foreign-why]')).toContainText('already one of your entries');
  await expect(form).toBeHidden();

  // the plan of Worktime: the entry takes the column up to the lane of the other calendars, neither lies over the other
  await details.locator('[data-foreign-details-close]').click();
  // in the same page, without loading it again: what the calendar read goes on in the other view
  await page.goto('/#view=worktime');
  const day = today().replace(/(....)(..)(..)/, '$1-$2-$3');
  await page.locator(`td[data-day="${day}"]`).click();
  const plan = page.locator(`[data-worktime-plan="${day}"]`);
  const own = plan.locator('[data-col] .entry[data-time-entry]');
  const other = plan.locator('[data-col] [data-foreign-event]');
  await expect(own).toHaveCount(1, { timeout: READ_BUDGET });
  await expect(other).toHaveCount(1, { timeout: READ_BUDGET });
  const [a, b, col] = [(await own.boundingBox())!, (await other.boundingBox())!, (await plan.locator('[data-col]').boundingBox())!];
  expect(a.x + a.width).toBeLessThanOrEqual(b.x);
  expect(a.width + b.width).toBeGreaterThan(col.width - 8);

  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('calendar: an event becomes a meeting once: the form is filled, and a second time its meeting opens', async ({ page }) => {
  test.slow();
  const problems = await open(page);
  await add(page);
  await page.locator('.calendar .mode.push select').selectOption('day');
  const block = page.locator('[data-timegrid="day"] [data-col] [data-foreign-event]');
  await expect(block).toBeVisible({ timeout: READ_BUDGET });
  await block.press('Enter');
  const details = page.locator('[data-foreign-dialog]');
  const meet = details.locator('[data-foreign-meet]');
  await expect(meet).toHaveText('Take over as a meeting …');
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `an event that can become a meeting, ${colorScheme}`);
  }
  await meet.click();
  const form = page.getByRole('dialog', { name: 'New meeting' });
  await expect(form.locator('[data-meeting-title]')).toHaveValue(TITLE, { timeout: READ_BUDGET });
  expect(filesWith(state().vault, 'Contoso')).toEqual([]);
  await form.locator('[data-meeting-create]').click();
  await expect(form).toBeHidden({ timeout: READ_BUDGET });
  await expect.poll(() => filesWith(state().vault, 'Contoso').length, { timeout: READ_BUDGET }).toBe(1);
  const made = filesWith(state().vault, 'Contoso')[0]!;
  try {
    const text = readFileSync(made, 'utf8');
    expect(text).toMatch(/^time: "?09:30"?$/m);
    expect(text).toMatch(/^duration: "?90m"?$/m);
    expect(text).toMatch(/^online: "?https:\/\/calendar\.example\.org\/event\/1"?$/m);
    expect(text).toMatch(/^source: .*\d{4}-\d{2}-\d{2}"?$/m);

    // its page closed, the same event again: no second meeting, the one there opens
    const id = made.replaceAll('\\', '/').split('/').pop()!.replace(/\.md$/, '');
    await page.reload();
    await page.locator('.calendar .mode.push select').selectOption('day');
    await expect(block).toBeVisible({ timeout: READ_BUDGET });
    await block.press('Enter');
    await expect(meet).toHaveText('Open the meeting', { timeout: READ_BUDGET });
    await expect(meet).toHaveAttribute('data-foreign-meet', new RegExp(id));
    await meet.click();
    await expect(page.getByRole('dialog', { name: TITLE })).toBeVisible({ timeout: READ_BUDGET });
    expect(filesWith(state().vault, 'Contoso')).toHaveLength(1);
  } finally {
    removeFile(made);
  }
  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('a calendar is released to paired phones in its dialog, off at first, and taken back', async ({ page, request }) => {
  const problems = await open(page);
  await add(page);
  const day = today().replace(/(....)(..)(..)/, '$1-$2-$3');
  const told = async (): Promise<string[]> => {
    const doc = (await (await request.get(`/api/tasks/calendar_released?from=${day}&to=${day}`, { headers: auth() })).json()) as { sources: { name: string; events: { title: string }[] }[] };
    return doc.sources.flatMap((s) => s.events.map((e) => `${s.name}: ${e.title}`));
  };
  expect(await told()).toEqual([]);
  await page.locator('[data-foreign-manage]').click();
  const box = page.getByRole('checkbox', { name: `Show the calendar ${NAME} on paired phones` });
  await expect(box).not.toBeChecked();
  await box.check();
  await expect.poll(told, { timeout: READ_BUDGET }).toEqual(expect.arrayContaining([`${NAME}: ${TITLE}`]));
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the dialog with a released calendar, ${colorScheme}`);
    if (process.env.SHOT_DIR) await page.getByRole('dialog', { name: 'Other calendars' }).screenshot({ path: join(process.env.SHOT_DIR, `released-${colorScheme}.png`) });
  }
  // kept over a reload, and taken back
  await page.reload();
  await page.locator('[data-foreign-manage]').click({ timeout: READ_BUDGET });
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect.poll(told, { timeout: READ_BUDGET }).toEqual([]);
  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});
