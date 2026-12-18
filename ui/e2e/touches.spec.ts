import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

test('a saved view grouped by the plans a task plays into names them by title, and a drag keeps the other plan', async ({ page }) => {
  const { vault, token } = state();
  const plans = join(vault, 'lib.nvim', 'ROADMAP', 'plans');
  const views = join(vault, 'lib.nvim', 'ROADMAP', 'views');
  const planA = join(plans, 'touch-e2e-ga-t002.md');
  const planB = join(plans, 'touch-e2e-gb-t002.md');
  const planC = join(plans, 'touch-e2e-gc-t002.md');
  const file = join(vault, 'lib.nvim', 'ROADMAP', 'tasks', 'touch-e2e-moved-t002.md');
  const other = join(vault, 'lib.nvim', 'ROADMAP', 'tasks', 'touch-e2e-other-t002.md');
  const viewFile = join(views, 'touch-e2e-by-touches-t002.md');
  writeFileSync(planA, front('Touch e2e ga t002'));
  writeFileSync(planB, front('Touch e2e gb t002'));
  writeFileSync(planC, front('Touch e2e gc t002'));
  writeFileSync(
    file,
    '---\ntitle: Touch e2e moved t002\nstatus: open\ntouches: [lib.nvim/touch-e2e-ga-t002, lib.nvim/touch-e2e-gc-t002]\ncreated: 2026-12-08\nupdated: 2026-12-08\n---\n\nA task of the tests.\n',
  );
  // A group is drawn for a plan some task plays into: B gets one of its own.
  writeFileSync(
    other,
    '---\ntitle: Touch e2e other t002\nstatus: open\ntouches: [lib.nvim/touch-e2e-gb-t002]\ncreated: 2026-12-08\nupdated: 2026-12-08\n---\n\nA task of the tests.\n',
  );
  mkdirSync(views, { recursive: true });
  writeFileSync(viewFile, '---\ntitle: Touch e2e by touches t002\ndisplay: columns\ngroup_by: touches\n---\n');
  try {
    await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token);
    await page.goto('/#view=views');
    const choose = page.getByRole('combobox', { name: 'Saved view', exact: true });
    await expect(choose.locator('option', { hasText: 'Touch e2e by touches t002' })).toHaveCount(1, { timeout: 15_000 });
    await choose.selectOption({ label: 'Touch e2e by touches t002' });
    const open = page.getByRole('region', { name: 'Touch e2e by touches t002' });
    const group = (slug: string) => open.locator(`section[data-group="lib.nvim/${slug}"]`);
    const card = (slug: string) => group(slug).locator('[data-view-item="lib.nvim/touch-e2e-moved-t002"]');
    // A group of the plans a task plays into is named by the plan's title, the task stands in both of its plans.
    await expect(group('touch-e2e-ga-t002').locator('h3')).toContainText('Touch e2e ga t002', { timeout: 15_000 });
    await expect(card('touch-e2e-ga-t002')).toBeVisible();
    await expect(card('touch-e2e-gc-t002')).toBeVisible();
    await expectAccessible(page, 'a view grouped by the plans a task plays into');

    // A drag from one plan into another writes the whole list: the plan it leaves goes, the other one stays.
    const target = group('touch-e2e-gb-t002');
    await expect(target).toBeVisible();
    const from = (await card('touch-e2e-ga-t002').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 - 30, from.y + from.height / 2 + 10, { steps: 4 });
    const to = (await target.boundingBox())!;
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    await page.mouse.up();
    const touches = () => (readFileSync(file, 'utf8').match(/^touches: \[(.*)\]$/m)?.[1] ?? '').split(', ').sort();
    await expect.poll(touches, { timeout: 15_000 }).toEqual(['lib.nvim/touch-e2e-gb-t002', 'lib.nvim/touch-e2e-gc-t002']);
  } finally {
    for (const f of [viewFile, file, other, planA, planB, planC]) removeFile(f);
  }
});

test('the capture dialog makes a task that plays into a plan, and says at the field when the engine refuses the plan', async ({ page }) => {
  const { vault, token } = state();
  const plans = join(vault, 'lib.nvim', 'ROADMAP', 'plans');
  const tasks = join(vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const target = join(plans, 'touch-e2e-capture-t003.md');
  const gone = join(plans, 'touch-e2e-gone-t003.md');
  const made = join(tasks, 'touch-e2e-captured-t003.md');
  writeFileSync(target, front('Touch e2e capture t003'));
  writeFileSync(gone, front('Touch e2e gone t003'));
  try {
    await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token);
    await page.goto('/#view=list');
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(async () => {
      if (!(await dialog.isVisible())) {
        await page.locator('main').focus();
        await page.keyboard.press('c');
      }
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await dialog.getByLabel('Title').fill('Touch e2e captured t003');
    await dialog.locator('select').first().selectOption('lib.nvim');
    await dialog.getByText('More fields', { exact: true }).click();
    const field = dialog.locator('fieldset[data-field="touches"]');
    await field.getByRole('button', { name: /Plays into/ }).first().click();
    await field.getByRole('checkbox', { name: 'Touch e2e gone t003' }).click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();

    // The plan is gone before Create: the engine refuses, nothing is made, the dialog stays and says it at the field.
    removeFile(gone);
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    const error = dialog.locator('#capture-touches-error');
    await expect(error).toContainText('touch-e2e-gone-t003', { timeout: 15_000 });
    await expect(field).toHaveAttribute('aria-describedby', 'capture-touches-error');
    await expect(dialog).toBeVisible();
    expect(existsSync(made)).toBe(false);
    await expectAccessible(page, 'the capture dialog with a refused plan it plays into');

    // Another choice clears the words; Create makes the task with the list.
    await field.getByRole('button', { name: /Plays into/ }).first().click();
    // The plan that is there first; then the gone one is taken out, which changes the choices. The popup stays open (the
    // option that had the focus is gone, appkit v0.109.0) and the focus goes to a neighbour.
    await field.getByRole('checkbox', { name: 'Touch e2e capture t003' }).click();
    await field.getByRole('checkbox', { name: 'touch-e2e-gone-t003' }).click();
    const popup = field.getByRole('group');
    await expect(popup).toBeVisible();
    await expect(popup.locator('input[type=checkbox]:focus')).toHaveCount(1);
    // A click beside it closes it, not Escape, which would ask to leave the form.
    await dialog.getByRole('heading', { name: 'New task' }).click();
    await expect(popup).toHaveCount(0);
    await expect(error).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => (existsSync(made) ? readFileSync(made, 'utf8') : ''), { timeout: 15_000 }).toMatch(/^touches:.*lib\.nvim\/touch-e2e-capture-t003/m);
  } finally {
    for (const f of [made, gone, target]) removeFile(f);
  }
});
