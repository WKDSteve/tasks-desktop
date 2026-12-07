import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectAccessible } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

// `touches` with the real engine (capability `touches`): a plan that plays into another, and a task that does, are
// shown on the page of the plan they play into (chips and the list of contributions under the stages), the detail
// writes the list of plans a task plays into, and the connections show the plans.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

const front = (title: string, more = ''): string =>
  `---\ntitle: ${title}\nstatus: doing\nareas: [lib.nvim]\nphase_order: []\n${more}created: 2026-12-07\nupdated: 2026-12-07\n---\n\nA plan of the tests.\n`;

test('a plan shows what plays into it, and the detail writes the plans a task plays into', async ({ page }) => {
  const { vault, token } = state();
  const plans = join(vault, 'lib.nvim', 'ROADMAP', 'plans');
  const tasks = join(vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const target = join(plans, 'touch-e2e-target-t001.md');
  const side = join(plans, 'touch-e2e-side-t001.md');
  const direct = join(tasks, 'touch-e2e-direct-t001.md');
  const member = join(tasks, 'touch-e2e-member-t001.md');
  writeFileSync(target, front('Touch e2e target t001'));
  writeFileSync(side, front('Touch e2e side t001', 'touches: [lib.nvim/touch-e2e-target-t001]\n'));
  writeFileSync(direct, '---\ntitle: Touch e2e direct t001\nstatus: open\ncreated: 2026-12-07\nupdated: 2026-12-07\n---\n\nA task of the tests.\n');
  writeFileSync(
    member,
    '---\ntitle: Touch e2e member t001\nstatus: open\nplan: lib.nvim/touch-e2e-side-t001\ncreated: 2026-12-07\nupdated: 2026-12-07\n---\n\nA task of the tests.\n',
  );
  try {
    await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token);
    await page.goto('/#view=plan');
    const select = page.locator('label.plan-select select');
    await expect(select.locator('option', { hasText: 'Touch e2e target t001' })).toHaveCount(1, { timeout: 15_000 });
    await select.selectOption({ label: 'Touch e2e target t001' });
    const into = page.locator('[data-touches-in]');
    await expect(into.locator('[data-plan="lib.nvim/touch-e2e-side-t001"]')).toHaveText('Touch e2e side t001');
    await expect(into.locator('[data-touched-open]')).toHaveAttribute('data-touched-open', '1');
    const list = page.locator('[data-contributions]');
    await expect(list.locator('li[data-id]')).toHaveCount(1);
    await expect(list.locator('li[data-id="lib.nvim/touch-e2e-member-t001"]')).toContainText('Touch e2e member t001');
    await expectAccessible(page, 'the plan page with what plays into it');

    // The detail of a task: it plays into the target, written as the list of the file.
    // The page reads `#task=` when it loads: a change of the fragment alone opens nothing.
    await page.goto('about:blank');
    await page.goto('/#task=lib.nvim/touch-e2e-direct-t001');
    const field = page.locator('fieldset[data-field="touches"]');
    await field.getByRole('button', { name: /Plays into/ }).first().click();
    // The box shows what the engine wrote, not what was clicked: it is ticked once the answer is there (and locked while
    // the write is on its way), so a click and then the state, not `check()`, which clicks again.
    const box = field.getByRole('checkbox', { name: 'Touch e2e target t001' });
    await box.click();
    await expect(box).toBeChecked({ timeout: 15_000 });
    await expect.poll(() => readFileSync(direct, 'utf8'), { timeout: 15_000 }).toMatch(/^touches:.*lib\.nvim\/touch-e2e-target-t001/m);
    await expectAccessible(page, 'the detail with the plans a task plays into');

    // The connections of the plans: the target, with the plan and the task that play into it.
    await page.goto('/#view=cross');
    await page.locator('[data-mode="plans"]').click();
    const row = page.locator('[data-cross-plans] li[data-plan="lib.nvim/touch-e2e-target-t001"]');
    await expect(row.locator('[data-from-plan="lib.nvim/touch-e2e-side-t001"]')).toBeVisible({ timeout: 15_000 });
    await expect(row.locator('[data-from-task="lib.nvim/touch-e2e-direct-t001"]')).toBeVisible({ timeout: 15_000 });
    await expectAccessible(page, 'the connections of the plans');
  } finally {
    for (const file of [direct, member, side, target]) removeFile(file);
  }
});
