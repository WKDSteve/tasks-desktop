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

/** What the test of the list keeps in the page: the frames, the time stamps of the keys `l`, the timings of the keys. */
interface ListProbe {
  listFrames: { heading: string; list: boolean }[];
  sampling: boolean;
  keys: number[];
  timings: { start: number; duration: number }[];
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
  await expect(page.locator('main h1')).toHaveText('Saved views');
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
  // Everything the page loads while idle after its start (`preload` in App.svelte, the explanations), fetched and
  // evaluated with what it imports: a chunk asked for after the key is then one the switch asked for, never one of the
  // idle loading that came late.
  const idleChunks = ['ListView', 'ViewsView', 'BoardView', 'InboxView', 'AttachBar', 'markdown'];
  await expect
    .poll(async () => {
      const names = await fetched(page);
      return idleChunks.filter((name) => !names.includes(name));
    }, { message: 'the chunks the page loads while idle' })
    .toEqual([]);
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByType('resource').some((entry) => /\/assets\/i18n-hints-en-[^/]+\.js$/.test(entry.name))), {
      message: 'the explanations, loaded after the first paint',
    })
    .toBe(true);
  await page.evaluate(async () => {
    const urls = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => /\/assets\/[^/]+\.js$/.test(name));
    await Promise.all(urls.map((url) => import(url)));
  });
  await page.locator('main').click({ position: { x: 5, y: 5 } });

  // Every frame: the heading and whether the list is under it. And how long each key `l` took to the next paint, as the
  // browser measures it (Event Timing, the measure of INP: from the key to the frame drawn after its work). The time
  // stamp of `requestAnimationFrame` is not that: it is the start of a frame, which the browser often sets before the
  // work of the key is done (2 ms read there for a switch that painted after 248 ms), and it comes before the layout of
  // its frame. An entry is reported from 16 ms; a key without one was quicker than that.
  await page.evaluate(() => {
    const w = window as unknown as ListProbe;
    w.listFrames = [];
    w.sampling = true;
    w.keys = [];
    w.timings = [];
    window.addEventListener('keydown', (event) => {
      if (event.key === 'l') w.keys.push(event.timeStamp);
    }, { capture: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (entry.name === 'keydown') w.timings.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
    const sample = () => {
      if (!w.sampling) return;
      w.listFrames.push({ heading: document.querySelector('main h1')?.textContent?.trim() ?? '', list: document.querySelector('main section.list') !== null });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  // The chunk is not fetched on the switch: a round trip to the hub and its parse would come on top of every frame.
  const asked: string[] = [];
  page.on('request', (request) => {
    if (/\/assets\/[^/]+\.js$/.test(request.url())) asked.push(request.url());
  });
  const switchToList = async (): Promise<void> => {
    await chord(page, 'l');
    await expect(page.locator('main h1')).toHaveText('List');
    await expect(page.locator('main section.list')).toBeVisible();
  };
  await switchToList();
  expect(asked, 'chunks fetched after the key').toEqual([]);

  // The first switch in a fresh page pays once for what the browser does the first time: the code of the list runs for
  // the first time, and the text of its rows is shaped. It is reported, not held to the limit (measured on the private
  // machine: 248 ms, 176 ms with the fallback fonts resolved before; the second switch 64-72 ms).
  // The second switch is the work of the page itself, and that is held to the limit.
  await chord(page, 'h');
  await expect(page.locator('main h1')).toHaveText('Today');
  await switchToList();
  // The entry of a key comes after its paint: waited for in the page, not in a fixed time.
  const { frames, first, second } = await page.evaluate(async () => {
    const w = window as unknown as ListProbe;
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 50)));
    w.sampling = false;
    const of = (at: number | undefined): number | null => w.timings.find((t) => at !== undefined && Math.abs(t.start - at) < 1)?.duration ?? null;
    return { frames: w.listFrames, first: of(w.keys[0]), second: of(w.keys[1]) };
  });
  expect(frames.filter((f) => f.heading === 'List' && !f.list).map((f) => JSON.stringify(f)), 'frames with the heading of the list but without it').toEqual([]);
  // The first switch always takes more than 16 ms: its entry is the proof that the browser reports the keys at all.
  expect(first, 'the browser measured the first switch').not.toBeNull();
  test.info().annotations.push({ type: 'list switch, first (ms)', description: String(first) });
  test.info().annotations.push({ type: 'list switch, again (ms)', description: second === null ? 'under 16' : String(second) });
  // The runner builds alongside and is slower in every step (playwright.config.ts), so it gets more room.
  expect(second ?? 0, 'from the key to the paint of the list, the second time').toBeLessThan(process.env.CI ? 300 : 100);
  expect(asked, 'chunks fetched after the key').toEqual([]);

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

test('Find a task from Today waits for the words of the views too: the list is drawn only with them, then takes the cursor', async ({ page }) => {
  // `Lazy` draws the list once its chunk and the words of the views are both there (i18n.ts `loadViewWords`). The words
  // are held here while the chunk comes: Find waits for the search box itself, not only for the chunk.
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/assets\/i18n-views-en-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  const problems = await pair(page, '/#view=today');
  await expect(page.locator('main h1')).toHaveText('Today');
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: /Find a task/ }).click();
  await expect(page.locator('main h1')).toHaveText('List');
  // the chunk of the list may well be there by now; without the words nothing of the list is drawn
  await expect.poll(() => fetched(page)).toContain('ListView');
  await expect(page.locator('main section.list')).toHaveCount(0);
  release();
  await expect(page.locator('main section.list')).toBeVisible();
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

test('the columns of the list stand still while the head measures their widths after the first frame', async ({ page }) => {
  // The head reads the default widths (the values of its edges for a screen reader) only after the list is painted
  // (`ListColumnsHead.svelte`): the columns take their width from the style, so the frame before and the frames after
  // the measuring show them alike.
  const problems = await pair(page, '/#view=today');
  await expect(page.locator('main h1')).toHaveText('Today');
  await page.evaluate(() => {
    const w = window as unknown as { columnFrames: string[]; sampling: boolean };
    w.columnFrames = [];
    w.sampling = true;
    const sample = () => {
      if (!w.sampling) return;
      const head = document.querySelector('main section.list .head');
      const row = document.querySelector('main section.list button.row');
      const width = (el: Element | null | undefined) => (el ? Math.round(el.getBoundingClientRect().width) : null);
      const edge = document.querySelector('main [role="separator"][aria-label*="Marks"]');
      if (row) {
        w.columnFrames.push(
          JSON.stringify({
            id: width(row.querySelector('.id')),
            title: width(row.querySelector('.title')),
            meta: width(row.querySelector('.meta')),
            headMeta: width(head?.querySelector('.meta')),
            measured: (edge?.getAttribute('aria-valuenow') ?? '0') !== '0',
          }),
        );
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await chord(page, 'l');
  await expect(page.locator('main section.list button.row').first()).toBeVisible();
  await expect(page.getByRole('separator', { name: 'Width of the column Marks' })).not.toHaveAttribute('aria-valuenow', '0');
  const frames = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const w = window as unknown as { columnFrames: string[]; sampling: boolean };
    w.sampling = false;
    return w.columnFrames.map((f) => JSON.parse(f) as { id: number; title: number; meta: number; headMeta: number; measured: boolean });
  });
  const before = frames.filter((f) => !f.measured);
  const after = frames.filter((f) => f.measured);
  expect(before.length, 'frames with the list before the measuring').toBeGreaterThan(0);
  expect(after.length, 'frames with the list after the measuring').toBeGreaterThan(0);
  const widths = ({ id, title, meta, headMeta }: { id: number; title: number; meta: number; headMeta: number }) => ({ id, title, meta, headMeta });
  const first = widths(before[0]!);
  for (const f of frames) expect(widths(f), 'the columns of every frame as in the first').toEqual(first);
  expect(problems).toEqual([]);
});

// The card of a task and its float are chunks of their own too: fetched while idle, so the first task opens at once,
// and with the hub gone the page says so instead of staying without a word.
test('the card of a task is fetched while idle after the start', async ({ page }) => {
  await pair(page, '/#view=today');
  await expect.poll(async () => (await fetched(page)).filter((name) => /^(Detail|TaskDialog)$/.test(name)).length).toBe(2);
});

test('a task opened when its card cannot be loaded says so, and can be asked again', async ({ page }) => {
  await page.route(/\/assets\/TaskDialog-[^/]+\.js$/, (route) => route.abort());
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  const row = page.locator('button.row').first();
  await row.click();
  const notice = page.getByRole('alert').filter({ hasText: 'This part of the page could not be loaded' });
  await expect(notice).toBeVisible();
  await expect(notice.getByRole('button', { name: 'Load again' })).toBeVisible();
  await row.click();
  await expect(notice).toBeVisible();
});
