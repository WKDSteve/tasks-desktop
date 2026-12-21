import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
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
const auth = () => ({ authorization: `Bearer ${state().token}` });

test.beforeEach(() => {
  out = tempDir('e2e-foreign-calendars');
  writeFileSync(file(), calendar());
});
test.afterEach(async ({ request }) => {
  const known = (await (await request.get('/api/tasks/calendars', { headers: auth() })).json()) as { sources: { id: string }[] };
  for (const { id } of known.sources) await request.post('/api/tasks/calendars', { data: { remove: id }, headers: auth() });
  removeTree(out);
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
  await expect(block).toHaveAccessibleName(`${TITLE}, 09:30 to 11:00, from the calendar ${NAME}`, { timeout: READ_BUDGET });
  await expect(grid.locator('[data-allday] [data-foreign-event]')).toHaveCount(1);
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
