import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { menuTab, openExportMenu, submenu } from './menu';

// The tabs View, Plan and Review of the menu bar against the real hub and engine: only views, the daily ones and the submenu
// More in View, the saved views under their own name, the export as a submenu, and the theme and the tiles in Options.
// Which view is offered where is viewTabMenu.ts (unit tests).

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

test('View: the daily views and More, a view chosen in Review, its link and its dot', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await expect(menuTab(page, 'View')).toHaveAccessibleName('View, current: List');
  await menuTab(page, 'View').click();
  const menu = page.getByRole('menu', { name: /^View/ });
  // Views only: no export entry, no tiles, no theme beside them.
  await expect(menu.getByRole('group', { name: 'Daily' })).toBeVisible();
  for (const name of ['Today', 'List', 'Board', 'Inbox']) {
    await expect(menu.getByRole('menuitemradio', { name, exact: true })).toBeVisible();
  }
  // Plan, Connections and the Acceptance are in the tabs Plan and Review; the calendar and the other dates are in the tab Office.
  for (const name of ['Plan', 'Connections', 'Acceptance', 'Overview', 'Areas', 'Finished']) {
    await expect(menu.getByRole('menuitemradio', { name, exact: true })).toHaveCount(0);
  }
  await expect(menu.getByRole('menuitemradio', { name: 'Calendar', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Save tasks as CSV file ...' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: /tiles/ })).toHaveCount(0);
  await expect(menu.getByRole('menuitemradio', { name: 'Dark' })).toHaveCount(0);
  for (const name of ['More', 'Export']) await expect(submenu(page, name)).toBeVisible();
  // The saved views are named so, and sit in More with the repos.
  await submenu(page, 'More').hover();
  const more = page.getByRole('menu', { name: 'More' });
  await expect(more.getByRole('menuitemradio', { name: 'Saved views', exact: true })).toHaveAttribute('href', /#view=views/);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // The tab Review: its views are links to their places, and the view shown is named by the tab.
  await menuTab(page, 'Review').click();
  const check = page.getByRole('menu', { name: /^Review/ });
  await expect(check.getByRole('menuitemradio')).toHaveText(['Acceptance', 'Overview', 'Areas', 'History', 'Figures', 'Finished']);
  await expect(check.getByRole('menuitemradio', { name: 'Finished' })).toHaveAttribute('href', /#view=done/);
  await check.getByRole('menuitemradio', { name: 'Overview' }).click();
  await expect(page).toHaveURL(/#view=stats/);
  await expect(menuTab(page, 'Review')).toHaveAccessibleName('Review, current: Statistics: Overview');
  await expect(menuTab(page, 'View')).toHaveAccessibleName('View');
  expect(problems).toEqual([]);
});

test('Plan: the project tree and the plans are there; a submenu opens with the keys and the view is chosen with Enter', async ({ page }) => {
  await pair(page, '/#view=list');
  await menuTab(page, 'Plan').click();
  await expect(page.getByRole('menu', { name: /^Plan/ }).getByRole('menuitemradio').first()).toHaveText('Plan');
  await page.keyboard.press('Escape');
  await menuTab(page, 'View').focus();
  await page.keyboard.press('ArrowDown');
  await submenu(page, 'More').focus();
  await page.keyboard.press('ArrowRight');
  const more = page.getByRole('menu', { name: 'More' });
  await expect(more.getByRole('menuitemradio').first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#view=views/);
});

test('Review: the views of the statistics in their section, each with its cards, its link and the dot', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await menuTab(page, 'Review').click();
  const menu = page.getByRole('menu', { name: /^Review/ });
  await expect(menu.getByRole('group', { name: 'Statistics' })).toBeVisible();
  await expect(menu.getByRole('group', { name: 'Look back' })).toBeVisible();
  await menu.getByRole('menuitemradio', { name: 'Areas' }).click();
  await expect(page).toHaveURL(/#view=statsareas/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistics: Areas');
  await expect(menuTab(page, 'Review')).toHaveAccessibleName('Review, current: Statistics: Areas');
  const cards = page.locator('.stats [data-card]');
  await expect(cards).toHaveCount(2);
  await expect(page.locator('.stats [data-card="chart"]')).toBeVisible();
  await expect(page.locator('.stats [data-card="table"]')).toBeVisible();
  await expectAccessible(page, 'statistics: areas');
  // Another view of the family, by the keys: the cards change, the filter bar stays.
  await menuTab(page, 'Review').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByRole('menuitemradio', { name: 'Figures' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#view=statsfigures/);
  await expect(cards).toHaveCount(1);
  await expect(page.locator('.stats [data-card="figures"]')).toBeVisible();
  // The overview has every card, as the statistics had before.
  await page.goto('/#view=stats');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistics: Overview');
  await expect(cards).toHaveCount(4);
  expect(problems).toEqual([]);
});

test('View: the export is a submenu that names the view it takes', async ({ page }) => {
  await pair(page, '/#view=list');
  await openExportMenu(page);
  const menu = page.getByRole('menu', { name: 'Export' });
  await expect(menu.getByText('Exporting: List')).toBeVisible();
  await expect(menu.getByRole('group', { name: 'Save' })).toBeVisible();
  const [csv] = await Promise.all([
    page.waitForEvent('download'),
    menu.getByRole('menuitem', { name: 'Save tasks as CSV file ...', exact: true }).click(),
  ]);
  expect(csv.suggestedFilename()).toMatch(/^tasks-list-\d{4}-\d{2}-\d{2}\.csv$/);
});

test('Options: the theme and the display switches are there, the tiles only on Today', async ({ page }) => {
  await pair(page, '/#view=list');
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  const options = page.getByRole('menu', { name: 'Options' });
  await expect(options.getByRole('menuitemradio', { name: 'Dark' })).toBeVisible();
  await expect(options.getByRole('menuitemcheckbox', { name: /Zebra|zebra/ })).toBeVisible();
  await expect(options.getByRole('group', { name: 'Overview “Today”' })).toHaveCount(0);
  await expect(options.getByRole('menuitem', { name: /Reset the order of the tiles/ })).toHaveCount(0);
  await options.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectAccessible(page, 'the page in the dark theme');
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await menuTab(page, 'View').click();
  await page.getByRole('menuitemradio', { name: 'Today', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Options' }).getByRole('menuitem', { name: /Reset the order of the tiles/ })).toBeVisible();
  await expect(page.getByRole('menu', { name: 'Options' }).getByRole('menuitem', { name: /Show hidden tiles/ })).toBeVisible();
});

test('View: in a narrow window the submenu folds open inside the menu, in the light and the dark theme', async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 760 });
  await pair(page, '/#view=list');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await menuTab(page, 'View').click();
    await submenu(page, 'More').click();
    const time = page.getByRole('menu', { name: 'More' });
    await expect(time).toBeVisible();
    await expect(time).toHaveClass(/mb-fold/);
    const box = await time.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(380);
    await expectAccessible(page, `the folded submenu (${scheme})`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
});
