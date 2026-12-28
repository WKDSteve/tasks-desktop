import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The tile "Plans" of Today against the real hub and engine (`plan_compare`): an open plan with a finished and a ready
// task is named with its figures and its next task, and opens in the plan view. Light and dark, no finding of axe.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

for (const theme of ['light', 'dark'] as const) {
  test(`today: the tile of the plans names an open plan and its next task (${theme})`, async ({ page }) => {
    const roadmap = join(state().vault, 'lib.nvim', 'ROADMAP');
    const plan = join(roadmap, 'plans', 'tile-e2e-plan-t001.md');
    const task = join(roadmap, 'tasks', 'tile-e2e-step-t001.md');
    writeFileSync(
      plan,
      '---\ntitle: Tile e2e plan t001\nstatus: doing\nareas: [lib.nvim]\nphase_order: []\ncreated: 2026-11-28\nupdated: 2026-11-28\n---\n\nInvented.\n',
    );
    writeFileSync(
      task,
      '---\ntitle: Tile e2e step t001\nstatus: open\nkind: task\nplan: lib.nvim/tile-e2e-plan-t001\ncreated: 2026-11-28\nupdated: 2026-11-28\n---\n\nInvented.\n',
    );
    try {
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(e.message));
      await watchViolations(page);
      await page.addInitScript(
        ([token, th]) => {
          sessionStorage.setItem('tasks-desktop.session', token!);
          localStorage.setItem('tasks-desktop.theme', th!);
        },
        [state().token, theme],
      );
      await page.goto('/#view=today');
      const tile = page.locator('[data-tile="plans"]');
      const row = tile.locator('li[data-plan="lib.nvim/tile-e2e-plan-t001"]');
      await expect(row).toContainText('Tile e2e step t001', { timeout: 15_000 });
      await expect(row).toContainText('0/1');
      if (process.env.SHOT_DIR) await tile.screenshot({ path: join(process.env.SHOT_DIR, `plans-${theme}.png`) });
      await expectAccessible(page, `today with the plans (${theme})`);
      expect(await violations(page)).toEqual([]);
      expect(problems).toEqual([]);
      await row.getByRole('button', { name: 'Tile e2e plan t001' }).click();
      await expect(page.locator('label.plan-select select')).toHaveValue('lib.nvim/tile-e2e-plan-t001');
    } finally {
      removeFile(task);
      removeFile(plan);
    }
  });
}
