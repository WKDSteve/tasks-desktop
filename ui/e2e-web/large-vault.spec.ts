// A vault with many finished tasks: the page draws its first picture without them and reads the whole vault behind it,
// into a second engine (main.web.ts, `VaultSession.complete`).

import { expect, test } from './load-guard';
import { fakePicker, pageUrl, vaultFiles, violations, watchPage } from './page';
import { goTo } from '../e2e/menu';

const done = (i: number) =>
  `---\ntitle: "Finished ${i}"\nstatus: done\nkind: task\ncreated: 2026-10-24\nupdated: 2026-10-24\n---\n\nSummary ${i}.\n`;

test('the open tasks are shown before the finished ones are read, and then all of it is there', async ({ page }) => {
  const files = vaultFiles();
  for (let i = 0; i < 1600; i += 1) files[`lib.nvim/Backlog/TASKS/bulk-${i}.md`] = done(i);
  const watch = await watchPage(page);
  await fakePicker(page, files);
  await page.goto(pageUrl());
  await page.getByRole('button', { name: /Choose folder/ }).click();

  await expect(page.getByText('Finished tasks are still being read.', { exact: false })).toBeVisible();
  await expect(page.getByText('Everything is read.')).toBeVisible({ timeout: 45_000 });
  expect(await violations(page)).toEqual([]);
  expect(watch.requests).toEqual([]);
});

test('a finished task written from outside appears in the timeline of a large vault, read beside the page', async ({ page }) => {
  const files = vaultFiles();
  for (let i = 0; i < 1600; i += 1) files[`lib.nvim/Backlog/TASKS/bulk-${i}.md`] = done(i);
  const watch = await watchPage(page);
  await fakePicker(page, files);
  await page.goto(pageUrl());
  await page.getByRole('button', { name: /Choose folder/ }).click();
  await expect(page.getByText('Everything is read.')).toBeVisible({ timeout: 45_000 });

  await goTo(page, 'Time');
  await page.getByRole('navigation', { name: /^(Time|Zeit)$/ }).getByRole('link', { name: /^(Timeline|Zeitleiste)$/ }).click();
  await page.locator('[data-timeline-mode]').selectOption('actual');
  const rows = page.locator('[data-actual]');
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  await expect(rows.filter({ hasText: 'Written outside' })).toHaveCount(0);

  const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'));
  const text = `---\ntitle: "Written outside"\nstatus: done\nkind: task\ncreated: ${today}\nupdated: ${today}\n---\n\nBody.\n`;
  await page.evaluate(
    ([path, body]) => (window as unknown as { __setFile(path: string, text: string): void }).__setFile(path!, body!),
    [`lib.nvim/Backlog/TASKS/${today}_written-outside.md`, text],
  );
  // The watcher looks when the window gets the focus back (and every 30 s).
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(rows.filter({ hasText: 'Written outside' })).toHaveCount(1, { timeout: 30_000 });
  expect(await violations(page)).toEqual([]);
  expect(watch.requests).toEqual([]);
});
