import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { removeTree, tempDir } from '../web/tmp.mjs';

// "Write as ICS file" of Worktime against the real hub and the real engine: the button opens the dialog, a wrong folder
// is refused and nothing is written, a good one gets the file with times only, the titles go in when the person says so,
// and the target can be forgotten while the file stays. The case number and the title are invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
/** How long a write may take to be answered (the engine's 5 s for a call, and a call it may wait behind). */
const WRITE_BUDGET = 15_000;
const TITLE = 'SAP 300877 export';

/** A day of its own, ten days ahead: the other specs write into the day file of today. */
const day = (): string => {
  const d = new Date();
  d.setDate(d.getDate() + 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayFile = (): string => join(state().vault, 'lib.nvim', 'TIME', `${day()}.md`);
let out = '';

test.beforeEach(() => {
  out = tempDir('e2e-time-export');
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(dayFile(), ['---', `date: ${day()}`, 'tz: Europe/Berlin', '---', '', `- 09:00-10:15 work: ${TITLE} #sap-300877`, ''].join('\n'));
});

test.afterEach(async ({ request }) => {
  const forgotten = await request.post('/api/tasks/time_export', { data: { remove: true }, headers: { authorization: `Bearer ${state().token}` } });
  if (existsSync(dayFile())) removeFile(dayFile());
  removeTree(out);
  expect(forgotten.ok()).toBe(true);
});

async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=worktime');
  await page.locator('[data-worktime-export]').click();
  return problems;
}

test('worktime: the entries as a calendar file, busy first, titles on request, and the target forgotten', async ({ page }) => {
  const problems = await open(page);
  const dialog = page.getByRole('dialog', { name: 'Calendar file' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-time-export-state]')).toContainText('No file is set yet', { timeout: WRITE_BUDGET });
  await expect(dialog.locator('[data-time-export-titles="busy"]')).toBeChecked();
  await expect(dialog.locator('[data-time-export-auto]')).not.toBeChecked();
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the dialog of the calendar file, ${colorScheme}`);
  }

  // no whole path: said at the field, before the hub is asked
  await dialog.locator('[data-time-export-field="folder"]').fill('calendar');
  await dialog.locator('[data-time-export-write]').click();
  await expect(dialog.locator('[data-time-export-field="folder"]')).toBeFocused();
  await expect(dialog.locator('[data-time-export-problem]')).toBeVisible();

  // times only
  const file = join(out, 'worktime.ics');
  await dialog.locator('[data-time-export-field="folder"]').fill(out);
  await dialog.locator('[data-time-export-write]').click();
  await expect(dialog.locator('[data-time-export-written]')).toBeVisible({ timeout: WRITE_BUDGET });
  const busy = readFileSync(file, 'utf8');
  expect(busy).toMatch(/^BEGIN:VCALENDAR\r\n/);
  expect(busy).toContain(day().replaceAll('-', ''));
  expect(busy).not.toContain('300877');

  // the titles, because the person says so; nothing but the file is left in the folder
  await dialog.locator('[data-time-export-titles="full"]').check();
  await dialog.locator('[data-time-export-write]').click();
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain(TITLE);
  expect(readdirSync(out)).toEqual(['worktime.ics']);

  // the target is kept over a reload, and forgotten on request; the file stays
  await expect(dialog.locator('[data-time-export-write]')).toBeEnabled();
  await page.reload();
  await page.locator('[data-worktime-export]').click();
  await expect(dialog.locator('[data-time-export-field="folder"]')).toHaveValue(out, { timeout: WRITE_BUDGET });
  await expect(dialog.locator('[data-time-export-titles="full"]')).toBeChecked();
  await dialog.locator('[data-time-export-remove]').click();
  await expect(dialog.locator('[data-time-export-state]')).toContainText('No file is set yet', { timeout: WRITE_BUDGET });
  expect(existsSync(file)).toBe(true);

  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('worktime: a folder that is not there is refused in the dialog, in the words of the hub', async ({ page }) => {
  await open(page);
  const dialog = page.getByRole('dialog', { name: 'Calendar file' });
  await expect(dialog.locator('[data-time-export-state]')).toContainText('No file is set yet', { timeout: WRITE_BUDGET });
  await dialog.locator('[data-time-export-field="folder"]').fill(join(out, 'gone'));
  await dialog.locator('[data-time-export-write]').click();
  await expect(dialog.locator('[data-time-export-failed]')).toContainText('folder', { timeout: WRITE_BUDGET });
  await expect(dialog.locator('[data-time-export-written]')).toHaveCount(0);
  expect(readdirSync(out)).toEqual([]);
});
