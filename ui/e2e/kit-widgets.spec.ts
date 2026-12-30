// The widgets of the kit (appkit-ui) after the patterns of the APG, with the real keyboard of a real browser: the kit's
// own tests run them in jsdom (`*.apg.dom.test.ts`), which has no focus order of a page, no layout and no hover. Here
// they are the ones of this page: the context menu of a row, the menu bar, the choice of the areas (MultiSelect) and
// the hint popup. What only a screen reader or Safari shows stays a hand run
// (appkit/abnahme-ui-kit-widgets-im-echten-browser-tab-typeahead).

import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { goTo } from './menu';

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page): Promise<void> {
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.locator('button.row').first()).toBeVisible();
}

/** The accessible name of the element with the focus, or its tag when it has none. */
const focusedName = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return 'body';
    return (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim();
  });

test('Tab out of an open context menu closes it and moves on in the page from its trigger', async ({ page }) => {
  // Red with the kit up to v0.92.1: the focus fell to the body. Fixed in appkit@35d219e (v0.92.2).
  await pair(page);
  const trigger = page.locator('button.row').first();
  await trigger.focus();
  await trigger.press('Shift+F10');
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  // The keyboard opened it on its first item.
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu).toHaveCount(0);
  // The focus is past the trigger in the order of the page: not in the menu, not lost, not before it.
  const after = await page.evaluate(() => {
    const trigger = document.querySelector('button.row');
    const now = document.activeElement;
    if (!trigger || !now || now === document.body) return 'lost';
    return trigger.compareDocumentPosition(now) & Node.DOCUMENT_POSITION_FOLLOWING ? 'after' : 'before';
  });
  expect(after).toBe('after');
});

test('the menu bar: a letter in an open menu goes to the next item with it, a letter on a title of the open bar to the next title', async ({
  page,
}) => {
  await pair(page);
  // Down on a title opens its menu on the first item.
  const help = page.getByRole('menuitem', { name: 'Help', exact: true });
  await help.focus();
  await page.keyboard.press('ArrowDown');
  const items = page.getByRole('menu').getByRole('menuitem');
  await expect(items.first()).toBeFocused();
  // In the menu: a letter goes to the next item that starts with it.
  const names = (await items.allInnerTexts()).map((t) => t.trim());
  const target = names.findIndex((n, i) => i > 0 && /^[a-z]/i.test(n));
  expect(target).toBeGreaterThan(0);
  const letter = names[target]!.charAt(0).toLowerCase();
  await page.keyboard.press(letter);
  expect((await focusedName(page)).toLowerCase().startsWith(letter)).toBe(true);
  expect(await focusedName(page)).not.toBe(names[0]);

  // Escape closes onto the title; with a menu open again, Left goes to the title before and opens its menu, and a
  // letter on a title goes to the next title with it.
  await page.keyboard.press('Escape');
  await expect(help).toBeFocused();
  await expect(page.getByRole('menu')).toHaveCount(0);
  const work = page.getByRole('menuitem', { name: 'Work', exact: true });
  await work.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await work.focus();
  // The letters typed in the menu before are a word for a short while: wait it out.
  await page.waitForTimeout(1100);
  await page.keyboard.press('p');
  await expect(page.getByRole('menuitem', { name: 'Project', exact: true })).toBeFocused();
  await page.waitForTimeout(1100);
  await page.keyboard.press('o');
  await expect(page.getByRole('menuitem', { name: 'Options', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
});

test('the choice of the areas: Down opens it on the first option, the arrows and Home/End walk, Home/End in its search stay text keys', async ({
  page,
}) => {
  await pair(page);
  // In the area Tasks the areas are rows of the side bar; the statistics have the choice.
  await goTo(page, 'Overview');
  const button = page.locator('button.trigger', { hasText: 'Areas' }).first();
  await expect(button).toBeVisible();
  // A group of checkboxes, not a menu: no menu semantics on the button.
  await expect(button).not.toHaveAttribute('aria-haspopup', 'menu');
  await button.focus();
  await page.keyboard.press('ArrowDown');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const popup = page.getByRole('group', { name: 'Areas' });
  const options = popup.locator('ul input[type=checkbox]');
  const count = await options.count();
  expect(count).toBeGreaterThanOrEqual(2);
  await expect(options.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(options.nth(count - 1)).toBeFocused();
  // The list does not wrap past its end.
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(count - 1)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(options.first()).toBeFocused();

  const search = popup.getByRole('searchbox', { name: 'Narrow the list' });
  if ((await search.count()) > 0) {
    await search.fill('lib');
    await page.keyboard.press('Home');
    await expect(search).toBeFocused();
    expect(await search.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(0);
    await page.keyboard.press('End');
    await expect(search).toBeFocused();
    expect(await search.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(3);
  }
  // Escape closes it and gives the focus back to the button.
  await page.keyboard.press('Escape');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
});

test('the hint popup stays while the pointer is on it, and Escape closes it without moving the focus', async ({ page }) => {
  await pair(page);
  await goTo(page, 'Overview');
  // An element with a hint and the focus somewhere else: the search of the statistics keeps the focus all the way.
  const search = page.getByRole('searchbox', { name: /search/i }).first();
  await search.focus();
  // The choice of the areas carries its hint as the kit's tooltip (an info button shows its text on focus and click).
  const hinted = page.locator('button.trigger', { hasText: 'Areas' }).first();
  await expect(hinted).toBeVisible();
  await hinted.hover();
  const tip = page.locator('#hint-tip');
  await expect(tip).toBeVisible();
  // From the element onto the popup: it stays.
  const box = (await tip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.waitForTimeout(400);
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(search).toBeFocused();
});
