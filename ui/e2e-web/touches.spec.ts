// `touches` in the single-file page (capability `touches` of the web engine, the same views as the desktop page): in
// Chrome the detail writes the plans a task plays into and reads them back from the file; without the picker
// (Firefox, Safari, or Chrome with it taken away) the page shows what a task plays into and the field is locked.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { removeTree, tempDir } from '../web/tmp.mjs';
import { closeFloat, disk, openVault, pageUrl, vaultFiles, violations, watchPage } from './page';

const TARGET = 'lib.nvim/ROADMAP/plans/web-touch-target.md';
const TASK = 'lib.nvim/ROADMAP/tasks/web-touch-direct.md';

/** The fixture vault with a plan of its own and a task that plays into it already (`touches`) or not yet. */
function files(touching: boolean): Record<string, string> {
  return {
    ...vaultFiles(),
    [TARGET]:
      '---\ntitle: Web touch target\nstatus: doing\nareas: [lib.nvim]\nphase_order: []\ncreated: 2026-12-07\nupdated: 2026-12-07\n---\n\nA plan of the tests.\n',
    [TASK]: `---\ntitle: Web touch direct\nstatus: open\n${touching ? 'touches: [lib.nvim/web-touch-target]\n' : ''}created: 2026-12-07\nupdated: 2026-12-07\n---\n\nA task of the tests.\n`,
  };
}

async function showTask(page: Page): Promise<ReturnType<Page['locator']>> {
  await closeFloat(page);
  await page.getByRole('menuitem', { name: /^(View|Ansicht)(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(List|Liste)$/ }).click();
  await page.locator('button.row', { hasText: 'lib.nvim/web-touch-direct' }).first().click();
  const detail = page.locator('aside.detail');
  await expect(detail.locator('.id')).toHaveText('lib.nvim/web-touch-direct');
  return detail;
}

test('in Chrome the detail writes the plans a task plays into, and reads them back from the file', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'writing needs the folder picker (Chrome and Edge)');
  const seen = await watchPage(page);
  await openVault(page, files(false), 'Web touch direct');
  const detail = await showTask(page);
  await expect(detail.locator('dd[data-field="touches"]')).toHaveCount(0);

  const field = detail.locator('fieldset[data-field="touches"]');
  await field.getByRole('button', { name: /Plays into|Spielt hinein in/ }).first().click();
  await field.getByRole('checkbox', { name: 'Web touch target' }).click();
  await expect(field.getByRole('button', { name: /^(Plays into|Spielt hinein in): Web touch target$/ })).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await disk(page))[TASK], { timeout: 15_000 }).toMatch(/^touches: \[?lib\.nvim\/web-touch-target\]?$/m);
  // read back: the properties name the plan by its title, from what the engine read of the file
  await expect(detail.locator('dd[data-field="touches"]')).toHaveText('Web touch target', { timeout: 15_000 });
  // the choice stays open for the next plan, with the focus on the box just ticked
  await expect(field.getByRole('checkbox', { name: 'Web touch target' })).toBeChecked();
  await expect(field.getByRole('checkbox', { name: 'Web touch target' })).toBeFocused();

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('without the picker the page shows what a task plays into and locks the field', async ({ page }) => {
  const seen = await watchPage(page);
  // The folder on disk the input reads (a fake folder needs the picker).
  const root = tempDir('web-touches');
  try {
    for (const [path, text] of Object.entries(files(true))) {
      const file = join(root, ...path.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    await page.addInitScript(() => {
      Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true });
    });
    await page.goto(pageUrl());
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
    await (await chooser).setFiles(root);
    await expect(page.getByText('Web touch direct').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('status').filter({ hasText: /Read only|Nur lesen/ })).toBeVisible();

    const detail = await showTask(page);
    await expect(detail.locator('dd[data-field="touches"]')).toHaveText('Web touch target');
    // the fieldset is disabled, and with it its controls (Playwright judges the controls, not the fieldset)
    await expect(detail.locator('fieldset[data-field="touches"]')).toHaveAttribute('disabled', '');
    await expect(detail.locator('fieldset[data-field="touches"]').getByRole('button').first()).toBeDisabled();

    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(seen.requests).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeTree(root);
  }
});
