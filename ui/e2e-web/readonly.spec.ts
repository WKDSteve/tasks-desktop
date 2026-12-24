// The single-file page in a browser without `showDirectoryPicker` (Firefox, Safari): the folder comes through an
// `<input webkitdirectory>`, the vault is shown and searched, a change is refused with the reason, and the page makes no
// request. It runs in Firefox and WebKit as they are (no picker there) and in Chrome with the picker taken away.

import { expect, isMachineFault, test } from './load-guard';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { removeTree, tempDir } from '../web/tmp.mjs';
import { closeFloat, FIXTURE, pageUrl, vaultFiles, violations, watchPage } from './page';

async function withoutPicker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true });
  });
}

async function chooseByInput(page: Page, folder: string = FIXTURE): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  await (await chooser).setFiles(folder);
}

test('without the picker the vault is read through the input, shown read only, and a change is refused', async ({ page }) => {
  const seen = await watchPage(page);
  const onDisk = vaultFiles();
  await withoutPicker(page);
  await page.goto(pageUrl());
  // The way in says what this browser can do, and still offers the one button.
  await expect(page.getByText(/cannot write into a folder|kann nicht in einen Ordner schreiben/)).toBeVisible();
  await expect(page.getByText(/Used before|Zuletzt genutzt/)).toHaveCount(0);
  await chooseByInput(page);
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('status').filter({ hasText: /Read only|Nur lesen/ })).toBeVisible();

  // The controls that change a task are locked, and what cannot be locked says why at once.
  await closeFloat(page);
  await page.getByRole('menuitem', { name: /^(View|Ansicht)(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(List|Liste)$/ }).click();
  await page.locator('button.row', { hasText: 'Eta tests' }).first().click();
  const detail = page.locator('aside.detail');
  const effort = detail.getByLabel(/Effort|Aufwand/);
  await expect(effort).toBeDisabled();
  await expect(detail.locator('input[data-field="title"]')).not.toBeEditable();
  await page.keyboard.press('Escape');
  await page.locator('main').focus();
  await page.keyboard.press('c');
  await expect(page.getByRole('alert').filter({ hasText: /Nothing was saved|Nichts gespeichert/ })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('dialog', { name: /^(New task|Neuer Task)$/ })).toHaveCount(0);

  // Nothing was written to the folder the page was given.
  expect(vaultFiles()).toEqual(onDisk);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('without the picker the page Look up reads a folder of Markdown through an input too, with the same limits', async ({ page }) => {
  const seen = await watchPage(page);
  const root = tempDir('web-readonly-lookup');
  try {
    const files: Record<string, string> = {
      'my-cheats/git.md': '# Git cheats\n\n## Rebase\n\nuse zebrafish to rebase\n',
      'my-cheats/deep/er.md': '# Bücher\n\nquokka\n',
      'my-cheats/big.md': `# Big\n\n${'x'.repeat(600 * 1024)}`,
      'my-cheats/notes.txt': 'zebrafish, but not markdown',
      'my-cheats/node_modules/m.md': '# zebrafish of a module\n',
    };
    for (const [path, text] of Object.entries(files)) {
      const file = join(root, ...path.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    await withoutPicker(page);
    await page.goto(pageUrl());
    await chooseByInput(page);
    await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
    await closeFloat(page);
    await page.getByRole('menuitem', { name: /^(Help|Hilfe)$/ }).click();
    await page.getByRole('menuitem', { name: /^(Look up|Nachschlagen)$/ }).click();
    await expect(page.locator('[data-lookup-item]').first()).toBeVisible({ timeout: 30_000 });
    const chooser = page.waitForEvent('filechooser');
    await page.locator('[data-lookup-folder-choose]').click();
    await (await chooser).setFiles(join(root, 'my-cheats'));
    const read = page.locator('[data-lookup-folder-read]');
    await expect(read).toContainText(/2 (files read from|Dateien aus) my-cheats/);
    await expect(read).toContainText(/1 (too large|zu groß)/);
    await page.locator('[data-lookup-search]').fill('zebrafish');
    await expect(page.locator('[data-lookup-item]')).toHaveCount(1);
    await page.locator('[data-lookup-search]').fill('quokka');
    await expect(page.locator('[data-lookup-item]')).toHaveCount(1);
    await expect(page.locator('[data-lookup-item]')).toContainText('Bücher');
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(seen.requests).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    await removeTree(root);
  }
});

test('without the picker the history of a vault that keeps one is read and drawn, and nothing offers to start one', async ({ page }) => {
  const seen = await watchPage(page);
  // The folder on disk the input reads: the fixture with a series of two days (the last month and this one may differ).
  const root = tempDir('web-readonly-history');
  try {
    const files: Record<string, string> = vaultFiles();
    for (const [back, open] of [
      [2, 5],
      [1, 7],
    ] as const) {
      const at = new Date(Date.now() - back * 86_400_000).toISOString();
      const month = `_Telemetry/history/${at.slice(0, 7)}.jsonl`;
      const row = { area: 'lib.nvim', at: `${at.slice(0, 19)}Z`, day: at.slice(0, 10), days: 3, open, state: { ready: open }, status: { open }, v: 1, value: 4, with_effort: 2, with_value: 2 };
      files[month] = `${files[month] ?? ''}${JSON.stringify(row)}\n`;
    }
    for (const [path, text] of Object.entries(files)) {
      const file = join(root, ...path.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    await withoutPicker(page);
    await page.goto(pageUrl());
    await chooseByInput(page, root);
    await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
    await closeFloat(page);
    await page.evaluate(() => {
      location.hash = '#view=statshistory';
    });
    const section = page.locator('section', { has: page.locator('[data-history-metric]') });
    await expect(section.getByRole('img')).toBeVisible({ timeout: 30_000 });
    await expect(section.locator('table[data-history-numbers] tbody tr')).not.toHaveCount(0);
    await expect(section.locator('[data-history-empty], [data-history-unread]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Start the history today|Verlauf heute starten/ })).toHaveCount(0);
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(seen.requests).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    await removeTree(root);
  }
});

test('a browser with the picker never shows the read only way in', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chrome', 'only Chrome has the picker');
  await page.goto(pageUrl());
  await expect(page.getByRole('button', { name: /Choose folder|Ordner wählen/ })).toBeVisible();
  await expect(page.getByText(/cannot write into a folder|kann nicht in einen Ordner schreiben/)).toHaveCount(0);
});
