// The task calendar and the timeline "actual" in the single-file page, opened from disk in Chrome, with the engine in
// the page: an open task and a finished one (a file of the Backlog named by the day it was finished) on the fake disk
// stand on their days by the date chosen, and the timeline in the mode actual draws them from made to finished or to
// today. The titles are invented.

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const front = (title: string, status: string, more: string[] = []): string =>
  ['---', `title: ${title}`, `status: ${status}`, 'kind: bug', 'prio: 2', `created: ${today()}`, `updated: ${today()}`, ...more, '---', '', 'Body.', ''].join('\n');

async function open(page: Page, view: RegExp): Promise<void> {
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Time|Zeit)$/ }).or(page.getByRole('menuitem', { name: /^(Time|Zeit)$/ })).first().click();
  await page.getByRole('navigation', { name: /^(Time|Zeit)$/ }).getByRole('link', { name: view }).click();
}

test('the task calendar and the timeline actual show open and finished tasks in the page without a hub', async ({ page }) => {
  const seen = await watchPage(page);
  await openVault(page, {
    ...vaultFiles(),
    'lib.nvim/ROADMAP/tasks/web-taskcal-open.md': front('Web taskcal open one', 'open'),
    [`lib.nvim/Backlog/TASKS/${today()}_web-taskcal-done.md`]: front('Web taskcal finished one', 'done', [`due: ${today()}`, `started: ${today()}`]),
  });
  await open(page, /^(Task calendar|Tasks-Kalender)$/);
  const field = page.locator('[data-taskcal-field]');
  await expect(field).toBeVisible({ timeout: 30_000 });
  const day = page.locator(`[data-taskcal-grid] td[data-day="${today()}"]`);
  await field.selectOption('created');
  await expect(day.locator('[data-task]', { hasText: 'Web taskcal open one' })).toBeVisible({ timeout: 30_000 });
  await expect(day.locator('[data-task][data-done]', { hasText: 'Web taskcal finished one' })).toBeVisible({ timeout: 30_000 });
  // the due day of a finished task too (the engine in the page sends the dates of finished tasks)
  await field.selectOption('due');
  await expect(day.locator('[data-task][data-done]', { hasText: 'Web taskcal finished one' })).toBeVisible({ timeout: 30_000 });

  await open(page, /^(Timeline|Zeitleiste)$/);
  await page.locator('[data-timeline-mode]').selectOption('actual');
  await expect(page.locator('[data-actual]', { hasText: 'Web taskcal finished one' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-actual]', { hasText: 'Web taskcal open one' })).toBeVisible();
  // from the day begun: the finished one only (the open one was never begun)
  await page.locator('[data-timeline-actual-start]').selectOption('started');
  await expect(page.locator('[data-actual]', { hasText: 'Web taskcal finished one' })).toBeVisible();
  await expect(page.locator('[data-actual]', { hasText: 'Web taskcal open one' })).toHaveCount(0);

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
