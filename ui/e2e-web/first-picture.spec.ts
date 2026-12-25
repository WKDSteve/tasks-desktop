// The first picture of the single file. Its style lies in the file as a compressed part (web/pack.mjs) and is put in by
// the script (src/web/page-style.ts); the head holds the ground and the colour of the text. So the page has its colours
// from its first frame on, shows nothing without a style, and says so when the style is damaged.

import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { watchPage as watchKitPage } from 'appkit-web/e2e';
import { expect, test } from './load-guard';
import { pageUrl, violations, watchPage } from './page';
import { cutFile, holdUnpacking } from './parts';

const GROUND = { light: [0xf4, 0xf8, 0xf6], dark: [0x10, 0x15, 0x13] } as const;
const PHONE = { width: 390, height: 844 };
const entry = (page: Page) => page.getByRole('button', { name: /Choose folder|Ordner wählen/ });

/** The colour of the first pixels of a picture, read by a page of its own. */
async function corner(reader: Page, png: string): Promise<number[]> {
  return reader.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
    pen.drawImage(bitmap, 0, 0);
    return [...pen.getImageData(2, 2, 1, 1).data.slice(0, 3)];
  }, png);
}

/** Alike but for a rounding; no more: the dark ground a browser draws by itself (#121212) is 3 away from the one of the page. */
const alike = (a: readonly number[], b: readonly number[]) => a.every((v, i) => Math.abs(v - (b[i] ?? 999)) <= 1);

for (const scheme of ['light', 'dark'] as const) {
  test(`before the style is unpacked the page has its ground, and nothing else (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await watchPage(page);
    await holdUnpacking(page, 'before');
    await page.goto(pageUrl());
    // the script has run up to the wait: the icon of the tab is its first step
    await expect(page.locator('link[rel=icon]')).toHaveCount(1);
    await expect(page.locator('#app')).toBeEmpty();
    const reader = await page.context().newPage();
    expect(alike(await corner(reader, (await page.screenshot()).toString('base64')), GROUND[scheme])).toBe(true);
    await reader.close();
    await page.evaluate(() => (window as unknown as { __go: () => void }).__go());
    await expect(entry(page)).toBeVisible();
    expect(await page.evaluate(() => getComputedStyle(document.body).margin)).toBe('0px');
    expect(await violations(page)).toEqual([]);
  });

  test(`on a slow processor no frame shows another ground or a page without its style (${scheme})`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the frames and the slow processor are asked from the DevTools of Chrome');
    test.slow();
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ colorScheme: scheme });
    await page.addInitScript(() => {
      const w = window as unknown as { __bare: number };
      w.__bare = 0;
      const look = () => {
        const app = document.getElementById('app');
        if (app?.firstElementChild && getComputedStyle(document.body).marginTop !== '0px') w.__bare += 1;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    const reader = await page.context().newPage();
    // The page before has a colour of its own: a frame of it is told from a white flash of the page.
    const before = test.info().outputPath('before.html');
    writeFileSync(before, '<!doctype html><style>html{background:#f0f}</style>');
    await page.bringToFront();
    await page.goto(pathToFileURL(before).href);
    const devtools = await page.context().newCDPSession(page);
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const frames: string[] = [];
    devtools.on('Page.screencastFrame', ({ data, sessionId }) => {
      frames.push(data);
      void devtools.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
    });
    await devtools.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
    await page.goto(pageUrl());
    await expect(entry(page)).toBeVisible({ timeout: 60_000 });
    await devtools.send('Page.stopScreencast');
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const colours: number[][] = [];
    for (const frame of frames) colours.push(await corner(reader, frame));
    const own = colours.filter((c) => !alike(c, [255, 0, 255]));
    expect(own.length, 'frames of the page').toBeGreaterThan(0);
    expect(own.filter((c) => !alike(c, GROUND[scheme]))).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __bare: number }).__bare), 'frames without the style').toBe(0);
  });
}

test('without DecompressionStream the page has its style', async ({ page }) => {
  await page.addInitScript(() => delete (window as { DecompressionStream?: unknown }).DecompressionStream);
  await page.goto(pageUrl());
  await expect(entry(page)).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).margin)).toBe('0px');
});

test.describe('in English', () => {
  test.use({ locale: 'en-US' });

  test('a damaged style is said in words that can be read', async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    const url = cutFile('page-style', testInfo.outputPath('cut.html'));
    await watchKitPage(page, { pageUrl: url });
    await page.goto(url);
    const said = page.getByRole('alert');
    await expect(said).toHaveText(/^The page could not load its look: the file is damaged/);
    await expect(entry(page)).toHaveCount(0);
    expect(await said.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(229, 233, 231)');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(16, 21, 19)');
    expect(await violations(page)).toEqual([]);
  });
});
