import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { freePort } from 'appkit-web/e2e-node';
import { expectAccessible, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { prepareVault, removeFile } from './hub';
import { endOwn, linkOf, startOwn } from './own-hub';
import { removeTree } from '../web/tmp.mjs';

// The marker file of a vault (`tasks-vault.json`) against the real engine: the badge of a vault that has one, none for a
// vault without, and the page of a file the engine refuses until it was repaired. A hub of its own: the one all the tests
// share must not lose its vault.

test.use({ locale: 'en-US' });

const MARKER = '{ "schema": 1, "plugin": "tasks.nvim", "kind": "tasks.vault", "layout_version": 1 }\n';

test('a marker file shows as a badge; a refused one stops the page with the reason until it is repaired; axe', async ({ page }) => {
  // A hub with its engine is started, and then the engine three times more.
  test.slow();
  const { root, vault, config } = prepareVault();
  const file = join(vault, 'tasks-vault.json');
  removeFile(file);
  const port = await freePort();
  const hub = await startOwn(config, port);
  const badge = page.getByText('tasks-Vault, layout 1', { exact: true });
  const openVaults = async () => {
    await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
    await page.getByRole('menuitem', { name: /Manage vaults/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  };
  // With its button: the dialog opens with the hint of its first info button, and the first Escape closes only that.
  const closeVaults = async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  try {
    await watchViolations(page);
    await page.goto(linkOf(config, port));
    await expect(page.getByRole('menubar')).toBeVisible({ timeout: 15_000 });
    await openVaults();
    await expect(page.getByText('read now', { exact: true })).toBeVisible();
    await expect(badge).toHaveCount(0);
    await closeVaults();

    writeFileSync(file, MARKER);
    await openVaults();
    await expect(badge).toBeVisible({ timeout: 15_000 });
    await expectAccessible(page, 'the vaults with the badge of the marker file');
    await closeVaults();

    // Nothing is clicked and nothing loaded again: the hub sees the file and tells the open page.
    writeFileSync(file, '{ "schema": 1, "plugin": "tasks.nvim" }\n');
    const title = page.getByText('The marker file of the vault cannot be used', { exact: true });
    await expect(title).toBeVisible({ timeout: 30_000 });
    const reason = page.locator('code', { hasText: /^tasks-vault\.json: / });
    await expect(reason).toBeVisible({ timeout: 15_000 });
    await expect(reason).not.toContainText(vault);
    await expectAccessible(page, 'the page of a refused marker file');

    const again = page.getByRole('button', { name: 'Read the vault again' });
    await again.click();
    await expect(page.getByRole('status').getByText('The marker file is still refused.')).toBeVisible({ timeout: 30_000 });
    await expect(title).toBeVisible();

    writeFileSync(file, MARKER);
    await again.click();
    await expect(page.getByRole('menubar')).toBeVisible({ timeout: 30_000 });
    await expect(title).toHaveCount(0);
    await openVaults();
    await expect(badge).toBeVisible({ timeout: 15_000 });
  } finally {
    await endOwn(hub);
    removeTree(root, { retries: 30, delay: 200 });
  }
});
