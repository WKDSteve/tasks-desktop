import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectAccessible } from './a11y';
import { STATE } from './global';

// Views with little content keep a reading width, and the blocks of Today and the cards of the statistics stand side by
// side on a wide window, none of them over the whole row but the bars and the table of the areas. Measured at 1440 and 2560 px.

test.use({ locale: 'en-US' });

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;
const REM = 16;

async function open(page: Page, view: string, width: number, theme: string): Promise<void> {
  await page.setViewportSize({ width, height: 1000 });
  await page.addInitScript(
    ([held, th]) => {
      sessionStorage.setItem('tasks-desktop.session', held!);
      localStorage.setItem('tasks-desktop.theme', th!);
    },
    [token(), theme],
  );
  await page.goto(`/#view=${view}`);
  await expect(page.getByRole('menubar')).toBeVisible();
}

const boxes = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width })));

async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, `width-${name}.png`) });
}

for (const [width, theme] of [
  [1440, 'light'],
  [1440, 'dark'],
  [2560, 'light'],
  [2560, 'dark'],
] as const) {
  test(`today and the statistics stand in columns at ${width} px, ${theme}`, async ({ page }) => {
    await open(page, 'today', width, theme);
    const tiles = 'section[data-tile]:has(button.grip)';
    await expect(page.locator(tiles).nth(1)).toBeVisible();
    // Polled: blocks come one after the other (the plans, the reminders).
    await expect.poll(async () => new Set((await boxes(page, tiles)).map((b) => Math.round(b.x))).size).toBeGreaterThan(1);
    for (const b of await boxes(page, tiles)) expect(b.w).toBeLessThanOrEqual(53 * REM);
    await expectAccessible(page, `today at ${width}, ${theme}`);
    await shot(page, `today-${width}-${theme}`);

    await open(page, 'stats', width, theme);
    const cards = '.stats > section[data-card]:not([data-card="chart"], [data-card="table"])';
    await expect(page.locator(cards).nth(1)).toBeVisible();
    await expect.poll(async () => new Set((await boxes(page, cards)).map((b) => Math.round(b.x))).size).toBeGreaterThan(1);
    for (const b of await boxes(page, cards)) expect(b.w).toBeLessThanOrEqual(69 * REM);
    await expectAccessible(page, `the statistics at ${width}, ${theme}`);
    await shot(page, `stats-${width}-${theme}`);
  });

  test(`the lists keep the reading width at ${width} px, ${theme}`, async ({ page }) => {
    for (const [view, root] of [
      ['abnahme', '.abnahme'],
      ['reminders', '.reminders'],
      ['contacts', '.contacts'],
      ['meetings', '.meetings'],
    ] as const) {
      await open(page, view, width, theme);
      await expect(page.locator(root)).toBeVisible();
      expect((await boxes(page, root))[0]!.w, view).toBeLessThanOrEqual(64 * REM + 1);
      await shot(page, `${view}-${width}-${theme}`);
    }
  });
}
