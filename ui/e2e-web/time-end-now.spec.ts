// "End open" and "end now" of a calendar entry in the single-file page: an entry of today that runs at the moment has a
// dashed lower edge and says "running". With the engine of the pin (capability `time_open_entries`, way B, Stefan's
// decision of 2026-12-16) "end open" leaves its end out: the day file has `- 09:30- work`, the block stays and runs, the
// field says "open"; "end now" closes it at the minute of now. The titles are invented.

import { expect, isMachineFault, test } from './load-guard';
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
  // end open: the end goes, the entry is written open and keeps running up to now
  await form.locator('[data-time-end-open]').click();
  await expect(form.locator('[data-time-end-open]')).toHaveAttribute('aria-pressed', 'true');
  await expect(form.locator('[data-time-end]')).toHaveCount(0);
  await expect(form.locator('[data-time-end-is-open]')).toHaveText(/open|offen/);
  expect(await violations(page)).toEqual([]);
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await disk(page))[file]).toContain('- 09:30- work: Endnow e001');
  const open = grid.locator(`.entry[data-open]`);
  await expect(open).toHaveCount(1);
  await expect(open).toHaveAttribute('data-running', '');
  await expect(open).toHaveAccessibleName(/09:30–(end open|Ende offen)/);
  // one line at its beginning, not up to the line of now: lower than a closed one of 37 minutes (29.6 px); it says how long it runs
  const height = await open.evaluate((el) => el.getBoundingClientRect().height);
  expect(height).toBeLessThan(26);
  await expect(open.locator('[data-span]')).toHaveText(/^09:30.*0:37$/);

  // end now: the form of the open entry closes it at the minute of now
  await open.click();
  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-end-is-open]')).toBeVisible();
  await form.locator('[data-time-end-now]').click();
  await expect(form.locator('[data-time-end]')).toHaveValue('10:07');
  expect(await violations(page)).toEqual([]);
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await disk(page))[file]).toContain('- 09:30-10:07 work: Endnow e001');
  await expect(running).not.toHaveAttribute('data-running');

  // an entry that begins after now has "start now", "end now" and "end open" all the same (Stefan's wish of
  // 2026-12-16): "end now" before its beginning sets the time only, and the form says the span is none
  await grid.locator(`.entry[data-time-entry="lib.nvim/${today()}#2"]`).click();
  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-end-open]')).toBeVisible();
  await expect(form.locator('[data-time-start-now]')).toBeVisible();
  await form.locator('[data-time-end-now]').click();
  await expect(form.locator('[data-time-end]')).toHaveValue('10:07');
  await expect(form.locator('#time-entry-bad')).toBeVisible();
  await expect(form.locator('[data-time-save]')).toBeDisabled();
  await form.locator('[data-time-start-now]').click();
  await expect(form.locator('[data-time-start]')).toHaveValue('10:07');
  await expect(form.locator('[data-time-date]')).toHaveValue(today());
  expect(await violations(page)).toEqual([]);

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
