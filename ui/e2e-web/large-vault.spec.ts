// A vault with many finished tasks: the page draws its first picture without them and reads the whole vault behind it,
// into a second engine (main.web.ts, `VaultSession.complete`).

import { expect, test } from './load-guard';
import { fakePicker, pageUrl, vaultFiles, violations, watchPage } from './page';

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
