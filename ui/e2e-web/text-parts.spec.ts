// The long texts of the single file (documents, reference, emoji names, explanations) lie beside the script as compressed parts
// (web/text-parts.mjs) and are unpacked when something asks for them: what the page shows while that lasts, when a part
// is damaged, and in a browser without `DecompressionStream`. Also the size of the file.

import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { watchPage as watchKitPage } from 'appkit-web/e2e';
import { setOption } from '../e2e/options';
import { expect, isMachineFault, test } from './load-guard';
import { fakePicker, FILE, FIXTURE, openVault, pageUrl, vaultFiles, violations, watchPage } from './page';
import { cutFile, holdUnpacking } from './parts';
import { goTo } from '../e2e/menu';

/**
 * What the file may weigh. It was 5.25 MB before the long texts were compressed and 4.71 MB after (2026-12-25). When the
 * room is used up, look at what grew first (web/pack.mjs prints the size of every part).
 *
 * Raised from 4.8 MB on 2026-12-25: the file stood at 4 786 201 bytes on main (hosted CI), 4 789 356 with the engine
 * pin c08d0c3, and 4 797 274 with the form that has a badge drawn (script +6 633, documents +2 664); further pages were
 * waiting. Making the file lighter is its own work, not a reason to raise this again.
 *
 * Lowered from 4.9 MB on 2026-12-25: the explanations of the popups became parts too, 4 846 565 -> 4 764 677 bytes.
 * The style became one later that day (first-picture.spec.ts), 4 816 306 -> 4 532 968 bytes; the budget stayed.
 * The words of the views that load on demand followed on 2026-12-30, when the pages of five days had used the room up.
 * The words of the page itself and those the views carry in files of their own (`src/lib/*Texts.ts`) followed the same
 * day, 4 819 648 -> 4 682 127 bytes; the budget stayed.
 */
const BUDGET = 4_820_000;

/** The number of the tasks in the list: its explanation is one of those that come once the page is drawn. */
const counted = (page: Page) => page.locator('p.count > span[role=status]');
const HINT = { en: 'How many tasks the filters leave, out of all the tasks', de: 'Wie viele Tasks die Filter übrig lassen, von allen Tasks' };

async function openList(page: Page): Promise<void> {
  await goTo(page, 'List');
}

const letGo = (page: Page) => page.evaluate(() => (window as unknown as { __go: () => void }).__go());

const claim = (page: Page) => page.locator('[data-lookup-item="commands:claim"]');

async function openLookUp(page: Page): Promise<void> {
  await goTo(page, 'Look up');
}

test('the file stays within its budget, and the long texts are not in the script', () => {
  expect(statSync(FILE).size).toBeLessThanOrEqual(BUDGET);
  const html = readFileSync(FILE, 'utf8');
  for (const [part, words] of [
    ['text-words-en', 'The browser did not allow access to that vault folder.'],
    ['text-words-de', 'Der Browser hat den Zugriff auf diesen Vault-Ordner nicht erlaubt.'],
    ['text-chunk-words', 'Quick lists of short entries, without the weight of a task'],
    ['text-chunk-words', 'Schnelle Listen mit kurzen Einträgen, ohne den Aufwand einer Task'],
    ['text-docs', '# Security of the local server'],
    ['text-reference', 'usage: tasks <command>'],
    ['text-emoji-en', 'grinning face with big eyes'],
    ['text-emoji-de', 'grinsendes Gesicht mit'],
    ['text-hints-en', HINT.en],
    ['text-hints-de', HINT.de],
    ['text-views-en', 'The file is no time-blocks/1 document.'],
    ['text-views-de', 'Die Datei ist kein time-blocks/1-Dokument.'],
  ] as const) {
    expect(readFileSync(join(dirname(FILE), 'text-parts', `${part}.json`), 'utf8'), `${part} has the words`).toContain(words);
    expect(html.includes(words), `${words}: in the page as plain text`).toBe(false);
  }
  expect(html.split('<style>')[1]?.split('</style>')[0]?.length, 'the head has the colours of the start only').toBeLessThan(500);
  // What needs the hub is not carried along: the form that has ai-desktop draw a badge (PathBadgeAsk).
  expect(html.includes('data-badge-prompt'), 'the form to draw a badge is in the page').toBe(false);
  // And the dialogs a hub alone can open, the light of the repos, the decisions and the work of ai-desktop (App.svelte).
  for (const mark of ['data-mail-account-failed', 'data-reading-add', 'data-calendar-address-close', '"repostatus svelte-', 'data-change-saved', 'data-agent-model'])
    expect(html.includes(mark), `${mark}: a part only a hub fills is in the page`).toBe(false);
});

test('without DecompressionStream the engine starts, the vault opens and every text is there', async ({ page }) => {
  const seen = await watchPage(page);
  await page.addInitScript(() => {
    delete (window as { DecompressionStream?: unknown }).DecompressionStream;
    Object.defineProperty(window, '__had', { value: 'DecompressionStream' in window });
    // the way in through an input, as in the browsers without a picker (readonly.spec.ts)
    Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true });
  });
  await page.goto(pageUrl());
  expect(await page.evaluate(() => (window as unknown as { __had: boolean }).__had)).toBe(false);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  await (await chooser).setFiles(FIXTURE);
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
  await openLookUp(page);
  await expect(claim(page)).toBeVisible({ timeout: 30_000 });
  // the explanations of the popups too
  await openList(page);
  await expect(counted(page)).toHaveAttribute('data-hint', new RegExp(`${HINT.en}|${HINT.de}`));
  await openLookUp(page);
  for (const source of ['commands', 'editor', 'workflows', 'app']) {
    await expect(page.locator(`[data-lookup-source=${source}] .meta`)).toHaveText(/^[1-9]\d*$/);
  }
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test.describe('in English', () => {
  test.use({ locale: 'en-US' });

  test('while a text is unpacked the page Look up says that it loads, not that it found nothing', async ({ page }) => {
    await openVault(page, vaultFiles());
    // The engine is unpacked by now; the next unpacking waits until the test lets it go on.
    await holdUnpacking(page);
    await openLookUp(page);
    await expect(page.locator('[data-lookup-loading]')).toHaveText('Loading the documents ...');
    await expect(page.locator('[data-lookup-none]')).toHaveCount(0);
    await expect(page.locator('[data-lookup-search]')).toHaveCount(0);
    await letGo(page);
    await expect(claim(page)).toBeVisible();
    await expect(page.locator('[data-lookup-loading]')).toHaveCount(0);
  });

  test('an explanation shows no popup until it is unpacked, not an empty one', async ({ page }) => {
    await openVault(page, vaultFiles());
    await openList(page);
    await expect(counted(page)).toHaveAttribute('data-hint', new RegExp(HINT.en));
    // The words of the other language are there with the switch, its explanations wait.
    await holdUnpacking(page, 'now', 'text-hints-de');
    await setOption(page, 'lang', 'Deutsch');
    await expect(page.getByRole('menuitem', { name: 'Optionen' })).toBeVisible();
    await expect(counted(page)).toHaveAttribute('data-hint', '');
    await counted(page).hover();
    await page.waitForTimeout(1000); // longer than the pause before a popup (300 ms)
    await expect(page.getByRole('tooltip')).toBeHidden();
    await letGo(page);
    await expect(counted(page)).toHaveAttribute('data-hint', new RegExp(HINT.de));
    await page.mouse.move(0, 0);
    await counted(page).hover();
    await expect(page.getByRole('tooltip')).toContainText(HINT.de);
  });

  test('a cut part of the explanations: no popups, and the page works', async ({ page }, testInfo) => {
    const url = cutFile('text-hints-en', testInfo.outputPath('cut.html'));
    const seen = await watchKitPage(page, { pageUrl: url });
    await fakePicker(page, vaultFiles());
    await page.goto(url);
    await page.getByRole('button', { name: 'Choose folder' }).click();
    await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
    await openList(page);
    await expect(counted(page)).toHaveText(/\d/);
    await expect(counted(page)).toHaveAttribute('data-hint', '');
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(await violations(page)).toEqual([]);
  });

  test('cut words of the views: a view says that it did not load instead of showing keys', async ({ page }, testInfo) => {
    const url = cutFile('text-views-en', testInfo.outputPath('cut.html'));
    const seen = await watchKitPage(page, { pageUrl: url });
    await fakePicker(page, vaultFiles());
    await page.goto(url);
    await page.getByRole('button', { name: 'Choose folder' }).click();
    const said = page.getByRole('alert').filter({ has: page.getByRole('button', { name: 'Load again' }) }).first();
    await expect(said).toBeVisible({ timeout: 30_000 });
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(await violations(page)).toEqual([]);
  });

  test('cut words of the page in the language of the browser: the page speaks the other one', async ({ page }, testInfo) => {
    const url = cutFile('text-words-en', testInfo.outputPath('cut.html'));
    const seen = await watchKitPage(page, { pageUrl: url });
    await fakePicker(page, vaultFiles());
    await page.goto(url);
    await page.getByRole('button', { name: 'Ordner wählen' }).click();
    await expect(page.getByRole('menuitem', { name: 'Optionen' })).toBeVisible({ timeout: 30_000 });
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(await violations(page)).toEqual([]);
  });

  test('cut words of the views that carry their own: such a view says that it did not load, the others work', async ({ page }, testInfo) => {
    const url = cutFile('text-chunk-words', testInfo.outputPath('cut.html'));
    const seen = await watchKitPage(page, { pageUrl: url });
    await fakePicker(page, vaultFiles());
    await page.goto(url);
    await page.getByRole('button', { name: 'Choose folder' }).click();
    await goTo(page, 'Lists');
    await expect(page.getByRole('main').getByRole('button', { name: 'Load again' })).toBeVisible({ timeout: 30_000 });
    await openList(page);
    await page.locator('button.row', { hasText: 'Eta tests' }).first().click();
    await expect(page.locator('[data-task-detail] input[data-field="title"]')).toHaveValue('Eta tests');
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(await violations(page)).toEqual([]);
  });

  test('a cut part is said where its text is missing, and the page works on', async ({ page }, testInfo) => {
    const url = cutFile('text-docs', testInfo.outputPath('cut.html'));
    const seen = await watchKitPage(page, { pageUrl: url });
    await fakePicker(page, vaultFiles());
    await page.goto(url);
    await page.getByRole('button', { name: 'Choose folder' }).click();
    await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
    await openLookUp(page);
    await expect(page.locator('[data-lookup-failed]')).toHaveText('The documents could not be loaded.');

    await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Search the documentation ...', exact: false }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'The documentation could not be loaded.' })).toBeVisible();

    // the vault is as usable as before
    await goTo(page, 'List');
    await page.locator('button.row', { hasText: 'Eta tests' }).first().click();
    await expect(page.locator('[data-task-detail] input[data-field="title"]')).toHaveValue('Eta tests');
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(await violations(page)).toEqual([]);
  });
});
