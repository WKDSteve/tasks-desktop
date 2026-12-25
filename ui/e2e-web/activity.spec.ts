// The section "Period and sessions" of the statistics in the single-file page (no hub): the figures of a period come
// from the files of the folder, counted by the engine in the page; a folder in a browser has no git history, so the
// page says that the sessions need one.

import { expect, isMachineFault, test } from './load-guard';
import { closeFloat, openVault, vaultFiles, violations, watchPage } from './page';

test.use({ locale: 'en-US' });

/** Today as the page counts it (the local day of this machine), `YYYY-MM-DD`. */
function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('the figures of a period come from the folder; the sessions say that they need a git history', async ({ page }) => {
  const seen = await watchPage(page);
  const today = localDay();
  const made = 'lib.nvim/ROADMAP/tasks/activity-web-made-today.md';
  await openVault(page, {
    ...vaultFiles(),
    [made]: `---\ntitle: Activity web made today\nstatus: open\nkind: task\ncreated: ${today}\n---\n\nCounted in the period of today.\n`,
  });
  await closeFloat(page);
  await page.evaluate(() => {
    location.hash = '#view=stats';
  });
  const section = page.getByRole('region', { name: 'Period and sessions' });
  await expect(section).toBeVisible({ timeout: 30_000 });

  await section.locator('[data-activity-mode]').selectOption('day');
  await expect(section.locator('[data-activity-range]')).toHaveText(today);
  await expect(section.locator('[data-activity-figure="created"] .num')).toHaveText('1', { timeout: 30_000 });
  await expect(section.locator('[data-activity-figure="finished"] .num')).toHaveText('0');
  await expect(section.locator('[data-activity-figure="balance"] .num')).toHaveText('−1');
  await expect(section.locator('[data-activity-figure="balance"] [data-direction]')).toContainText('the backlog grows');

  // no history in a folder of the browser: said in words
  await expect(section.locator('[data-sessions-empty]')).toContainText('This page opens the folder without a hub and cannot read the history');
  await expect(section.locator('[data-sessions]')).toHaveCount(0);
  // today is not over: compared with nothing, and that is said
  await expect(section.locator('[data-activity-running]')).toContainText('still running');
  await expect(section.locator('[data-delta]')).toHaveCount(0);

  // a week draws a bar per day; the made ones lead to the list with the day in the filter
  await section.locator('[data-activity-mode]').selectOption('week');
  await expect(section.locator('[data-bar]')).toHaveCount(7);
  await section.locator('[data-activity-mode]').selectOption('day');
  await section.locator('[data-activity-figure="created"]').getByRole('button').click();
  await expect(page).toHaveURL(/view=list/);
  await expect(page.getByText('Activity web made today').first()).toBeVisible();
  const active = page.getByRole('list', { name: 'Filters that are on' });
  await expect(active).toContainText(today);

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
});
