// A calendar of another program in the web variant: an .ics file chosen once, read by the engine in the page, shown
// beside the tasks, remembered for the next start, and never asked of the network. The file is a fake handle, as
// the folder of page.ts is (a page from disk has no private file system to take a real one from).

import { expect, test } from './load-guard';
import type { Page } from '@playwright/test';
import { disk, openVault, pageUrl, vaultFiles, violations, watchPage } from './page';

test.use({ locale: 'en-US', timezoneId: 'Europe/Vienna' });

const pad = (n: number): string => String(n).padStart(2, '0');
const NOW = new Date();
const DAY = `${NOW.getFullYear()}${pad(NOW.getMonth() + 1)}${pad(NOW.getDate())}`;
const ics = (title: string): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', 'BEGIN:VEVENT', 'UID:one', `DTSTART;TZID=Europe/Vienna:${DAY}T100000`, `DTEND;TZID=Europe/Vienna:${DAY}T110000`, `SUMMARY:${title}`, 'END:VEVENT', 'BEGIN:VEVENT', 'UID:two', `DTSTART;VALUE=DATE:${DAY}`, 'SUMMARY:Trade fair', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');

/** Another program writes the file (its text and its time are in the page's localStorage, so a reload keeps them). */
async function exported(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => localStorage.setItem('__ics', JSON.stringify({ text: t, at: Date.now() })), text);
}

/** The choice of a file hands out that one; it is no part of the folder unless `__inside`. */
async function picker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    class IcsFile {
      kind = 'file';
      name = 'outlook.ics';
      async queryPermission() {
        return 'granted';
      }
      async getFile() {
        const { text, at } = JSON.parse(localStorage.getItem('__ics') ?? '{}') as { text: string; at: number };
        return new File([text], 'outlook.ics', { lastModified: at });
      }
    }
    w['showOpenFilePicker'] = async () => {
      if (!navigator.userActivation.isActive) throw new DOMException('a click is needed', 'SecurityError');
      return [new IcsFile()];
    };
    // What comes back from IndexedDB is made a handle again: a clone keeps the fields and loses the methods.
    const original = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result') as PropertyDescriptor;
    Object.defineProperty(IDBRequest.prototype, 'result', {
      configurable: true,
      get(this: IDBRequest) {
        const value = (original.get as () => unknown).call(this);
        const from = this.source;
        if (!Array.isArray(value) || !(from instanceof IDBObjectStore) || from.transaction.db.name !== 'tasks-web-calendars') return value;
        return value.map((item: object) => ({ ...item, handle: new IcsFile() }));
      },
    });
    // the fake folder of page.ts has no `resolve`
    let pick = w['showDirectoryPicker'] as (() => Promise<Record<string, unknown>>) | undefined;
    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true,
      get: () =>
        pick &&
        (async () => {
          const folder = await (pick as () => Promise<Record<string, unknown>>)();
          // not enumerable, so that the clone of the handle for IndexedDB leaves it out
          Object.defineProperty(folder, 'resolve', { value: async () => (w['__inside'] === true ? ['outlook.ics'] : null) });
          return folder;
        }),
      set: (next) => {
        pick = next as typeof pick;
      },
    });
  });
}

async function week(page: Page): Promise<void> {
  await page.evaluate(() => (window.location.hash = '#view=calendar'));
  await page.locator('[data-foreign-manage]').waitFor();
  await page.locator('td[data-day]').first().press('w');
  await page.locator('[data-timegrid]').waitFor();
}

async function choose(page: Page, name: string): Promise<void> {
  await page.locator('[data-foreign-manage]').click();
  await page.locator('[data-foreign-field="name"]').fill(name);
  await page.locator('[data-foreign-add]').click();
}

test('a chosen .ics file stands in the calendar, with its age, and is read again', async ({ page }) => {
  const watch = await watchPage(page);
  await picker(page);
  await openVault(page, vaultFiles());
  await exported(page, ics('Planning round'));
  const before = await disk(page);
  await week(page);
  await choose(page, 'Outlook');
  await expect(page.locator('[data-foreign-source]')).toContainText('outlook.ics');
  await page.locator('[data-foreign-close]').click();
  const timed = page.locator('[data-timegrid] [data-foreign-event]').filter({ hasText: 'Planning round' });
  await expect(timed).toBeVisible();
  await expect(page.locator('[data-allday] [data-foreign-event]').filter({ hasText: 'Trade fair' })).toBeVisible();
  await expect(page.locator('[data-foreign-file-age]')).toContainText('file of');

  // the program writes the file again under the same name
  await exported(page, ics('Planning round moved'));
  await page.locator('[data-foreign-again]').click();
  await expect(page.locator('[data-timegrid] [data-foreign-event]').filter({ hasText: 'Planning round moved' })).toBeVisible();

  // hidden and shown by its switch
  await page.locator('[data-foreign-show]').uncheck();
  await expect(page.locator('[data-foreign-event]')).toHaveCount(0);
  await page.locator('[data-foreign-show]').check();
  await expect(timed).toBeVisible();

  // nothing of it is in the folder, and nothing was asked of the network
  expect(await disk(page)).toEqual(before);
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain('connect-src https://api.github.com;');
  expect(watch.requests ?? []).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the file is remembered for the folder at the next start', async ({ page }) => {
  await picker(page);
  await openVault(page, vaultFiles());
  await exported(page, ics('Planning round'));
  await week(page);
  await choose(page, 'Outlook');
  await expect(page.locator('[data-foreign-source]')).toHaveCount(1);
  await page.goto('about:blank');
  await page.goto(pageUrl());
  // the folder used before is one click
  await page.getByRole('button', { name: /^Open/ }).click();
  await page.getByText('Eta tests').first().waitFor({ timeout: 30_000 });
  await week(page);
  await expect(page.locator('[data-timegrid] [data-foreign-event]').filter({ hasText: 'Planning round' })).toBeVisible();
});

test('a file inside the open folder is refused with the reason', async ({ page }) => {
  await picker(page);
  await openVault(page, vaultFiles());
  await exported(page, ics('Planning round'));
  await page.evaluate(() => ((window as unknown as Record<string, unknown>)['__inside'] = true));
  await week(page);
  await choose(page, 'Outlook');
  await expect(page.locator('[data-foreign-refused]')).toContainText('inside the open folder');
  await expect(page.locator('[data-foreign-source]')).toHaveCount(0);
});
