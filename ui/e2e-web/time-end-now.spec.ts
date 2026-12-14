// "End open" and "end now" of a calendar entry in the single-file page (Stefan's wish of 2026-12-14, way A): an entry of
// today that runs at the moment has a dashed lower edge and says "running"; its form sets the end to a step of the grid
// ("end open") or to the minute of now ("end now"), and the day file on the disk has the end of now. The titles are
// invented.

import { expect, test } from '@playwright/test';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('an entry running now is marked, and "end now" writes the minute of now', async ({ page }) => {
  const seen = await watchPage(page);
  const [y, m, d] = today().split('-').map(Number) as [number, number, number];
  await page.clock.setFixedTime(new Date(y, m - 1, d, 10, 7));
  const file = `lib.nvim/TIME/${today()}.md`;
  await openVault(page, {
    ...vaultFiles(),
    [file]: ['---', `date: ${today()}`, '---', '', '- 09:30-12:00 work: Endnow e001', '- 11:00-12:00 work: Endnow e002', ''].join('\n'),
  });
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Calendar|Kalender)$/ }).or(page.getByRole('menuitem', { name: /^(Calendar|Kalender)$/ })).first().click();
  await page.locator('select').filter({ has: page.locator('option[value="week"]') }).first().selectOption('week');
  const grid = page.locator('[data-timegrid="week"]');
  const running = grid.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(running).toBeVisible({ timeout: 30_000 });
  await expect(running).toHaveAttribute('data-running', '');
  await expect(running).toHaveAccessibleName(/running|läuft/);
  await expect(grid.locator(`.entry[data-time-entry="lib.nvim/${today()}#2"]`)).not.toHaveAttribute('data-running');

  await running.click();
  const form = page.locator('[data-time-dialog]');
  await expect(form).toBeVisible();
  await form.locator('[data-time-end-open]').click();
  await expect(form.locator('[data-time-end]')).toHaveValue('09:45');
  await form.locator('[data-time-end-now]').click();
  await expect(form.locator('[data-time-end]')).toHaveValue('10:07');
  expect(await violations(page)).toEqual([]);
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await disk(page))[file]).toContain('- 09:30-10:07 work: Endnow e001');
  await expect(running).not.toHaveAttribute('data-running');

  // an entry that begins after now offers no "end now"
  await grid.locator(`.entry[data-time-entry="lib.nvim/${today()}#2"]`).click();
  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-end-open]')).toBeVisible();
  await expect(form.locator('[data-time-end-now]')).toHaveCount(0);

  expect(seen.errors).toEqual([]);
});
