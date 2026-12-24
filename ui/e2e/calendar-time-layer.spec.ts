import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { closeOptions, openOptions } from './options';

// The layer "Time" of the calendar against the real hub and the real engine: its switch and its type filter are there
// again after a reload, and Options takes the whole layer out of the calendar and brings it back. An all-day entry four
// days ago, so that no test of today tidies its day file away.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const d = new Date();
d.setDate(d.getDate() - 4);
const DAY = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const file = (): string => join(state().vault, 'lib.nvim', 'TIME', `${DAY}.md`);

test.beforeEach(() => {
  mkdirSync(dirname(file()), { recursive: true });
  writeFileSync(file(), '- 09:00-10:00 work: Layer case\n');
});
test.afterEach(() => removeFile(file()));

test('the layer Time: switch and filter stay after a reload, Options takes it out and brings it back', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=calendar');
  const shown = page.locator('[data-calendar-time]');
  const type = page.locator('[data-calendar-time-type]');
  const entry = page.locator(`[data-time-entry="lib.nvim/${DAY}#1"]`);
  const openDay = async (): Promise<void> => {
    await page.getByRole('combobox', { name: 'Show' }).selectOption('day');
    await expect(page.locator('[data-timegrid="day"]')).toBeVisible();
    for (let i = 0; i < 4; i += 1) await page.getByRole('button', { name: 'Back' }).click();
  };
  await openDay();
  await expect(entry).toBeVisible();
  await type.selectOption('break');
  await expect(entry).toHaveCount(0);

  await page.reload();
  await expect(type).toHaveValue('break');
  await type.selectOption('');
  await shown.uncheck();

  await page.reload();
  await expect(shown).not.toBeChecked();
  await shown.check();

  // out of the calendar altogether, for the next start too
  const layer = page.getByTestId('options-dialog').getByRole('checkbox', { name: /^Layer “Time”/ });
  await openOptions(page, 'look');
  await layer.uncheck();
  await expectAccessible(page, 'the options with the layer Time');
  await closeOptions(page);
  await expect(shown).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Show' })).toBeVisible();
  await expect(shown).toHaveCount(0);

  await openOptions(page, 'look');
  await layer.check();
  await closeOptions(page);
  await expect(shown).toBeChecked();
  await openDay();
  await expect(entry).toBeVisible();

  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});
