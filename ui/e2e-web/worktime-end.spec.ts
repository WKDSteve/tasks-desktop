// "End now" of Worktime in the single-file page (Stefan's choice of 2026-12-14): offered while an entry of today runs;
// of two running at once it ends the one begun last at the minute of now, the day file on the disk has the new end, and
// Undo of the toast puts the old one back. The clock stands still at 10:07; the titles are invented.

import { expect, isMachineFault, test } from './load-guard';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('"End now" ends the entry begun last at 10:07, and Undo puts its end back', async ({ page }) => {
  const seen = await watchPage(page);
  const [y, m, d] = today().split('-').map(Number) as [number, number, number];
  await page.clock.setFixedTime(new Date(y, m - 1, d, 10, 7));
  const file = `lib.nvim/TIME/${today()}.md`;
  await openVault(page, {
    ...vaultFiles(),
    [file]: ['---', `date: ${today()}`, '---', '', '- 09:00-12:00 work: Endbar e001', '- 09:30-11:00 work: Endbar e002', ''].join('\n'),
  });
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();

  const end = page.locator('.worktime .bar [data-worktime-end]');
  await expect(end).toBeVisible({ timeout: 30_000 });
  await expect(end).toHaveAttribute('data-hint', /Endbar e002/);
  expect(await violations(page)).toEqual([]);

  await end.click();
  await expect.poll(async () => (await disk(page))[file], { timeout: 30_000 }).toContain('- 09:30-10:07 work: Endbar e002');
  expect((await disk(page))[file]).toContain('- 09:00-12:00 work: Endbar e001');
  // the other one still runs, so the button stays and names it now
  await expect(end).toHaveAttribute('data-hint', /Endbar e001/, { timeout: 30_000 });

  await page.getByRole('button', { name: /^(Undo|Rückgängig)$/ }).click();
  await expect.poll(async () => (await disk(page))[file], { timeout: 30_000 }).toContain('- 09:30-11:00 work: Endbar e002');

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
