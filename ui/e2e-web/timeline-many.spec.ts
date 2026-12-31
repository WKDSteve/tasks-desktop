// More than 3000 finished tasks in the single-file page, opened from disk in Chrome, with the engine in the page: the
// timeline "actual" once stopped reading there, so the older part of its year was missing without a word
// (tasks-desktop/zeitachse-und-monatskalender-erledigte-tasks-ueber-3000). The titles are invented.

import { expect, isMachineFault, test } from './load-guard';
import { openVault, vaultFiles, violations, watchPage } from './page';
import { goTo } from '../e2e/menu';

/** The day `back` days before today on the wall of this machine, `YYYY-MM-DD`. */
function day(back: number): string {
  const d = new Date();
  d.setDate(d.getDate() - back);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const done = (title: string, at: string): string =>
  ['---', `title: ${title}`, 'status: done', 'kind: task', `created: ${at}`, `updated: ${at}`, '---', '', 'Body.', ''].join('\n');

/** One more than the old limit of 30 pages of 100. */
const NEWER = 3001;

test('the timeline actual reaches a task finished before the newest 3000', async ({ page }) => {
  test.setTimeout(120_000);
  const seen = await watchPage(page);
  const files: Record<string, string> = { ...vaultFiles() };
  for (let i = 0; i < NEWER; i++) {
    const at = day(1 + (i % 60));
    files[`lib.nvim/Backlog/TASKS/${at}_web-many-${i}.md`] = done(`Web many ${i}`, at);
  }
  files[`lib.nvim/Backlog/TASKS/${day(200)}_web-many-oldest.md`] = done('Web many oldest', day(200));
  await openVault(page, files);
  await goTo(page, 'Time');
  await page.getByRole('navigation', { name: /^(Time|Zeit)$/ }).getByRole('link', { name: /^(Timeline|Zeitleiste)$/ }).click();
  await page.locator('[data-timeline-mode]').selectOption('actual');
  const rows = page.locator('[data-actual]');
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });

  // the list is drawn in part: go down it until the oldest stands in the page
  const box = page.locator('[data-timeline-actual] .scroll');
  const oldest = rows.filter({ hasText: 'Web many oldest' });
  await expect(async () => {
    const [height, step] = await box.evaluate((el) => [el.scrollHeight, el.clientHeight * 2] as const);
    for (let top = 0; top < height && (await oldest.count()) === 0; top += step) {
      await box.evaluate((el, to) => {
        el.scrollTop = to;
      }, top);
      await page.evaluate(() => new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next))));
    }
    expect(await oldest.count()).toBe(1);
  }).toPass({ timeout: 45_000 });
  expect(await rows.count()).toBeLessThan(NEWER);

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
