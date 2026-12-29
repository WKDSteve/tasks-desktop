// The view Reminders in the single-file page, opened from disk in Chrome, with the engine in the page: tasks made with a
// due day alone were missing there without a word. They stand under "Due" now, and what is finished is read by the
// engine in the page when its part is opened. Listing only: sending needs a hub. The titles are invented.

import { chooseFromMenu } from '../e2e/menu';
import { expect, isMachineFault, test } from './load-guard';
import { openVault, vaultFiles, violations, watchPage } from './page';

const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const front = (title: string, status: string, more: string[]): string =>
  ['---', `title: ${title}`, `status: ${status}`, 'kind: task', `created: ${today()}`, `updated: ${today()}`, ...more, '---', '', 'Body.', ''].join('\n');

test('the reminders show what is due without one, and what is finished only once it is opened, without a hub', async ({ page }) => {
  const seen = await watchPage(page);
  await openVault(page, {
    ...vaultFiles(),
    'lib.nvim/ROADMAP/tasks/web-remind-both.md': front('Web remind with a reminder', 'open', [`due: ${today()}`, `remind: ${today()}`]),
    'lib.nvim/ROADMAP/tasks/web-remind-due.md': front('Web remind due only', 'open', [`due: ${today()}`]),
    [`lib.nvim/Backlog/TASKS/${today()}_web-remind-done.md`]: front('Web remind finished one', 'done', [`due: ${today()}`]),
  });
  await chooseFromMenu(page, 'Office', 'Reminders');
  await expect(page.locator('[data-reminder="lib.nvim/web-remind-both"]')).toBeVisible({ timeout: 30_000 });
  const due = page.locator('[data-due-tasks]');
  await expect(due.locator('[data-due-task="lib.nvim/web-remind-due"] [data-due]')).toHaveText('today');
  await expect(due.locator('[data-due-task="lib.nvim/web-remind-both"]')).toHaveCount(0);
  const part = page.locator('[data-finished-part]');
  const finished = page.locator('[data-finished-task="lib.nvim/web-remind-done"]');
  await expect(finished).toHaveCount(0);
  await part.locator('summary').click();
  await expect(finished).toBeVisible({ timeout: 30_000 });
  await part.locator('summary').click();
  await expect(finished).toBeHidden();

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
