// "Work from now" of Worktime in the single-file page (Stefan's choice of 2026-12-14): an entry of work today from the
// minute of now, written without the form; with the engine of the pin (capability `time_open_entries`, way B of
// 2026-12-16) it is open, `- 08:42- work`; the day file on the disk has it, and Undo of the toast takes it away again.
// The clock stands still at 08:42.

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

test('"Work from now" writes an open 08:42- work today without the form, and Undo takes it away', async ({ page }) => {
  const seen = await watchPage(page);
  const [y, m, d] = today().split('-').map(Number) as [number, number, number];
  await page.clock.setFixedTime(new Date(y, m - 1, d, 8, 42));
  await openVault(page, vaultFiles());
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();

  const work = page.locator('.worktime .bar [data-worktime-work]');
  await expect(work).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.worktime .bar [data-worktime-add] button').nth(1)).toHaveAttribute('data-worktime-work', '');
  expect(await violations(page)).toEqual([]);

  await work.click();
  await expect(page.locator('[data-time-dialog]')).toHaveCount(0);
  await expect.poll(() => filesWith(page, '- 08:42- work'), { timeout: 30_000 }).toHaveLength(1);
  await page.getByRole('button', { name: /^(Undo|Rückgängig)$/ }).click();
  await expect.poll(() => filesWith(page, '08:42-'), { timeout: 30_000 }).toEqual([]);

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
