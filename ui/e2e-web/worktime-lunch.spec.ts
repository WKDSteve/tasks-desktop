// "New entry" and "Lunch break" of Worktime in the single-file page (Stefan's wish of 2026-12-14): both stand first in
// the bar, at its left, wide and narrow; "Lunch break" writes half an hour of break today from the minute of now, the day
// file on the disk has it, and Undo of the toast takes it away again. The clock stands still at 12:07.

import { expect, isMachineFault, test } from './load-guard';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The day files of today on the disk with a line holding `text`. */
async function filesWith(page: import('@playwright/test').Page, text: string): Promise<string[]> {
  const files = await disk(page);
  return Object.keys(files).filter((path) => path.endsWith(`/TIME/${today()}.md`) && (files[path] ?? '').includes(text));
}

test('"Lunch break" writes 12:07-12:37 lunch_break today, first in the bar with "New entry", and Undo takes it away', async ({ page }) => {
  const seen = await watchPage(page);
  const [y, m, d] = today().split('-').map(Number) as [number, number, number];
  await page.clock.setFixedTime(new Date(y, m - 1, d, 12, 7));
  await openVault(page, vaultFiles());
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();

  const bar = page.locator('.worktime .bar');
  const add = bar.locator('[data-worktime-add]');
  const lunch = add.locator('[data-worktime-lunch]');
  await expect(lunch).toBeVisible({ timeout: 30_000 });
  // first by Tab too: the first button of the bar is "New entry", and "Lunch break" is in its group, before the steps
  await expect(bar.locator('button').first()).toHaveAttribute('data-worktime-new', '');
  const navBox = (await bar.locator('.nav').boundingBox())!;
  expect((await add.boundingBox())!.x).toBeLessThan(navBox.x);
  expect(await violations(page)).toEqual([]);

  await lunch.click();
  await expect.poll(() => filesWith(page, '- 12:07-12:37 lunch_break'), { timeout: 30_000 }).toHaveLength(1);
  await page.getByRole('button', { name: /^(Undo|Rückgängig)$/ }).click();
  await expect.poll(() => filesWith(page, '12:07-12:37'), { timeout: 30_000 }).toEqual([]);

  // narrow: the two still stand at the left, above or before the steps of the period
  await page.setViewportSize({ width: 400, height: 800 });
  const narrow = (await add.boundingBox())!;
  expect(narrow.x).toBeLessThan(40);
  expect(narrow.y).toBeLessThanOrEqual((await bar.locator('.nav').boundingBox())!.y);
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('the minutes typed in set the length of "Lunch break", 12:07-12:52 for 45, kept for the folder', async ({ page }) => {
  const seen = await watchPage(page);
  const [y, m, d] = today().split('-').map(Number) as [number, number, number];
  await page.clock.setFixedTime(new Date(y, m - 1, d, 12, 7));
  await openVault(page, vaultFiles());
  const worktime = async () => {
    await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
    await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();
  };
  await worktime();
  const length = page.locator('.worktime .bar [data-worktime-lunch-length]');
  const lunch = page.locator('.worktime .bar [data-worktime-lunch]');
  await expect(length).toHaveValue('30', { timeout: 30_000 });
  await length.fill('45');
  await expect(lunch).toHaveText(/\(45 min\)/);
  expect(await violations(page)).toEqual([]);

  await lunch.click();
  await expect.poll(() => filesWith(page, '- 12:07-12:52 lunch_break'), { timeout: 30_000 }).toHaveLength(1);

  await page.reload();
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  // the page opens again on Worktime (the view is in the address)
  await expect(length).toHaveValue('45', { timeout: 30_000 });
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
