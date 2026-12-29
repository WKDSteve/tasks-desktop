import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { goTo, goToArea, moreViews, railItem, viewTab, viewTabs } from './menu';

// The area Learning of the rail against the real hub and the real engine: its views as tabs in the order of the concept
// and the rare ones under "More", the keys of the strip, a link to a view of it, and the palette. axe on the area. Which
// views it offers is learnViews.ts and shellAreas.ts (unit tests).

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

test('the area Learning: its tabs and the views under More, by keys, axe', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  // The list is shown: its area is the one marked, and the strip holds none of the learning paths.
  await expect(railItem(page, 'tasks')).toHaveAttribute('aria-current', 'page');
  await expect(railItem(page, 'learning')).not.toHaveAttribute('aria-current');
  await expect(viewTab(page, 'Learning paths')).toHaveCount(0);

  await goToArea(page, 'learning');
  await expect(page).toHaveURL(/#view=learn$/);
  await expect(railItem(page, 'learning')).toHaveAttribute('aria-current', 'page');
  // In the order of the concept: what is next, the paths, the knowledge, the badges; only what the engine serves.
  const tabs = viewTabs(page).getByRole('tab');
  await expect(tabs).toHaveText(['Overview', 'Next learning step', 'Question cards', 'Learning paths', 'Competence map', 'Knowledge', 'Badges']);
  await expect(viewTab(page, 'Competence map')).toHaveAttribute('href', /#view=pathmap/);
  await moreViews(page).click();
  const more = page.locator('[data-pop="more-views"]');
  await expect(more.getByRole('link')).toHaveText(['Competence catalogue', 'Learning statistics', 'Learning time']);
  await expectAccessible(page, 'the area Learning with More open');

  // A view under More stands as the last tab while it is shown, and is not under More as well.
  await more.getByRole('link', { name: 'Learning time' }).click();
  await expect(page).toHaveURL(/#view=learntime/);
  await expect(tabs.last()).toHaveText('Learning time');
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
  await moreViews(page).click();
  await expect(more.getByRole('link')).toHaveText(['Competence catalogue', 'Learning statistics']);
  await page.keyboard.press('Escape');

  // By keys: the arrows walk the tabs, Enter opens one, and the focus stays on it.
  await tabs.last().focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(viewTab(page, 'Learning paths')).toBeFocused();
  await expect(page).toHaveURL(/#view=learntime/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#view=paths/);
  await expect(viewTab(page, 'Learning paths')).toHaveAttribute('aria-selected', 'true');
  await expect(viewTab(page, 'Learning paths')).toBeFocused();
  await expect(tabs).toHaveCount(7);

  // Another area and back: the area opens on the view left there.
  await goToArea(page, 'tasks');
  await expect(page).toHaveURL(/#view=list/);
  await goToArea(page, 'learning');
  await expect(page).toHaveURL(/#view=paths/);

  expect(problems).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a link to a view of the area opens it, also pasted into the open page; the palette goes to the overview', async ({ page }) => {
  // Every view of the concept is built: a link to a view not built yet is a unit test of learnViews.ts.
  const problems = await pair(page, '/#view=learnstats');
  await expect(page.getByRole('heading', { name: 'Learning plans · Learning statistics', level: 2 })).toBeVisible();
  await expect(viewTab(page, 'Learning statistics')).toHaveAttribute('aria-selected', 'true');

  // The palette: "Go to Overview of the learning plans" from another view.
  await goTo(page, 'List');
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog');
  await expect(palette).toBeVisible();
  await page.keyboard.type('Go to Overview of the learning plans');
  await page.keyboard.press('Enter');
  await expect(viewTab(page, 'Overview')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/#view=learn$/);

  // A link pasted into the open page (only the fragment changes).
  await page.evaluate(() => {
    location.hash = '#view=learnstats';
  });
  await expect(viewTab(page, 'Learning statistics')).toHaveAttribute('aria-selected', 'true');

  expect(problems).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
