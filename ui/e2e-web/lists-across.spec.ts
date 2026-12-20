// "Make it a task" of an entry of a list into ANOTHER folder of the web variant: the folders used before are offered,
// each a group of its areas as the other vaults of the hub are; the task is made in the other folder with the entry's
// picture, and the entry stays here, done, with the id of the task. A folder that lost its permission is asked for inside
// the click on "Allow access", then its areas come in. Without a request and without a violation of the page's policy.

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { askedFor, closeFloat, disk, diskOf, dropAccess, fakeFolders, pageUrl, pickNext, vaultFiles, violations, watchPage } from './page';
import { chooseFromMenu } from '../e2e/menu';

test.use({ locale: 'en-US' });

const A = 'tasks-vault';
const B = 'werkzeug-vault';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** A is opened first, then B through "Open another vault ...": B is read, A is the other folder used before. */
async function openBoth(page: Page): Promise<void> {
  const b = vaultFiles();
  const eta = 'cascade.nvim/ROADMAP/tasks/eta.md';
  b[eta] = (b[eta] as string).replace('title: Eta tests', 'title: Zeta in the other vault');
  await fakeFolders(page, { [A]: vaultFiles(), [B]: b }, A);
  await page.goto(pageUrl());
  await page.getByRole('button', { name: 'Choose folder ...' }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
  await closeFloat(page);
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open another vault ...' }).click();
  await pickNext(page, B);
  await page.getByRole('button', { name: 'Choose folder ...' }).click();
  await expect(page.getByText('Zeta in the other vault').first()).toBeVisible({ timeout: 30_000 });
}

/** The tab Lists, a new entry `title` with a picture pasted into the line, opened. */
async function entryWithPicture(page: Page, title: string) {
  await closeFloat(page);
  await chooseFromMenu(page, 'Lists', 'Lists');
  const line = page.locator('[data-lists-line]');
  await line.fill(title);
  await line.evaluate((input, base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, PNG);
  const entry = page.locator('[data-entry]').filter({ hasText: title });
  await expect(entry.locator('[data-entry-files]')).toBeVisible({ timeout: 30_000 });
  await entry.locator('[data-entry-open]').click();
  return entry;
}

const groups = (entry: ReturnType<Page['locator']>) =>
  entry.locator('[data-entry-area] optgroup').evaluateAll((list) => list.map((g) => [(g as HTMLOptGroupElement).label, (g as HTMLOptGroupElement).disabled]));

test('an entry becomes a task of another folder with its picture, and stays here, done, with the id of the task', async ({ page }) => {
  const seen = await watchPage(page);
  await openBoth(page);
  const entry = await entryWithPicture(page, 'Across picture');

  // this folder first, under its name, then the other folder with its areas
  await expect.poll(() => groups(entry), { timeout: 30_000 }).toEqual([[B, false], [A, false]]);
  // the areas were read in an engine of its own, closed again
  await expect.poll(() => page.workers().length).toBe(1);
  await expect(entry.locator(`[data-entry-area] optgroup[data-vault]:not([data-vault=""]) option`)).toHaveText(['ALL', 'cascade.nvim', 'lib.nvim', 'nvim-config']);
  await entry.locator('[data-entry-area]').selectOption('/0/lib.nvim');
  await entry.locator('[data-entry-promote]').click();

  const toast = page.getByRole('status').filter({ hasText: `The task ${A}:lib.nvim/across-picture was made with 1 attachments` });
  await expect(toast).toBeVisible({ timeout: 30_000 });

  // the other folder holds the task and the picture
  const there = await diskOf(page, A);
  const task = Object.keys(there).find((p) => /^lib\.nvim\/ROADMAP\/tasks\/across-picture(\/across-picture)?\.md$/.test(p));
  expect(task, Object.keys(there).filter((p) => p.startsWith('lib.nvim/ROADMAP/tasks')).join(', ')).toBeDefined();
  expect(there[task as string]).toMatch(/title: Across picture\n/);
  expect(Object.keys(there).some((p) => /^lib\.nvim\/ROADMAP\/tasks\/across-picture\/assets\/images\/pasted-\d{8}-\d{6}\.png$/.test(p))).toBe(true);

  // this folder: the entry is done, its text ends with the id of the task, its picture went along
  const here = await diskOf(page, B);
  const file = Object.keys(here).find((p) => /^_list-[^/]+\/[^/]+-across-picture(\/[^/]+-across-picture)?\.md$/.test(p));
  expect(file, Object.keys(here).filter((p) => p.startsWith('_list')).join(', ')).toBeDefined();
  expect(here[file as string]).toContain(`→ \`${A}:lib.nvim/across-picture\``);
  expect(here[file as string]).toMatch(/\ndone: \d{4}-\d{2}-\d{2}\n/);
  expect(Object.keys(here).some((p) => p.includes('-across-picture/assets/'))).toBe(false);
  await expect(page.locator('[data-entry]').filter({ hasText: 'Across picture' })).toHaveClass(/\bdone\b/);
  // the first folder of the fake (`disk`) is A: what the test reads there is the same
  expect(Object.keys(await disk(page))).toContain(task);
  // the engine of the other folder is gone again: one worker, the page's own
  await expect.poll(() => page.workers().length).toBe(1);

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a folder that lost its permission is asked for inside the click on Allow access, then its areas are offered', async ({ page }) => {
  const seen = await watchPage(page);
  await openBoth(page);
  // the browser forgot the other folder (a restart): nothing of it is read until the person allows it
  await dropAccess(page, [A]);
  const entry = await entryWithPicture(page, 'Across asked');
  await expect.poll(() => groups(entry), { timeout: 30_000 }).toEqual([[B, false], [`${A} (allow access first)`, true]]);
  expect(await askedFor(page, A)).toBe(0);

  await entry.getByRole('button', { name: `Allow access to ${A}` }).click();
  await expect.poll(() => groups(entry), { timeout: 30_000 }).toEqual([[B, false], [A, false]]);
  expect(await askedFor(page, A)).toBe(1);
  await expect(entry.getByRole('button', { name: `Allow access to ${A}` })).toHaveCount(0);

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
