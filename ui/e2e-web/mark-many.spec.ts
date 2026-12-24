// Many tasks of the list marked in a few moves (Shift with a click on the box, a drag over the boxes, the box of a group, the
// keys), more than one request holds, and copied together. The page is the built file with a folder of 200 tasks.

import { expect, test } from './load-guard';
import type { Page } from '@playwright/test';
import { openVault, vaultFiles, violations, watchPage } from './page';

test.use({ locale: 'en-US', viewport: { width: 1280, height: 1100 } });

const N = 200;
const slug = (i: number): string => `many-${String(i).padStart(3, '0')}`;

/** 200 tasks in two areas, 100 each, and the classes that let them out. */
function files(): Record<string, string> {
  const out = vaultFiles();
  for (let i = 0; i < N; i += 1) {
    const area = i < N / 2 ? 'lib.nvim' : 'cascade.nvim';
    out[`${area}/ROADMAP/tasks/${slug(i)}.md`] = `---\ntitle: "Many ${String(i).padStart(3, '0')}"\nstatus: open\nprio: 2\ncreated: 2026-01-01\n---\n\nText.\n`;
  }
  out['areas.json'] = JSON.stringify({ schema: 1, areas: { 'lib.nvim': { class: 'public' }, 'cascade.nvim': { class: 'public' } } });
  return out;
}

async function open(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const kept: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = kept;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => void kept.push(text) } });
  });
  await openVault(page, files(), 'Overview');
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'List', exact: true }).click();
  await page.getByPlaceholder('Search id and title').fill('many-');
  await expect(page.locator('button.row')).toHaveCount(N);
}
const box = (page: Page, i: number) => page.locator(`[data-box-id$="/${slug(i)}"]`);
const count = (page: Page) => page.locator('.bulk > strong');
/** The numbers of the marked rows, in the order of the list. */
const marked = (page: Page): Promise<string[]> =>
  page.locator('.line.marked button.row').evaluateAll((rows) => rows.map((r) => (r.getAttribute('data-mark-id') ?? '').slice(-3)));

test('100 of 200 tasks are marked with two clicks on the boxes and copied as Markdown; a third on an end takes them back', async ({ page }) => {
  const watch = await watchPage(page);
  await open(page);
  const boxes = page.locator('[data-box-id]');
  await boxes.nth(20).click();
  await expect(count(page)).toHaveText('1 marked');
  // The way is told beside the count.
  await expect(page.locator('.bulk .how')).toContainText('Shift+click');
  await boxes.nth(119).click({ modifiers: ['Shift'] });
  await expect(count(page)).toHaveText('100 marked');
  await expect(boxes.nth(119)).toBeChecked();
  await expect(boxes.nth(120)).not.toBeChecked();
  expect(await page.evaluate(() => getSelection()?.toString() ?? '')).toBe('');
  const ids = await page.locator('.line.marked button.row').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-mark-id') ?? ''));
  await page.locator('.filters details.export summary').click();
  await page.getByRole('group', { name: 'Ways to export' }).getByRole('button', { name: 'Copy as Markdown', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied.length)).toBe(1);
  const text = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied[0] ?? '');
  expect(ids).toHaveLength(100);
  for (const id of ids) expect(text).toContain(id);
  expect(text.match(/many-\d{3}/g)?.length).toBe(100);
  await boxes.nth(119).click({ modifiers: ['Shift'] });
  await expect(page.locator('.bulk')).toHaveCount(0);
  await expect(boxes.nth(119)).not.toBeChecked();
  expect(await violations(page)).toEqual([]);
  expect(watch.requests).toEqual([]);
});

test('a drag over the boxes marks what it passes, shrinks again, scrolls at the edge, and starting on a marked one clears', async ({ page }) => {
  await open(page);
  const boxes = page.locator('[data-box-id]');
  const at = async (i: number) => {
    const b = (await boxes.nth(i).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const from = await at(2);
  const to = await at(7);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Straying sideways into the titles counts as the row.
  await page.mouse.move(to.x + 200, to.y, { steps: 6 });
  await expect(page.locator('.line.marked')).toHaveCount(6);
  // The bar of the marks would push the rows away under the pointer: it waits for the end of the drag.
  await expect(page.locator('.bulk')).toHaveCount(0);
  const back = await at(4);
  await page.mouse.move(back.x, back.y, { steps: 4 });
  await expect(page.locator('.line.marked')).toHaveCount(3);
  await page.mouse.up();
  await expect(count(page)).toHaveText('3 marked');
  for (const i of [2, 3, 4]) await expect(boxes.nth(i)).toBeChecked();
  expect(await page.evaluate(() => getSelection()?.toString() ?? '')).toBe('');

  // Back to the box it began on: that one alone, and the click of the release does not flip it.
  const one = await at(9);
  const two = await at(10);
  await page.mouse.move(one.x, one.y);
  await page.mouse.down();
  await page.mouse.move(two.x, two.y, { steps: 3 });
  await page.mouse.move(one.x, one.y, { steps: 3 });
  await page.mouse.up();
  await expect(boxes.nth(9)).toBeChecked();
  await expect(boxes.nth(10)).not.toBeChecked();

  // From a marked box the drag takes marks off.
  const a = await at(2);
  const b = await at(3);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.up();
  await expect(count(page)).toHaveText('2 marked');

  // Held at the lower edge the list goes on.
  await page.keyboard.press('Escape');
  const rows = (await page.locator('.list .rows').boundingBox())!;
  const bottom = Math.min(rows.y + rows.height, 1100) - 6;
  const start = await at(2);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, bottom, { steps: 8 });
  await expect.poll(() => marked(page).then((ids) => ids.length), { timeout: 15_000 }).toBeGreaterThan(60);
  await page.mouse.up();
});

test('a finger that starts on a box marks along the rows and does not scroll the list', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-US', hasTouch: true, viewport: { width: 900, height: 1100 } });
  const page = await context.newPage();
  await open(page);
  const boxes = page.locator('[data-box-id]');
  const a = (await boxes.nth(1).boundingBox())!;
  const b = (await boxes.nth(6).boundingBox())!;
  const cdp = await context.newCDPSession(page);
  const x = a.x + a.width / 2;
  const send = (type: string, y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: y === undefined ? [] : [{ x, y }] });
  const y0 = a.y + a.height / 2;
  const y1 = b.y + b.height / 2;
  await send('touchStart', y0);
  for (let i = 1; i <= 10; i += 1) await send('touchMove', y0 + ((y1 - y0) * i) / 10);
  await expect(page.locator('.line.marked')).toHaveCount(6);
  expect((await boxes.nth(1).boundingBox())!.y).toBe(a.y);
  await send('touchEnd');
  await expect(count(page)).toHaveText('6 marked');
  await context.close();
});

test('the boxes of the areas and of all shown mark and clear, and say when some are marked', async ({ page }) => {
  await open(page);
  const all = page.getByRole('checkbox', { name: 'Mark all: all tasks shown' });
  const lib = page.getByRole('checkbox', { name: 'Mark all: lib.nvim' });
  const partly = (el: typeof all) => el.evaluate((node: HTMLInputElement) => node.indeterminate);
  await lib.click();
  await expect(count(page)).toHaveText('100 marked');
  await expect(lib).toBeChecked();
  expect(await partly(all)).toBe(true);
  await box(page, 5).click();
  await expect(count(page)).toHaveText('99 marked');
  expect(await partly(lib)).toBe(true);
  await expect(lib).not.toBeChecked();
  // In between, the box marks the rest.
  await lib.click();
  await expect(count(page)).toHaveText('100 marked');
  await all.click();
  await expect(count(page)).toHaveText(`${N} marked`);
  await all.click();
  await expect(page.locator('.bulk')).toHaveCount(0);
  expect(await partly(all)).toBe(false);
  await expect(all).not.toBeChecked();
  // The columns of the board have the same box.
  await page.locator('main').focus();
  await page.keyboard.press('g');
  await page.keyboard.press('b');
  const column = page.getByRole('checkbox', { name: 'Mark all: open' });
  await column.click();
  await expect(column).toBeChecked();
  const cards = await page.locator('[data-column="open"] .card').count();
  expect(cards).toBeGreaterThan(0);
  await expect(page.locator('.card.marked')).toHaveCount(cards);
  await expect(page.locator('[data-marks-note]').getByRole('status')).toHaveText(`${cards} marked`);
});

test('the keys mark: Space, Shift with the arrows and Ctrl+A in the list; more than one request holds is written in packets', async ({ page }) => {
  await open(page);
  const rows = page.locator('button.row');
  await rows.nth(3).focus();
  await page.keyboard.press('Space');
  await expect(count(page)).toHaveText('1 marked');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('Shift+ArrowDown');
  await expect(rows.nth(7)).toBeFocused();
  await expect(count(page)).toHaveText('5 marked');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(count(page)).toHaveText('4 marked');
  await page.keyboard.press('ControlOrMeta+a');
  await expect(count(page)).toHaveText(`${N} marked`);
  // 200 are more than one request holds.
  await page.locator('.bulk select').nth(1).selectOption('1');
  await page.getByRole('button', { name: 'Apply to the marked' }).click();
  await expect(page.getByText(`Saved: ${N}.`)).toBeVisible({ timeout: 60_000 });
});

for (const touch of [false, true]) {
  test(`the head of an area with its box is no taller than what the list keeps free for it (${touch ? 'finger' : 'mouse'})`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 900, height: 900 }, hasTouch: touch, isMobile: touch, ...(baseURL ? { baseURL } : {}) });
    const page = await context.newPage();
    await openVault(page, files(), 'Overview');
    const go = async (key: string): Promise<void> => {
      await page.locator('main').focus();
      await page.keyboard.press('g');
      await page.keyboard.press(key);
    };
    // A row that Tab reaches is scrolled to below the head that stays at the top, by this much.
    const over = (head: string): Promise<number> =>
      page.locator(head).first().evaluate((el) => (el as HTMLElement).offsetHeight - parseFloat(getComputedStyle(el.closest('.rows')!).scrollPaddingTop));
    await go('i');
    await expect(page.locator('h3.area').first().getByRole('checkbox')).toBeVisible();
    expect(await over('h3.area')).toBeLessThanOrEqual(1);
    await go('l');
    await page.getByRole('checkbox', { name: 'By area' }).check();
    await expect(page.locator('.area-head').first().getByRole('checkbox')).toBeVisible();
    expect(await over('.area-head')).toBeLessThanOrEqual(1);
    await context.close();
  });
}
