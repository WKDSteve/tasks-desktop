import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';

// The board, the saved views and the inbox are loaded on demand (`ViewsView`, `BoardView`, `InboxView`: the start has a
// budget, tools/check-bundle-size.py). They must not flicker for it: their chunk comes while the page is idle after its
// start, and a view opened again is drawn in the frame of its heading (`ui/src/views/loader.ts`).

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

/** The chunks of the page fetched so far, by the start of their name (`ViewsView` for `ViewsView-<hash>.js`). */
const fetched = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => /\/assets\/[^/]+\.js$/.test(name))
      .map((name) => (/\/assets\/([A-Za-z]+)-/.exec(name)?.[1] ?? '')),
  );

/**
 * Samples every frame until `stop`: the heading of the page and whether the view under it is there. A frame with the
 * heading of a view but without the view is the flicker.
 */
async function sampleFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { frames_: { heading: string; board: boolean; views: boolean; inbox: boolean }[]; sampling: boolean };
    w.frames_ = [];
    w.sampling = true;
    const sample = () => {
      if (!w.sampling) return;
      w.frames_.push({
        heading: document.querySelector('main h1')?.textContent?.trim() ?? '',
        board: document.querySelector('main [role="group"][aria-label="Board"]') !== null,
        views: document.querySelector('main [role="group"][aria-label="Saved views"]') !== null,
        inbox: document.querySelector('main section.inbox') !== null,
      });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

async function emptyFrames(page: Page): Promise<string[]> {
  const frames = await page.evaluate(() => {
    const w = window as unknown as { frames_: { heading: string; board: boolean; views: boolean; inbox: boolean }[]; sampling: boolean };
    w.sampling = false;
    return w.frames_;
  });
  expect(frames.length).toBeGreaterThan(0);
  return frames
    .filter(
      (f) =>
        (f.heading === 'Board' && !(f.board && f.views)) || (f.heading === 'Views' && !f.views) || (f.heading === 'Inbox' && !f.inbox),
    )
    .map((f) => JSON.stringify(f));
}

async function chord(page: Page, key: string): Promise<void> {
  await page.keyboard.press('g');
  await page.keyboard.press(key);
}

test('the board, the views and the inbox come without flicker: fetched while idle after the start, drawn with their heading', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await expect(page.locator('main h1')).toHaveText('List');
  // Not opened, yet fetched: the page did it on its own once it was ready.
  await expect.poll(() => fetched(page), { message: 'the chunk of the views is fetched while the page is idle' }).toContain('ViewsView');
  expect(await fetched(page)).toContain('BoardView');
  expect(await fetched(page)).toContain('InboxView');
  // Wait until the module has been evaluated, not only fetched: importing the same address resolves after it.
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => /\/assets\/ViewsView-[^/]+\.js$/.test(name));
    if (url) await import(url);
  });
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => /\/assets\/InboxView-[^/]+\.js$/.test(name));
    if (url) await import(url);
  });
  await page.locator('main').click({ position: { x: 5, y: 5 } });

  await sampleFrames(page);
  await chord(page, 'b');
  await expect(page.getByRole('group', { name: 'Board' })).toBeVisible();
  // To the list and back, and to the views: each time a new element, each time at once.
  await chord(page, 'l');
  await expect(page.locator('main h1')).toHaveText('List');
  await chord(page, 'b');
  await expect(page.getByRole('group', { name: 'Board' })).toBeVisible();
  await chord(page, 'v');
  await expect(page.locator('main h1')).toHaveText('Views');
  await expect(page.getByRole('group', { name: 'Saved views' })).toBeVisible();
  await chord(page, 'i');
  await expect(page.locator('main h1')).toHaveText('Inbox');
  expect(await emptyFrames(page), 'frames with the heading of a view but without the view').toEqual([]);
  expect(problems).toEqual([]);
});

test('the list comes without flicker from Today, at once after the key, and its search box takes the cursor', async ({ page }) => {
  // The list is loaded on demand too (every view but Today, ui/src/views/startViews.test.ts): fetched while idle after
  // the start, it must draw with its heading, in the frame after the key, as when it was in the start.
  const problems = await pair(page, '/#view=today');
  await expect(page.locator('main h1')).toHaveText('Today');
  await expect.poll(() => fetched(page), { message: 'the chunk of the list is fetched while the page is idle' }).toContain('ListView');
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => /\/assets\/ListView-[^/]+\.js$/.test(name));
    if (url) await import(url);
  });
  await page.locator('main').click({ position: { x: 5, y: 5 } });

  // Every frame: the heading, whether the list is under it, and when; the time of the key that asked for it.
  await page.evaluate(() => {
    const w = window as unknown as { listFrames: { at: number; heading: string; list: boolean }[]; sampling: boolean; keyAt: number };
    w.listFrames = [];
    w.sampling = true;
    w.keyAt = 0;
    window.addEventListener('keydown', (event) => {
      if (event.key === 'l') w.keyAt = performance.now();
    }, { capture: true });
    const sample = (at: number) => {
      if (!w.sampling) return;
      w.listFrames.push({
        at,
        heading: document.querySelector('main h1')?.textContent?.trim() ?? '',
        list: document.querySelector('main section.list') !== null,
      });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await chord(page, 'l');
  await expect(page.locator('main h1')).toHaveText('List');
  await expect(page.locator('main section.list')).toBeVisible();
  const { frames, keyAt } = await page.evaluate(() => {
    const w = window as unknown as { listFrames: { at: number; heading: string; list: boolean }[]; sampling: boolean; keyAt: number };
    w.sampling = false;
    return { frames: w.listFrames, keyAt: w.keyAt };
  });
  expect(frames.filter((f) => f.heading === 'List' && !f.list).map((f) => JSON.stringify(f)), 'frames with the heading of the list but without it').toEqual([]);
  const drawn = frames.find((f) => f.list && f.at >= keyAt);
  expect(drawn, 'a frame with the list after the key').toBeDefined();
  const delay = (drawn?.at ?? 0) - keyAt;
  test.info().annotations.push({ type: 'list switch (ms)', description: delay.toFixed(1) });
  // One frame is about 17 ms (measured here: 7 ms to the first frame with the list); a chunk fetched on the switch would
  // be a round trip to the hub and its parse on top. The runner builds alongside and is slower in every step
  // (playwright.config.ts), so it gets more room; the frames above are the check that holds there too.
  expect(delay, 'from the key to the first frame with the list').toBeLessThan(process.env.CI ? 300 : 100);

  // The search box is handed up through `Lazy` (no binding there): `/` in the list puts the cursor in it.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: 'Search id and title' })).toBeFocused();
  expect(problems).toEqual([]);
});

test('a deep link to the list loads it at the start, and / before its chunk came still finds the search box', async ({ page }) => {
  // The key comes while the chunk is held: it waits for the list (`focusSearch` in App.svelte) instead of going nowhere.
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/assets\/ListView-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  const problems = await pair(page, '/#view=list');
  await expect(page.locator('main h1')).toHaveText('List');
  await expect(page.locator('main section.list')).toHaveCount(0);
  await page.keyboard.press('/');
  release();
  await expect(page.locator('main section.list')).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search id and title' })).toBeFocused();
  expect(problems).toEqual([]);
});

test('Find a task from Today puts the cursor in the search box of the list, even before its chunk came', async ({ page }) => {
  // The chunk of the list is held until the menu item is chosen: Find waits for it (`findTask` in App.svelte), and the
  // box is there only once the list is drawn.
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/assets\/ListView-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  const problems = await pair(page, '/#view=today');
  await expect(page.locator('main h1')).toHaveText('Today');
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: /Find a task/ }).click();
  await expect(page.locator('main h1')).toHaveText('List');
  release();
  await expect(page.getByRole('searchbox', { name: 'Search id and title' })).toBeFocused();
  expect(problems).toEqual([]);
});

test('a deep link to the board loads it at the start', async ({ page }) => {
  const problems = await pair(page, '/#view=board');
  await expect(page.locator('main h1')).toHaveText('Board');
  await expect(page.getByRole('group', { name: 'Board' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Saved views' })).toBeVisible();
  expect(problems).toEqual([]);
});
