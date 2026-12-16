import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { freePort } from 'appkit-web/e2e-node';
import { expectAccessible, watchViolations } from './a11y';
import { expect, isMachineFault, test } from './fixtures';
import { prepareVault } from './hub';
import { closeOptions, openOptions } from './options';
import { endOwn, linkOf, startOwn } from './own-hub';
import { removeTree } from '../web/tmp.mjs';

// The tab Hub of the dialog Options against the real engine: it shows the state and starts the engine anew. The hub all
// the tests share must not start its engine anew under the others, so this one has a hub of its own.

test.use({ locale: 'en-US' });

test('the tab Hub shows the engine ready and starts it anew; the new engine reads the vault; axe', async ({ page }) => {
  // A hub with its engine is started, and then the engine once more.
  test.slow();
  const { root, vault, config } = prepareVault();
  const port = await freePort();
  const hub = await startOwn(config, port);
  const problems: string[] = [];
  page.on('console', (m) => {
    // A connection the machine dropped is the fixture's to judge (it runs the test again), not a finding here.
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  try {
    await watchViolations(page);
    await page.goto(linkOf(config, port));
    await expect(page.getByRole('menubar')).toBeVisible();

    const dialog = await openOptions(page, 'hub');
    const panel = dialog.getByTestId('options-hub');
    const state = panel.getByRole('definition');
    await expect(state).toHaveCount(3);
    await expect(state.nth(0)).toHaveText(/^Running/);
    await expect(state.nth(1)).toHaveText('Ready');
    await expect(state.nth(2)).toHaveText(/^(On|Off|Not offered here)$/);
    await expectAccessible(page, 'the tab Hub of the dialog Options');

    const restart = panel.getByRole('button', { name: 'Restart engine' });
    const answered = page.waitForResponse((r) => r.url().endsWith('/api/tasks/control') && r.request().method() === 'POST');
    await restart.click();
    const answer = await answered;
    expect(answer.status()).toBe(200);
    expect(await answer.json()).toEqual({ engine: { ready: true, problem: null }, actions: ['restart_engine'] });
    await expect(dialog.getByRole('status').getByText('The engine was started anew.')).toBeVisible();
    await expect(restart).toBeFocused();
    await expect(restart).toHaveAttribute('aria-disabled', 'false');
    await expect(state.nth(1)).toHaveText('Ready');
    await closeOptions(page);

    // The new engine reads the vault: a task written after the new start is found.
    writeFileSync(
      join(vault, 'lib.nvim', 'ROADMAP', 'tasks', 'e2e-restart-after001.md'),
      '---\ntitle: Written after the restart r001\nstatus: open\nkind: task\n---\n\nRead by the new engine.\n',
    );
    await page.evaluate(() => (window.location.hash = '#view=list'));
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Written after the restart r001');
    await expect(page.locator('button.row', { hasText: 'Written after the restart r001' })).toBeVisible({ timeout: 15_000 });
    expect(problems).toEqual([]);
  } finally {
    await endOwn(hub);
    removeTree(root, { retries: 30, delay: 200 });
  }
});
