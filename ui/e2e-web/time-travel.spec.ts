// The time travel of the timeline "actual" in the single-file page, opened from disk in Chrome, with the engine in the
// page (`tasks.activity`): the player starts held at today, Home goes to the first day of the period, a step forward
// is a week, End comes back to today. The titles are invented.

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function plus(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

const front = (title: string, status: string): string =>
  ['---', `title: ${title}`, `status: ${status}`, 'kind: task', `created: ${plus(today(), -10)}`, `updated: ${today()}`, '---', '', 'Body.', ''].join('\n');

async function open(page: Page, view: RegExp): Promise<void> {
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Time|Zeit)$/ }).or(page.getByRole('menuitem', { name: /^(Time|Zeit)$/ })).first().click();
  await page.getByRole('navigation', { name: /^(Time|Zeit)$/ }).getByRole('link', { name: view }).click();
}

test('the time travel plays the history in the page without a hub', async ({ page }) => {
  const seen = await watchPage(page);
  await openVault(page, {
    ...vaultFiles(),
    'lib.nvim/ROADMAP/tasks/web-travel-open.md': front('Web travel open one', 'open'),
    [`lib.nvim/Backlog/TASKS/${today()}_web-travel-done.md`]: front('Web travel finished one', 'done'),
  });
  await open(page, /^(Timeline|Zeitleiste)$/);
  await page.locator('[data-timeline-mode]').selectOption('actual');
  const date = page.locator('[data-timetravel-date]');
  await expect(date).toHaveAttribute('data-timetravel-date', today(), { timeout: 30_000 });
  await expect(page.locator('[data-timetravel-play]')).toHaveAttribute('data-playing', 'false');
  await page.locator('[data-timetravel-today]').focus();
  await page.keyboard.press('Home');
  await expect(date).toHaveAttribute('data-timetravel-date', plus(today(), -119));
  await page.keyboard.press('ArrowRight');
  await expect(date).toHaveAttribute('data-timetravel-date', plus(today(), -112));
  await page.keyboard.press('End');
  await expect(date).toHaveAttribute('data-timetravel-date', today());
  // the two tasks of the vault made ten days ago are lanes of the picture
  expect(Number(await page.locator('[data-timetravel-lanes]').getAttribute('data-timetravel-lanes'))).toBeGreaterThanOrEqual(2);

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
