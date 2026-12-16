import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { freePort } from 'appkit-web/e2e-node';
import { expectAccessible, watchViolations } from './a11y';
import { expect, isMachineFault, test } from './fixtures';
import { prepareVault } from './hub';
import { endOwn, linkOf, startOwn } from './own-hub';
import { removeTree } from '../web/tmp.mjs';

// "Change folder" of the dialog Vaults against the real hub: the vault that is read moves to another folder and the
// page reads it from there, without a new start of the hub. The hub all the tests share must keep its vault, so this
// one has a hub of its own.

test.use({ locale: 'en-US' });

test('the vault that is read gets a new folder: a network folder is refused, the new one is read at once; axe', async ({ page }) => {
  // A hub with its engine is started, and the engine again for the new folder.
  test.slow();
  const { root, vault, config } = prepareVault();
  const moved = join(root, 'vault-moved');
  cpSync(vault, moved, { recursive: true });
  writeFileSync(
    join(moved, 'lib.nvim', 'ROADMAP', 'tasks', 'e2e-moved-only001.md'),
    '---\ntitle: Only in the moved folder m001\nstatus: open\nkind: task\n---\n\nThe hub reads the new folder.\n',
  );
  const port = await freePort();
  const hub = await startOwn(config, port);
  const problems: string[] = [];
  page.on('console', (m) => {
    // The refusal of the network folder is an answer of 400 on purpose (Chrome names it once).
    // A connection the machine dropped is the fixture's to judge (it runs the test again), not a finding here.
    if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('status of 400') && !isMachineFault(m.text()))
      problems.push(`${m.type()}: ${m.text()}`);
  });
  try {
    await watchViolations(page);
    await page.goto(linkOf(config, port));
    await expect(page.getByRole('menubar')).toBeVisible();
    await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Manage vaults ...' }).click();
    const dialog = page.getByRole('dialog', { name: 'Vaults' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Change folder: main' }).click();
    const form = dialog.getByRole('group', { name: 'New folder of main' });
    const field = form.getByRole('textbox', { name: 'New folder of main' });
    await expect(field).toBeFocused();
    // sent empty: said at the field
    await form.getByRole('button', { name: 'Change', exact: true }).click();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expectAccessible(page, 'the form to change the folder of a vault');

    // a network folder is refused with the hub's words, and nothing changes
    await field.fill('//host/share/vault');
    await form.getByRole('button', { name: 'Change', exact: true }).click();
    await expect(dialog.getByRole('alert').getByText(/network folder is not accepted/)).toBeVisible();
    expect((JSON.parse(readFileSync(join(config, 'config.json'), 'utf8')) as { vault: string }).vault).toBe(vault);

    // the new folder: the page loads again and reads the vault from there
    await field.fill(moved);
    // The page reads the place in its address once, when its script starts, and follows a change of it only once it is
    // drawn (main.ts: `trackHistory` after the words of its language): a view named in the address between the two is
    // lost. The words held as on a busy machine, the view is named only once the page that loaded again is drawn.
    let held = 0;
    await page.route('**/assets/i18n-en-*.js', async (route) => {
      held += 1;
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue().catch(() => undefined);
    });
    const loaded = page.waitForEvent('load');
    await form.getByRole('button', { name: 'Change', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Vaults' })).toHaveCount(0, { timeout: 15_000 });
    expect((JSON.parse(readFileSync(join(config, 'config.json'), 'utf8')) as { vault: string }).vault).toBe(moved);
    await loaded;
    await expect(page.getByRole('menubar')).toBeVisible({ timeout: 15_000 });
    // The words were held: a renamed chunk would make this step prove nothing.
    expect(held).toBe(1);
    await page.evaluate(() => (window.location.hash = '#view=list'));
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Only in the moved folder m001');
    await expect(page.locator('button.row', { hasText: 'Only in the moved folder m001' })).toBeVisible({ timeout: 15_000 });
    expect(problems).toEqual([]);
  } finally {
    await endOwn(hub);
    removeTree(root, { retries: 30, delay: 200 });
  }
});
