import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';

/**
 * What Tab and Shift+Tab reached outside the open dialog. Between its last and its first field the browser has the focus
 * itself, which the page sees as its body: that is no way out of the dialog.
 */
export async function reachedOutside(page: Page, dialog: Locator): Promise<string[]> {
  const outside: string[] = [];
  let inside = 0;
  const step = async (key: string): Promise<'inside' | 'browser' | 'outside'> => {
    await page.keyboard.press(key);
    const at = await dialog.evaluate((d) => {
      const el = document.activeElement;
      if (el === null || el === document.body) return { where: 'browser' as const, what: '' };
      return { where: d.contains(el) ? ('inside' as const) : ('outside' as const), what: el.outerHTML.slice(0, 90) };
    });
    if (at.where === 'outside') outside.push(`${key}: ${at.what}`);
    if (at.where === 'inside') inside += 1;
    return at.where;
  };
  // backwards from the first field over the edge of the dialog, then forwards over the same edge again
  for (let i = 0; i < 4; i++) await step('Shift+Tab');
  for (let i = 0; i < 6; i++) await step('Tab');
  // End inside: from the browser's own stop an Escape does not reach the dialog (a dialog with two fields ends there).
  if ((await step('Tab')) !== 'inside') await step('Tab');
  // a walk that never stood in the dialog says nothing about it
  expect(inside, 'fields of the dialog that had the focus').toBeGreaterThan(0);
  return outside;
}
