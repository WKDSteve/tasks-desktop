// The view Worktime in the single-file page, opened from disk in Chrome, with the engine in the page: a day file of
// calendar entries on the fake disk gives the hours of the day in the month (`time_stats` of the engine in the page),
// a day opens its plan, a click there makes an entry of a quarter hour through the form, and the day file on the disk
// has it. The case numbers and titles are invented.

import { expect, test } from '@playwright/test';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The height of a minute in the hour grid (24 px a half hour). */
const PX_PER_MIN = 24 / 30;

test('the hours of a day file stand on its day in the month, and a click in its plan writes a quarter hour', async ({ page }) => {
  const seen = await watchPage(page);
  const file = `lib.nvim/TIME/${today()}.md`;
  await openVault(page, {
    ...vaultFiles(),
    [file]: ['---', `date: ${today()}`, '---', '', '- 09:00-10:30 work: SAP 400004 #sap-400004', ''].join('\n'),
  });
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();

  const tile = page.locator(`td[data-day="${today()}"]`);
  await expect(tile.locator('.hours')).toHaveText('1:30', { timeout: 30_000 });

  await tile.click();
  const plan = page.locator(`[data-worktime-plan="${today()}"]`);
  const entry = plan.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(entry).toBeVisible({ timeout: 30_000 });
  // the entry at the top, so that the hours below it that the test clicks are on the screen: the grid of today opens
  // an hour before now (`TimeGrid`), and shortly after midnight "if needed" would leave the 09:00 entry at the bottom
  // edge, with 11:05 below the window
  await entry.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const e = (await entry.boundingBox())!;
  const c = (await plan.locator(`[data-col="${today()}"]`).boundingBox())!;
  // 11:05, in the empty right part of the column: the quarter hour 11:00-11:15
  await page.mouse.click(c.x + c.width * 0.8, e.y + (2 * 60 + 5) * PX_PER_MIN + 2);

  const form = page.locator('[data-time-dialog]');
  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-start]')).toHaveValue('11:00');
  await expect(form.locator('[data-time-end]')).toHaveValue('11:15');
  await form.locator('[data-time-area]').selectOption('lib.nvim');
  await form.locator('[data-time-title]').fill('SAP 400004 call');
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await disk(page))[file]).toContain('- 11:00-11:15 work: SAP 400004 call');
  await expect(tile.locator('.hours')).toHaveText('1:45', { timeout: 30_000 });

  expect(await violations(page)).toEqual([]);
  expect(seen.errors).toEqual([]);
});
