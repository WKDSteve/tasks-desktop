import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { reachedOutside } from './dialog-walk';
import { expect, test } from './fixtures';
import { violations, watchViolations } from './a11y';
import { STATE } from './global';

// The dialogs of the calendar, the work time, the contacts, and the learning paths that the raster of
// `dialog-focus.spec.ts` does not hold (APG modal dialog): the focus goes into the dialog, Tab and Shift+Tab never reach
// the page behind it, Escape closes it (an open hint takes the first one), and the focus is back on the button that
// opened it. (The options are no modal dialog: `options-float.spec.ts`.) Nothing is written: each dialog is opened, walked through and closed.

test.use({ locale: 'en-US', viewport: { width: 1100, height: 700 } });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page, start: string): Promise<void> {
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(start);
  await expect(page.getByRole('menubar')).toBeVisible();
}

interface Case {
  what: string;
  start: string;
  dialog: string;
  /** The button that opens it (and has the focus afterwards, unless `back` names another). */
  by: { button: string; first?: (page: Page) => Promise<void>; back?: string };
}

const times = (page: Page): Promise<void> => page.locator('[data-calendar-time]').check();

/** The import and the export of contacts stand behind this button, which has the focus afterwards. */
const FILES = '[data-pop="contacts-files"] > button';
const files = (page: Page): Promise<void> => page.locator(FILES).click();

const CASES: Case[] = [
  { what: 'a time entry, from the calendar', start: '/#view=calendar', dialog: 'dialog[data-time-dialog]', by: { button: '[data-time-new]', first: times } },
  { what: 'the import of time entries', start: '/#view=calendar', dialog: 'dialog[data-time-import]', by: { button: '[data-time-import-open]', first: times } },
  { what: 'the other calendars', start: '/#view=calendar', dialog: 'dialog[data-foreign-sources]', by: { button: '[data-foreign-manage]' } },
  { what: 'a time entry, from the work time', start: '/#view=worktime', dialog: 'dialog[data-time-dialog]', by: { button: '[data-worktime-new]' } },
  { what: 'the calendar file', start: '/#view=worktime', dialog: 'dialog[data-time-export]', by: { button: '[data-worktime-export]' } },
  // `button[...]`: the part of the dialog carries the same name as the button that opens it, and for a moment after
  // Escape both are there (the dialog is closed, its content not yet gone).
  { what: 'the import of contacts', start: '/#view=contacts', dialog: 'dialog.contacts-io', by: { button: 'button[data-contacts-import]', first: files, back: FILES } },
  { what: 'the export of contacts', start: '/#view=contacts', dialog: 'dialog.contacts-io', by: { button: 'button[data-contacts-export]', first: files, back: FILES } },
  { what: 'a learning path from a draft', start: '/#view=paths', dialog: 'dialog[data-path-draft]', by: { button: '[data-path-from-draft]' } },
];

for (const { what, start, dialog: selector, by } of CASES) {
  test(`the dialog of ${what}: the focus goes in, Tab stays inside, Escape closes it, the focus is back`, async ({ page }) => {
    await pair(page, start);
    await by.first?.(page);
    await page.locator(by.button).click();
    const dialog = page.locator(`${selector}[open]`);
    await expect(dialog).toBeVisible();
    await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    expect(await reachedOutside(page, dialog)).toEqual([]);
    expect(await violations(page)).toEqual([]);

    await page.keyboard.press('Escape');
    if (await dialog.count()) await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(by.back ?? by.button)).toBeFocused();
  });
}
