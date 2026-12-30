import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expectAccessible, violations, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

// An open task docked beside the view (App.svelte, TaskHead.svelte), in sections that fold (DetailSection.svelte), and
// the float it becomes at the press of a button.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const fileOf = (n: number): string => join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `e2e-tp-${n}.md`);
const idOf = (n: number): string => `lib.nvim/e2e-tp-${n}`;
const text = (n: number): string => `---\ntitle: E2e tp ${n}\nstatus: open\nprio: 1\ntags: [e2e-tp]\n---\n\nAbout task ${n}.\n\n## Plan\n\n- [x] First step\n- [ ] Second step\n`;

test.beforeEach(() => [1, 2].forEach((n) => writeFileSync(fileOf(n), text(n))));
test.afterEach(() => [1, 2].forEach((n) => removeFile(fileOf(n))));

async function open(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(`/#view=list&q=${encodeURIComponent('e2e tp')}`);
  await expect(row(page, 1)).toBeVisible({ timeout: 15_000 });
}
const row = (page: Page, n: number) => page.locator(`[data-mark-id="${idOf(n)}"]`).first();
const panel = (page: Page) => page.locator('aside[data-surface="aside"]');
const float = (page: Page) => page.locator('dialog.peek');
const box = async (l: ReturnType<typeof panel>) => (await l.boundingBox())!;

test('a task opens docked beside the list, which stays usable: j and a click change what it shows, Escape closes it', async ({ page }) => {
  await open(page, 1440);
  await row(page, 1).click();
  await expect(panel(page)).toBeVisible();
  await expect(float(page)).toBeHidden();
  await expect(panel(page).getByRole('heading', { name: 'E2e tp 1', level: 2 })).toBeVisible();
  // Beside, not over: the list ends where the panel begins.
  const main = await box(page.locator('main'));
  expect(main.x + main.width).toBeLessThanOrEqual((await box(panel(page))).x + 1);
  await expectAccessible(page, 'a task docked beside the list');
  await page.screenshot({ path: test.info().outputPath('docked-list.png') });

  await page.keyboard.press('j');
  await expect(panel(page).getByRole('heading', { name: 'E2e tp 2', level: 2 })).toBeVisible();
  await row(page, 1).click();
  await expect(panel(page).getByRole('heading', { name: 'E2e tp 1', level: 2 })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(row(page, 1)).toHaveAttribute('aria-current', 'true');
  // Its own button closes it too, and it opens again.
  await page.keyboard.press('o');
  await expect(panel(page)).toBeVisible();
  await panel(page).locator('[data-shell-close="aside"]').click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
  await row(page, 2).click();
  await expect(panel(page)).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test('what is typed into a task is there again after another one was looked at, and after it was closed', async ({ page }) => {
  await open(page, 1440);
  await row(page, 1).click();
  const note = panel(page).locator('[data-field="note"]');
  await note.fill('half a thought');
  await row(page, 2).click();
  await expect(panel(page).getByRole('heading', { name: 'E2e tp 2', level: 2 })).toBeVisible();
  await expect(note).toHaveValue('');
  await row(page, 1).click();
  await expect(note).toHaveValue('half a thought');
  await panel(page).locator('[data-shell-close="aside"]').click();
  await row(page, 1).click();
  await expect(note).toHaveValue('half a thought');
  // Emptied, nothing comes back.
  await note.fill('');
  await row(page, 2).click();
  await expect(panel(page).getByRole('heading', { name: 'E2e tp 2', level: 2 })).toBeVisible();
  await row(page, 1).click();
  await expect(panel(page).getByRole('heading', { name: 'E2e tp 1', level: 2 })).toBeVisible();
  await expect(note).toHaveValue('');
});

test('it goes along to the board, and closes in a view that is not about tasks', async ({ page }) => {
  await open(page, 1440);
  await row(page, 1).click();
  await page.getByRole('tab', { name: 'Board' }).click();
  await expect(page.locator('main .board, main [data-board]').first()).toBeVisible();
  await expect(panel(page).getByRole('heading', { name: 'E2e tp 1', level: 2 })).toBeVisible();
  await expectAccessible(page, 'a task docked beside the board');
  await page.screenshot({ path: test.info().outputPath('docked-board.png') });
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(panel(page)).toHaveCount(0);
});

test('a button makes it a float and docks it again; what is typed goes along, and the choice is kept', async ({ page }) => {
  await open(page, 1440);
  await row(page, 1).click();
  await panel(page).locator('[data-field="note"]').fill('Not written yet');
  await panel(page).getByRole('button', { name: 'Float', exact: true }).click();
  await expect(float(page)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await expect(float(page).locator('[data-field="note"]')).toHaveValue('Not written yet');
  await expectAccessible(page, 'the float of a task');
  await page.screenshot({ path: test.info().outputPath('float.png') });

  await page.reload();
  await expect(row(page, 1)).toBeVisible({ timeout: 15_000 });
  if (await float(page).isHidden()) await row(page, 1).click();
  await expect(float(page)).toBeVisible();
  await float(page).locator('[data-field="note"]').fill('Still not');
  await float(page).getByRole('button', { name: 'Dock at the right' }).click();
  await expect(float(page)).toBeHidden();
  await expect(panel(page).locator('[data-field="note"]')).toHaveValue('Still not');
  // The close of the float must not close the task a moment later.
  await page.waitForTimeout(300);
  await expect(panel(page)).toBeVisible();
});

test('its sections fold, for every task, and stay so after a reload', async ({ page }) => {
  await open(page, 1440);
  await row(page, 1).click();
  const steps = panel(page).getByRole('button', { name: /^Steps/ });
  await expect(panel(page).getByRole('heading', { level: 3 })).toHaveText([/Fields/, /Steps 1\/2/, /Notes/, /Move or discard/, /Attachments/, /Connections/]);
  await expect(steps).toHaveAttribute('aria-expanded', 'true');
  await steps.click();
  await expect(steps).toHaveAttribute('aria-expanded', 'false');
  await expect(panel(page).getByText('Second step').first()).toBeHidden();
  await expectAccessible(page, 'a section folded');
  await row(page, 2).click();
  await expect(panel(page).getByRole('heading', { name: 'E2e tp 2', level: 2 })).toBeVisible();
  await expect(steps).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(row(page, 1)).toBeVisible({ timeout: 15_000 });
  await row(page, 1).click();
  await expect(steps).toHaveAttribute('aria-expanded', 'false');
  await steps.press('Enter');
  await expect(steps).toHaveAttribute('aria-expanded', 'true');
});

for (const [name, width] of [['medium', 900], ['narrow', 375]] as const) {
  test(`${name}: it lies over the content as a drawer, with the focus, and gives it back`, async ({ page }) => {
    await open(page, width);
    const before = await box(page.locator('main'));
    await row(page, 1).click();
    await expect(panel(page)).toBeVisible();
    // It takes the content no room.
    expect((await box(page.locator('main'))).width).toBe(before.width);
    await expect(panel(page).locator('[data-shell-close="aside"]')).toBeFocused();
    // The content behind it is inert, with its landmark and its heading: these two rules do not know that.
    await expectAccessible(page, `a task as a drawer, ${name}`, ['landmark-one-main', 'page-has-heading-one']);
    await page.screenshot({ path: test.info().outputPath(`drawer-${name}.png`) });
    // The keys of the list do not reach what lies behind it.
    await page.keyboard.press('j');
    await expect(row(page, 1)).toHaveAttribute('aria-current', 'true');
    await expect(panel(page).getByRole('heading', { name: 'E2e tp 1', level: 2 })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('main') !== null)).toBe(true);
    await row(page, 2).click();
    await expect(panel(page).getByRole('heading', { name: 'E2e tp 2', level: 2 })).toBeVisible();
  });
}

test('a window made smaller keeps the open task in sight, over the content, and wide it stands beside it again', async ({ page }) => {
  await open(page, 1440);
  await row(page, 1).click();
  await expect(panel(page)).toBeVisible();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await expect(panel(page)).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  await expect(panel(page)).toBeVisible();
});

test('the message of a write stands at the left, clear of the buttons of the docked task', async ({ page }) => {
  await open(page, 1440);
  await row(page, 1).click();
  await panel(page).getByRole('checkbox', { name: 'Second step' }).click();
  const toast = page.locator('.toast');
  await expect(toast).toBeVisible();
  const at = await box(toast);
  expect(at.x + at.width).toBeLessThan((await box(panel(page))).x);
});
