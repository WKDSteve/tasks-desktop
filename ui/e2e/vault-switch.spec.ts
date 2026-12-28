import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { freePort } from 'appkit-web/e2e-node';
import { expect, isMachineFault, test } from './fixtures';
import { prepareVault } from './hub';
import { endOwn, linkOf, startOwn } from './own-hub';
import { vaultPref } from './vault-prefs';
import { removeTree } from '../web/tmp.mjs';

// What belongs to a vault (the view, the order, the filter, ...) is kept per vault of the hub: gone after a switch, there
// again back in the vault it was made in. A hub of its own: the one all the tests share must keep its vault.

test.use({ locale: 'en-US' });

test('the view, the order and the filter of a vault do not go along to another one, and are there again back in it', async ({ page }) => {
  // A hub with its engine is started, and the engine for each vault that is chosen.
  test.slow();
  const { root, config } = prepareVault();
  const second = join(root, 'vault-second');
  const tasks = join(second, 'solo.nvim', 'ROADMAP', 'tasks');
  mkdirSync(tasks, { recursive: true });
  writeFileSync(join(tasks, 'solo-s001.md'), '---\ntitle: Solo s001\nstatus: open\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nSolo.\n');
  const port = await freePort();
  const hub = await startOwn(config, port);
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  const heading = page.getByRole('heading', { level: 1 });
  const order = page.locator('select[data-sort]');
  /** Choose a vault in the menu Project and wait for the page that loads again for it, on the view it opens. */
  const choose = async (label: RegExp, name: string, opens: string): Promise<void> => {
    const loaded = page.waitForEvent('load', { timeout: 30_000 });
    await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
    await page.getByRole('menuitemradio', { name: label }).click();
    await loaded;
    await expect(page.getByRole('menubar')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => page.evaluate(() => localStorage.getItem('tasks-desktop.vault'))).toBe(name);
    await expect(heading).toHaveText(opens, { timeout: 15_000 });
  };
  try {
    // What the page kept before it kept it per vault: it goes to the first vault that reads it.
    await page.addInitScript(() => {
      if (localStorage.getItem('e2e-old') !== null) return;
      localStorage.setItem('e2e-old', '1');
      localStorage.setItem('tasks-desktop.view', 'list');
      localStorage.setItem('tasks-desktop.sort', 'roi');
    });
    await page.goto(linkOf(config, port));
    await expect(heading).toHaveText('List', { timeout: 15_000 });
    await expect(order).toHaveValue('roi');
    await expect.poll(() => vaultPref(page, 'sort')).toBe('roi');
    expect(await page.evaluate(() => localStorage.getItem('tasks-desktop.sort'))).toBeNull();
    await page.getByRole('button', { name: /^Status/ }).click();
    await page.getByRole('group', { name: 'Status' }).getByRole('checkbox', { name: /^open/ }).check();
    await page.keyboard.press('Escape');

    const added = await page.evaluate(async (path) => {
      const token = sessionStorage.getItem('tasks-desktop.session');
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
      return (await fetch('/api/vaults/add', { method: 'POST', headers, body: JSON.stringify({ name: 'second', path, confirm: true }) })).status;
    }, second);
    expect(added).toBe(200);
    await page.reload();
    await expect(heading).toHaveText('List', { timeout: 15_000 });

    // the tab says which vault it shows, and says the other one after the switch
    await expect(page).toHaveTitle(/^Tasks - .+/);
    const first = await page.title();
    expect(first).not.toContain('second');
    await choose(/^second \(/, 'second', 'Today');
    await expect(page).toHaveTitle('Tasks - vault-second');
    expect(new URL(page.url()).hash).not.toMatch(/sort=|filter=/);
    await page.goto(`http://127.0.0.1:${port}/#view=list`);
    await expect(order).toHaveValue('default');
    await expect(page.locator('button.row')).toHaveCount(1, { timeout: 15_000 });
    await expect(page.locator('button.row')).toContainText('Solo s001');
    expect(await vaultPref(page, 'filter')).not.toContain('"open"');

    await choose(/\(main\)$/, 'main', 'List');
    await expect(page).toHaveTitle(first);
    await expect(order).toHaveValue('roi');
    expect(await vaultPref(page, 'filter')).toContain('"open"');
    expect(problems).toEqual([]);
  } finally {
    await endOwn(hub);
    removeTree(root, { retries: 30, delay: 200 });
  }
});
