import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The images below `assets/` of a task and of a learning path against the real hub and the real engine (concept
// "Lernplan" 11.3, E12): drawn from the page's own `blob:` addresses (a raster image as `<img>`, an SVG as a
// background), a missing one as a line, larger on a click. A malicious SVG (a script, an onload, a foreignObject with a
// frame, an image of another host) is an asset: nothing of it runs, not even opened on its own in a tab, and the page
// asks no host but its own.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

const EVIL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="20" onload="top.__pwned = 'onload'">
<script>top.__pwned = 'script'</script>
<rect width="40" height="20" fill="red"/>
<foreignObject width="40" height="20"><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://tracker.example/frame"></iframe></foreignObject>
<image href="https://tracker.example/pixel.png" width="1" height="1"/>
<a xlink:href="javascript:top.__pwned='link'"><text y="10">x</text></a>
</svg>`;
// The smallest PNG: one transparent pixel.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function pair(page: Page, path: string): Promise<{ problems: string[]; foreign: string[] }> {
  const problems: string[] = [];
  const foreign: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol !== 'blob:' && url.protocol !== 'data:' && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') foreign.push(r.url());
  });
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return { problems, foreign };
}

const pwned = (page: Page) => page.evaluate(() => (window as unknown as { __pwned?: string }).__pwned ?? null);

/**
 * Every address the page offers to be opened on its own ("Open image in new tab", a middle click, a drag into the
 * address bar: the `src` of an `<img>`, the `href` of a link), opened in a tab of its own. A `blob:` document there is
 * in the origin of the hub and does not inherit the CSP of the page: an SVG among them would run its scripts. An SVG
 * is therefore only ever a background (`Picture.svelte`), and what is offered runs nothing and asks no other host.
 */
async function offeredAddressesRunNothing(page: Page, where: string): Promise<void> {
  const offered = await page.evaluate(() =>
    [...new Set([...document.querySelectorAll('img[src], a[href]')].map((e) => e.getAttribute('src') ?? e.getAttribute('href') ?? ''))].filter((u) =>
      u.startsWith('blob:'),
    ),
  );
  expect(offered.length, `${where}: the page offers its raster pictures`).toBeGreaterThan(0);
  for (const url of offered) {
    const tab = await page.context().newPage();
    const foreign: string[] = [];
    tab.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (r.url().startsWith('http') && host !== '127.0.0.1' && host !== 'localhost') foreign.push(r.url());
    });
    try {
      await tab.goto(url);
      expect(await tab.evaluate(() => document.contentType), `${where}: ${url} is no SVG`).not.toBe('image/svg+xml');
      expect(await pwned(tab), `${where}: ${url} opened on its own runs nothing`).toBeNull();
      expect(foreign, `${where}: ${url} opened on its own asks no other host`).toEqual([]);
    } finally {
      await tab.close();
    }
  }
}

test('the images of a task: drawn from its folder, a missing one said, larger on a click, a malicious SVG runs nothing', async ({ page }) => {
  const slug = 'images-e2e-t01';
  const folder = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', slug);
  mkdirSync(join(folder, 'assets', 'images'), { recursive: true });
  writeFileSync(join(folder, 'assets', 'images', 'evil.svg'), EVIL_SVG);
  writeFileSync(join(folder, 'assets', 'images', 'dot.png'), PNG);
  // The same SVG under the name of a raster picture: the page types the bytes by the name and draws a raster picture
  // only when its first bytes are of that kind, so this one is missing, never an image/svg+xml in an `<img>`.
  writeFileSync(join(folder, 'assets', 'images', 'disguised.png'), EVIL_SVG);
  writeFileSync(
    join(folder, `${slug}.md`),
    `---
title: Images e2e t01
status: open
icon: assets/images/dot.png
cover: assets/images/dot.png
created: 2026-11-20
updated: 2026-11-20
---

A task with pictures.

The drawing: ![Evil drawing](assets/images/evil.svg)

A dot: ![A dot](assets/images/dot.png)

Disguised: ![Disguised drawing](assets/images/disguised.png)

Gone: ![Gone picture](assets/images/gone.png)

Foreign: ![Tracker](https://tracker.example/pixel.png)
`,
  );
  try {
    // The hub reads a new file when its watcher tells it: the page opens the task once the snapshot the page draws
    // from holds it (the route of one task reads the file at once, the list only after the watcher).
    await expect
      .poll(
        async () => {
          const r = await page.request.get('/api/tasks/snapshot', { headers: { Authorization: `Bearer ${state().token}` } });
          return r.ok() && (await r.text()).includes(`"lib.nvim/${slug}"`);
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    const { problems, foreign } = await pair(page, `/#task=lib.nvim%2F${slug}`);
    const detail = page.locator('[data-task-detail]');
    const prose = detail.locator('.prose');
    const evil = prose.getByRole('img', { name: 'Evil drawing' });
    await expect(evil).toBeVisible();
    // The SVG is a background, never an `<img>`: nothing offers its address to be opened on its own, and it cannot
    // be dragged. Its size is its own (40 by 20), as an `<img>` would take it.
    await expect(evil).not.toHaveAttribute('src');
    expect(await evil.evaluate((e) => e.tagName)).not.toBe('IMG');
    await expect(evil).toHaveCSS('background-image', /^url\("blob:/);
    await expect.poll(() => evil.evaluate((e) => [Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)])).toEqual([40, 20]);
    expect(await evil.evaluate((e) => (e as HTMLElement).draggable)).toBe(false);
    await expect(prose.getByRole('img', { name: 'A dot' })).toHaveAttribute('src', /^blob:/);
    // Bytes that do not begin as their name says are no picture: said missing, never drawn.
    await expect(prose).toContainText('Image missing: Disguised drawing');
    await expect(prose.getByRole('img', { name: 'Disguised drawing' })).toHaveCount(0);
    await expect(prose).toContainText('Image missing: Gone picture');
    await expect(prose).toContainText('Tracker');
    await expect(prose.locator('img[src*="tracker"]')).toHaveCount(0);
    await expect(page.locator('[data-task-detail] svg foreignObject, [data-task-detail] iframe')).toHaveCount(0);
    // The icon and the cover in the head.
    await expect(detail.locator('.title-line [data-icon="own"] img')).toHaveAttribute('src', /^blob:/);
    await expect(detail.locator('.task-title')).toHaveText('Images e2e t01');
    await expect(detail.locator('.cover img')).toHaveAttribute('src', /^blob:/);
    await expectAccessible(page, 'a task with images');
    await offeredAddressesRunNothing(page, 'the task');

    // Larger on a click, closed with Escape.
    await prose.getByRole('button', { name: 'Evil drawing' }).click();
    const viewer = page.getByRole('dialog', { name: 'Image: Evil drawing' });
    await expect(viewer).toBeVisible();
    const larger = viewer.locator('[data-viewer-image]');
    await expect(larger).toHaveCSS('background-image', /^url\("blob:/);
    await expect(larger).not.toHaveAttribute('src');
    // An SVG is never offered as a document of its own.
    await expect(viewer.locator('[data-viewer-window]')).toHaveCount(0);
    await expect.poll(() => larger.evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBe(40);
    await expectAccessible(page, 'an image shown larger');
    await offeredAddressesRunNothing(page, 'the image shown larger');
    await page.keyboard.press('Escape');
    await expect(viewer).toBeHidden();

    // The drawing opened on its own (the hub's answer, as a new tab would show it) runs nothing either: it is sealed.
    const direct = await page.request.get(`/api/tasks/asset?kind=task&id=lib.nvim/${slug}&file=assets/images/evil.svg`, {
      headers: { Authorization: `Bearer ${state().token}` },
    });
    expect(direct.headers()['content-security-policy']).toMatch(/sandbox/);
    expect(direct.headers()['x-content-type-options']).toBe('nosniff');

    expect(await pwned(page)).toBeNull();
    expect(foreign, 'no request to another host').toEqual([]);
    expect(await violations(page)).toEqual([]);
    expect(problems.filter((p) => !p.includes('404'))).toEqual([]);
  } finally {
    removeFile(folder);
  }
});

test('the images of a learning path: a point, the cover and the badges of its levels', async ({ page }) => {
  const slug = 'images-e2e-p01';
  const folder = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths', slug);
  mkdirSync(join(folder, 'assets', 'badges'), { recursive: true });
  writeFileSync(join(folder, 'assets', 'evil.svg'), EVIL_SVG);
  writeFileSync(join(folder, 'assets', 'badges', 'star.png'), PNG);
  writeFileSync(join(folder, 'assets', 'cover.png'), PNG);
  writeFileSync(
    join(folder, `${slug}.md`),
    `---
title: Images path e2e
status: doing
cover: assets/cover.png
---

A path with pictures.

## Lernpunkte

- [ ] Draw e2e {#draw}
  - [x] ![Syntax drawing](assets/evil.svg) {xp=10} {#svg}
  - [ ] ![Missing drawing](assets/none.svg) {xp=10} {#none}

## Level

- [ ] 10 XP · Badge assets/badges/star.png · Belohnung: ice cream
- [ ] 20 XP · Badge assets/badges/star.png · Belohnung: cake
`,
  );
  try {
    const { problems, foreign } = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    const tree = page.getByRole('list', { name: 'Learning points of Images path e2e' });
    await expect(tree).toBeVisible();
    const drawing = tree.locator('li[data-point="svg"]').getByRole('img', { name: 'Syntax drawing' });
    await expect(drawing).toHaveCSS('background-image', /^url\("blob:/);
    await expect(drawing).not.toHaveAttribute('src');
    await expect(tree.locator('li[data-point="none"]')).toContainText('Image missing: Missing drawing');
    await expect(page.locator('.path .cover img')).toHaveAttribute('src', /^blob:/);
    const badges = page.getByRole('list', { name: 'Badges' });
    await expect(badges.locator('li')).toHaveCount(2);
    await expect(badges.locator('li.reached img')).toHaveAttribute('src', /^blob:/);
    await expectAccessible(page, 'a learning path with images');
    await offeredAddressesRunNothing(page, 'the path');
    expect(await pwned(page)).toBeNull();
    expect(foreign, 'no request to another host').toEqual([]);
    expect(await violations(page)).toEqual([]);
    expect(problems.filter((p) => !p.includes('404'))).toEqual([]);
  } finally {
    removeFile(folder);
  }
});

test('the images among the documents of a meeting: a small picture, larger on a click, a missing one said, a PDF and a link as they were', async ({
  page,
}) => {
  const slug = 'docimg-e2e-m01';
  const folder = join(state().vault, 'lib.nvim', 'MEETINGS', slug);
  mkdirSync(join(folder, 'assets'), { recursive: true });
  writeFileSync(join(folder, 'assets', 'dot.png'), PNG);
  writeFileSync(join(folder, 'assets', 'slides.pdf'), '%PDF-1.4\n');
  writeFileSync(
    join(folder, `${slug}.md`),
    `---
title: Docimg e2e m01
status: planned
date: 2030-11-11
time: "10:00"
duration: 1h
tasks: [lib.nvim/alpha]
---

A meeting of one browser test.

## Unterlagen

- [Whiteboard docimg](assets/dot.png)
- [Lost sketch docimg](assets/gone.jpg)
- [Slides docimg](assets/slides.pdf)
- [Tracker docimg](https://tracker.example/docimg)
`,
  );
  try {
    const { problems, foreign } = await pair(page, '/#task=lib.nvim%2Falpha');
    const detail = page.locator('[data-task-detail]');
    // The hub reads the new meeting once its watcher tells it.
    await expect(detail.getByRole('button', { name: 'Docimg e2e m01' })).toBeVisible({ timeout: 20_000 });
    await detail.getByRole('button', { name: 'Docimg e2e m01' }).click();
    const meetingPage = page.getByRole('dialog', { name: /Docimg e2e m01/ });
    await expect(meetingPage).toBeVisible();
    await expect(meetingPage.getByRole('tab', { name: 'Preparation' })).toHaveAttribute('aria-selected', 'true');
    const docs = meetingPage.locator('section[aria-labelledby="meeting-documents"] li');
    await expect(docs).toHaveCount(4);

    const thumb = docs.nth(0).getByRole('img', { name: 'Whiteboard docimg' });
    await expect(thumb).toHaveAttribute('src', /^blob:/);
    // A small picture of a fixed size, whatever the size of the file.
    expect(await thumb.boundingBox()).toMatchObject({ width: 96, height: 96 });
    await expect(docs.nth(1)).toContainText('Image missing: Lost sketch docimg');
    await expect(docs.nth(1).locator('img')).toHaveCount(0);
    await expect(docs.nth(2)).toHaveText(/Slides docimg\s*\(assets\/slides\.pdf\)/);
    await expect(docs.nth(2).locator('img, button')).toHaveCount(0);
    await expect(docs.nth(3).getByRole('link', { name: 'Tracker docimg' })).toHaveAttribute('href', 'https://tracker.example/docimg');
    await expectAccessible(page, 'the documents of a meeting with an image');

    // Larger on a click, closed with Escape; the meeting stays open.
    await docs.nth(0).getByRole('button', { name: 'Whiteboard docimg' }).click();
    const viewer = page.getByRole('dialog', { name: 'Image: Whiteboard docimg' });
    await expect(viewer).toBeVisible();
    await expect(viewer.locator('[data-viewer-image]')).toHaveAttribute('src', /^blob:/);
    await expectAccessible(page, 'an image of the documents shown larger');
    // In a window of its own: the picture alone, without a way back to the page.
    const [own] = await Promise.all([page.waitForEvent('popup'), viewer.locator('[data-viewer-window]').click()]);
    await expect.poll(() => own.evaluate(() => [document.contentType, window.opener, (document.images[0]?.naturalWidth ?? 0) > 0])).toEqual(['image/png', null, true]);
    await own.close();
    await page.keyboard.press('Escape');
    await expect(viewer).toBeHidden();
    await expect(meetingPage).toBeVisible();

    expect(foreign, 'no request to another host').toEqual([]);
    expect(await violations(page)).toEqual([]);
    expect(problems.filter((p) => !p.includes('404'))).toEqual([]);
  } finally {
    removeFile(folder);
  }
});
