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

// A phone's width and a finger, then the keys alone: a long title wraps, nothing is wider than the page, and what the tile
// names is as large as a finger and opens with a tap or Enter.
test('today: the tile of the plans on a narrow window, by finger and by keys', async ({ newContext, baseURL }) => {
  const roadmap = join(state().vault, 'lib.nvim', 'ROADMAP');
  const plan = join(roadmap, 'plans', 'tile-e2e-narrow-t001.md');
  const task = join(roadmap, 'tasks', 'tile-e2e-narrow-step-t001.md');
  const title = 'Tile e2e narrow plan with a title that is longer than the window of a phone is wide';
  const day = 'created: 2026-11-28\nupdated: 2026-11-28\n---\n\nInvented.\n';
  writeFileSync(plan, `---\ntitle: ${title}\nstatus: doing\nareas: [lib.nvim]\nphase_order: []\n${day}`);
  writeFileSync(task, `---\ntitle: Tile e2e narrow step t001\nstatus: open\nkind: task\nplan: lib.nvim/tile-e2e-narrow-t001\n${day}`);
  try {
    const context = await newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, locale: 'en-US', baseURL: baseURL! });
    const page = await context.newPage();
    await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
    const row = page.locator('[data-tile="plans"] li[data-plan="lib.nvim/tile-e2e-narrow-t001"]');
    const name = row.getByRole('button', { name: title });
    const step = row.getByRole('button', { name: 'Tile e2e narrow step t001' });
    const select = page.locator('label.plan-select select');

    await page.goto('/#view=today');
    await expect(step).toBeVisible({ timeout: 15_000 });
    await row.scrollIntoViewIfNeeded();
    if (process.env.SHOT_DIR) await page.locator('[data-tile="plans"]').screenshot({ path: join(process.env.SHOT_DIR, 'plans-narrow.png') });
    for (const target of [name, step]) {
      const box = (await target.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(43.5);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await expectAccessible(page, 'today with the plans, narrow');
    await name.tap();
    await expect(select).toHaveValue('lib.nvim/tile-e2e-narrow-t001');

    await page.goto('/#view=today');
    await expect(step).toBeVisible({ timeout: 15_000 });
    await name.focus();
    await page.keyboard.press('Tab');
    await expect(step).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(name).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(select).toHaveValue('lib.nvim/tile-e2e-narrow-t001');
  } finally {
    removeFile(task);
    removeFile(plan);
  }
});
