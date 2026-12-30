import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { exportButton, goTo, goToArea, railItem, viewTab, viewTabs } from './menu';
import { OPEN_TASK } from './open-task';

// The pinned tabs of an area against the real hub: a task, a plan and a report beside the views, after a reload, and
// closed again. The files have names only this test uses.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const file = (...path: string[]): string => join(state().vault, 'lib.nvim', 'ROADMAP', ...path);
const TASK = (): string => file('tasks', 'e2e-pin-task.md');
const PLAN = (): string => file('plans', 'e2e-pin-plan.md');
const REPORT = (): string => file('reports', '2026-12-01_e2e-pin-report.md');

/**
 * Until the hub's own list has the plan and the task (or no longer has them): a page that is opened at the address of a
 * plan the hub does not know yet lets the choice go, as it does with one that was deleted.
 */
const hubKnows = (page: Page, there: boolean): Promise<void> =>
  expect
    .poll(
      async () => {
        const r = await page.request.get('/api/tasks/snapshot', { headers: { Authorization: `Bearer ${state().token}` } });
        const { tasks, plans } = (await r.json()) as { tasks: { id: string }[]; plans?: { id: string }[] };
        return [...tasks, ...(plans ?? [])].filter((x) => /^lib\.nvim\/e2e-pin-(task|plan)$/.test(x.id)).length;
      },
      { timeout: 15_000 },
    )
    .toBe(there ? 2 : 0);

test.beforeEach(async ({ page }) => {
  for (const [path, text] of [
    [TASK(), '---\ntitle: Pinned zeta task\nstatus: open\ncreated: 2026-12-01\nupdated: 2026-12-01\n---\n\nThe text of zeta.\n'],
    [PLAN(), '---\ntitle: Pinned zeta plan\nstatus: doing\nareas: [lib.nvim]\nphase_order: []\ncreated: 2026-12-01\nupdated: 2026-12-01\n---\n\nThe plan.\n'],
    [REPORT(), '# Pinned zeta report\n\nThe report of zeta.\n'],
  ] as const) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  await hubKnows(page, true);
});
test.afterEach(async ({ page }) => {
  for (const path of [TASK(), PLAN(), REPORT()]) removeFile(path);
  await hubKnows(page, false);
});

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(viewTabs(page)).toBeVisible();
  return problems;
}

test('a task is pinned from its float: a tab that fills the page, kept over a reload, walked by Back, and closed', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  const row = page.locator('button.row', { hasText: 'Pinned zeta task' });
  await row.click();
  const float = page.locator(OPEN_TASK);
  await float.getByRole('button', { name: 'Pin as a tab' }).click();
  await expect(float).toBeHidden();
  const tab = viewTab(page, 'Pinned zeta task');
  const detail = page.locator('main [data-task-detail]');
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(detail).toContainText('The text of zeta.');
  await expect(page.locator('main .rows')).toHaveCount(0);
  // The area stays, and what exports a list is not there for a task.
  await expect(railItem(page, 'tasks')).toHaveAttribute('aria-current', 'page');
  await expect(exportButton(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#view=list&open=.*e2e-pin-task&full=1/);
  await expectAccessible(page, 'a pinned task');

  // The view beside it, and back to the task.
  await viewTab(page, 'List').click();
  await expect(detail).toHaveCount(0);
  await expect(viewTab(page, 'List')).toHaveAttribute('aria-selected', 'true');
  await page.goBack();
  await expect(detail).toContainText('The text of zeta.');
  await expect(tab).toHaveAttribute('aria-selected', 'true');

  await page.reload();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(detail).toContainText('The text of zeta.');
  // Only the area it was pinned in has it.
  await goToArea(page, 'plan');
  await expect(viewTab(page, 'Plan')).toBeVisible();
  await expect(tab).toHaveCount(0);

  await goToArea(page, 'tasks');
  await tab.click();
  await tab.press('Delete');
  await expect(tab).toHaveCount(0);
  // Its neighbour is shown and has the focus.
  await expect(viewTab(page, 'Inbox')).toBeFocused();
  await expect(viewTab(page, 'Inbox')).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(viewTab(page, 'List')).toBeVisible();
  await expect(tab).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a pinned task that is gone says so in its tab, a renamed one has its new name', async ({ page }) => {
  await pair(page, '/#view=list');
  await page.locator('button.row', { hasText: 'Pinned zeta task' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pin as a tab' }).click();
  await expect(viewTab(page, 'Pinned zeta task')).toHaveAttribute('aria-selected', 'true');
  await viewTab(page, 'List').click();
  writeFileSync(TASK(), readFileSync(TASK(), 'utf8').replace('zeta task', 'zeta renamed'));
  await expect(viewTab(page, 'Pinned zeta renamed')).toBeVisible();
  removeFile(TASK());
  await expect(viewTabs(page).getByRole('tab', { name: /^Pinned zeta renamed ?, no longer there/ })).toBeVisible();
});

test('a tab pinned before the classes of the areas are read stays over a reload', async ({ page }) => {
  const gate = Promise.withResolvers<void>();
  let held = 0;
  await page.route('**/api/tasks/areas', async (route) => {
    held += 1;
    await gate.promise;
    await route.continue().catch(() => undefined);
  });
  await pair(page, '/#view=plan&plan=lib.nvim%2Fe2e-pin-plan');
  await expect.poll(() => held).toBeGreaterThan(0);
  await page.locator('[data-tab-pin]').click();
  const plan = viewTab(page, 'Pinned zeta plan');
  await expect(plan).toBeVisible();
  const kept = () => page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith('tasks-desktop.tabs'))?.[1] ?? '');
  expect(await kept()).not.toContain('zeta');
  gate.resolve();
  await expect.poll(kept).toContain('zeta');
  await page.reload();
  await expect(plan).toBeVisible();
});

test('a plan and a report are pinned beside their views; the tab of the view shows the view without them', async ({ page }) => {
  const problems = await pair(page, '/#view=plan&plan=lib.nvim%2Fe2e-pin-plan');
  const pin = page.locator('[data-tab-pin]');
  const which = page.locator('.plan-select select');
  await expect(pin).toHaveAccessibleName('Pin as a tab: Pinned zeta plan');
  await pin.click();
  const plan = viewTab(page, 'Pinned zeta plan');
  await expect(plan).toHaveAttribute('aria-selected', 'true');
  await expect(pin).toHaveCount(0);
  await viewTab(page, 'Plan').click();
  await expect(viewTab(page, 'Plan')).toHaveAttribute('aria-selected', 'true');
  await expect(which).toHaveValue('');
  await goTo(page, 'Working order');
  await plan.click();
  await expect(which).toHaveValue('lib.nvim/e2e-pin-plan');

  await goToArea(page, 'documents');
  await page.locator('[data-report="lib.nvim/2026-12-01_e2e-pin-report"]').click();
  await expect(pin).toHaveAccessibleName('Pin as a tab: Pinned zeta report');
  await pin.click();
  const report = viewTab(page, 'Pinned zeta report');
  await expect(report).toHaveAttribute('aria-selected', 'true');
  await viewTab(page, 'Reference works').click();
  await page.reload();
  await report.click();
  await expect(page.locator('main')).toContainText('The report of zeta.');
  await viewTab(page, 'Reports').click();
  await expect(viewTab(page, 'Reports')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('main')).not.toContainText('The report of zeta.');
  await goToArea(page, 'plan');
  await expect(plan).toBeVisible();
  expect(problems).toEqual([]);
});
