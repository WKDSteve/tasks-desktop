import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { violations, watchViolations } from './a11y';
import { STATE } from './global';
import { menuTab } from './menu';

// The dialogs of the calendar, the work time, the contacts, the learning paths and the menu Options that the raster of
// `dialog-focus.spec.ts` does not hold (APG modal dialog): the focus goes into the dialog, Tab and Shift+Tab never reach
// the page behind it, Escape closes it (an open hint takes the first one), and the focus is back on the button that
// opened it, or on the page when a menu did. Nothing is written: each dialog is opened, walked through and closed.

test.use({ locale: 'en-US', viewport: { width: 1100, height: 700 } });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page, start: string): Promise<void> {
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(start);
  await expect(page.getByRole('menubar')).toBeVisible();
}

/**
 * What Tab and Shift+Tab reached outside the open dialog. Between its last and its first field the browser has the focus
 * itself, which the page sees as its body: that is no way out of the dialog.
 */
async function reachedOutside(page: Page, dialog: Locator): Promise<string[]> {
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
  // a walk that never stood in the dialog says nothing about it
  expect(inside, 'fields of the dialog that had the focus').toBeGreaterThan(0);
  return outside;
}

const options = async (page: Page, entry: string): Promise<void> => {
  await menuTab(page, 'Options').click();
  await page.getByRole('menuitem', { name: entry, exact: true }).click();
};

interface Case {
  what: string;
  start: string;
  dialog: string;
  /** The button that opens it (and has the focus afterwards), or the entry of the menu Options. */
  by: { button: string; first?: (page: Page) => Promise<void> } | { entry: string };
}

const times = (page: Page): Promise<void> => page.locator('[data-calendar-time]').check();

const CASES: Case[] = [
  { what: 'a time entry, from the calendar', start: '/#view=calendar', dialog: 'dialog[data-time-dialog]', by: { button: '[data-time-new]', first: times } },
  { what: 'the import of time entries', start: '/#view=calendar', dialog: 'dialog[data-time-import]', by: { button: '[data-time-import-open]', first: times } },
  {
    what: 'the types of the time entries',
    start: '/#view=calendar',
    dialog: 'dialog[data-time-types]',
    by: {
      button: '[data-time-types-open="legend"]',
      first: async (page) => {
        await times(page);
        await page.locator('[data-time-legend] summary').click();
      },
    },
  },
  { what: 'the other calendars', start: '/#view=calendar', dialog: 'dialog[data-foreign-sources]', by: { button: '[data-foreign-manage]' } },
  { what: 'a time entry, from the work time', start: '/#view=worktime', dialog: 'dialog[data-time-dialog]', by: { button: '[data-worktime-new]' } },
  { what: 'the calendar file', start: '/#view=worktime', dialog: 'dialog[data-time-export]', by: { button: '[data-worktime-export]' } },
  // `button[...]`: the part of the dialog carries the same name as the button that opens it, and for a moment after
  // Escape both are there (the dialog is closed, its content not yet gone).
  { what: 'the import of contacts', start: '/#view=contacts', dialog: 'dialog.contacts-io', by: { button: 'button[data-contacts-import]' } },
  { what: 'the export of contacts', start: '/#view=contacts', dialog: 'dialog.contacts-io', by: { button: 'button[data-contacts-export]' } },
  { what: 'a learning path from a draft', start: '/#view=paths', dialog: 'dialog[data-path-draft]', by: { button: '[data-path-from-draft]' } },
  { what: 'the engine variables', start: '/#view=list', dialog: 'dialog[data-engine-vars]', by: { entry: 'Engine variables ...' } },
  { what: 'the reading places', start: '/#view=list', dialog: 'dialog[data-reading]', by: { entry: 'Reading places ...' } },
  { what: 'the mail account', start: '/#view=list', dialog: 'dialog[data-mail-account]', by: { entry: 'Mail account ...' } },
  { what: 'the calendar address', start: '/#view=list', dialog: 'dialog[data-calendar-address]', by: { entry: 'Calendar address ...' } },
];

for (const { what, start, dialog: selector, by } of CASES) {
  test(`the dialog of ${what}: the focus goes in, Tab stays inside, Escape closes it, the focus is back`, async ({ page }) => {
    await pair(page, start);
    if ('entry' in by) {
      await options(page, by.entry);
    } else {
      await by.first?.(page);
      await page.locator(by.button).click();
    }
    const dialog = page.locator(`${selector}[open]`);
    await expect(dialog).toBeVisible();
    await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    expect(await reachedOutside(page, dialog)).toEqual([]);
    expect(await violations(page)).toEqual([]);

    await page.keyboard.press('Escape');
    if (await dialog.count()) await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    if ('entry' in by) {
      // the entry of the menu is gone: the focus is on the page, not lost on its body
      await expect.poll(() => page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)).toBe(true);
    } else {
      await expect(page.locator(by.button)).toBeFocused();
    }
  });
}
