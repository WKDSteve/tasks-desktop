import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { STATE } from './global';

// The marks of a row in the list have a width of their own (TaskRow.svelte, `--col-meta`): the mark "touches n areas"
// (`↔ n`) comes from its own request (`/api/tasks/links`), later than the rows, and must not move the title when it
// arrives (tasks-desktop/liste-die-spalte-der-marken-springt-um-40-px-wenn-die; it narrowed the title by about 40 px).
// The width is at most 18rem and at most 30 % of the row, so that a window of middle width keeps its titles, and it
// gives way in a narrow one, where the list does not scroll sideways.

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

/** The list, with the links held until `letGo` is called. */
async function listWithLinksHeld(page: Page): Promise<() => void> {
  let letGo: () => void = () => undefined;
  const gate = new Promise<void>((open) => (letGo = open));
  await page.route(
    (url) => url.pathname === '/api/tasks/links',
    async (route) => {
      await gate;
      await route.continue().catch(() => undefined);
    },
  );
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  await expect(page.locator('button.row').nth(2)).toBeVisible();
  return letGo;
}

for (const width of [1400, 700]) {
  test.describe(`a window ${width} px wide`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('the cross-area mark that comes later does not move the title of its row', async ({ page }) => {
      const letGo = await listWithLinksHeld(page);
      const rows = page.locator('button.row');
      await expect(page.locator('button.row .meta', { hasText: '↔' })).toHaveCount(0);
      const titles = () => rows.locator('.title').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
      const before = await titles();

      letGo();
      await expect(page.locator('button.row .meta', { hasText: '↔' }).first()).toBeVisible();
      const marked = await rows.evaluateAll((els) => els.findIndex((e) => (e.querySelector('.meta')?.textContent ?? '').includes('↔')));
      expect(marked).toBeGreaterThanOrEqual(0);
      const after = await titles();
      expect(after.length).toBe(before.length);
      // The row that got the mark keeps its title box, and so does every other row.
      expect(after[marked]).toBeCloseTo(before[marked]!, 1);
      expect(after).toEqual(before);
    });

    test('the marks take at most 30 % of a row, and never more than 18rem', async ({ page }) => {
      const letGo = await listWithLinksHeld(page);
      letGo();
      await expect(page.locator('button.row .meta', { hasText: '↔' }).first()).toBeVisible();
      const shares = await page.locator('button.row').evaluateAll((els) =>
        els.map((row) => {
          const columns = getComputedStyle(row).gridTemplateColumns.split(' ').map((w) => Number.parseFloat(w));
          return { row: row.getBoundingClientRect().width, marks: columns[2] ?? 0 };
        }),
      );
      expect(shares.length).toBeGreaterThan(2);
      for (const { row, marks } of shares) {
        expect(marks).toBeLessThanOrEqual(Math.min(row * 0.3, 18 * 16) + 0.5);
      }
    });
  });
}

test.describe('a window as narrow as a phone', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('the list does not scroll sideways', async ({ page }) => {
    const letGo = await listWithLinksHeld(page);
    letGo();
    await expect(page.locator('button.row .meta', { hasText: '↔' }).first()).toBeVisible();
    const sideways = await page.locator('.rows').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBeLessThanOrEqual(1);
  });
});

// A narrow row stacks: the title over its whole width, below it the id, below that the marks. In one line the title
// keeps 6rem, and the name of the area and the marks lay over it
// (tasks-desktop/schmale-liste-marken-ueberdecken-den-titel-einer-task). The width asked is the one of the row, not of
// the window: 40rem (at 700 px the row is just over the 36rem that stood here before, and a long claim lay on the title).
for (const width of [320, 390, 480, 600, 640, 700, 780, 1280]) {
  test.describe(`marks beside a long title, ${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('no mark, id or area lies over the title', async ({ page }, info) => {
      await page.route(
        (url) => url.pathname === '/api/tasks/snapshot',
        async (route) => {
          const res = await route.fetch();
          // "Not changed" has no body.
          if (res.status() !== 200) return route.fulfill({ response: res });
          const body = (await res.json()) as { tasks: Record<string, unknown>[] };
          for (const task of body.tasks) {
            Object.assign(task, {
              title: `A long title that says what is to be done here: ${String(task.title)}`,
              prio: 1,
              effort: 'XL',
              open_questions: 3,
              steps: { ticked: 3, total: 12 },
              due: '2025-01-02',
              remind: '2025-01-01',
              claim: { by: 'a-chat-with-a-long-name', at: '2026-01-01T00:00:00Z', until: '2099-01-01T00:00:00Z', expired: false },
            });
          }
          await route.fulfill({ response: res, json: body });
        },
      );
      const letGo = await listWithLinksHeld(page);
      letGo();
      await expect(page.locator('button.row .meta', { hasText: '↔' })).not.toHaveCount(0);
      await expect(page.locator('button.row .title').first()).toContainText('A long title');
      await expect(page.locator('button.row .meta').first()).toContainText('a-chat-with-a-long-name');
      await info.attach(`list-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      if (width === 390) {
        await page.emulateMedia({ colorScheme: 'dark' });
        await info.attach(`list-${width}-dark`, { body: await page.screenshot(), contentType: 'image/png' });
        await page.emulateMedia({ colorScheme: 'light' });
      }
      // A mark is a mark: it keeps its frame, in a narrow row too.
      const bare = await page.locator('button.row .tag').evaluateAll((els) => els.filter((e) => getComputedStyle(e).borderTopWidth === '0px').length);
      expect(bare).toBe(0);
      const seen = await page.locator('button.row').evaluateAll((rows) => {
        const covered: string[] = [];
        const outside: string[] = [];
        let checked = 0;
        for (const row of rows.slice(0, 10)) {
          const box = row.getBoundingClientRect();
          const title = row.querySelector('.title')!.getBoundingClientRect();
          // Every cell against every other one: a mark over the id hides it just as well.
          const cells = [...row.querySelectorAll('.tag, .id, .area')].map((el) => el.getBoundingClientRect());
          cells.forEach((a, i) =>
            cells.slice(i + 1).forEach((b) => {
              if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) {
                covered.push(`${row.getAttribute('data-mark-id')}: two cells`);
              }
            }),
          );
          for (const el of row.querySelectorAll('.tag, .id, .area')) {
            const r = el.getBoundingClientRect();
            checked += 1;
            const across = Math.min(r.right, title.right) - Math.max(r.left, title.left);
            const down = Math.min(r.bottom, title.bottom) - Math.max(r.top, title.top);
            if (across > 0.5 && down > 0.5) covered.push(`${row.getAttribute('data-mark-id')}: ${el.textContent}`);
            if (r.right > box.right + 0.5 || r.left < box.left - 0.5) outside.push(`${row.getAttribute('data-mark-id')}: ${el.textContent}`);
          }
        }
        const top = (name: string) => rows[0]!.querySelector(name)!.getBoundingClientRect().top;
        return {
          covered,
          outside,
          checked,
          title: rows[0]!.querySelector('.title')!.getBoundingClientRect().width,
          areas: rows[0]!.querySelectorAll('.area').length,
          order: { title: top('.title'), id: top('.id'), meta: top('.meta') },
        };
      });
      expect(seen.checked).toBeGreaterThan(30);
      expect(seen.covered).toEqual([]);
      expect(seen.outside).toEqual([]);
      expect(seen.areas).toBe(1);
      if (width <= 600) {
        expect(seen.title, 'the title has most of a narrow row').toBeGreaterThan(width * 0.5);
        expect(seen.order.title).toBeLessThan(seen.order.id);
        expect(seen.order.id).toBeLessThan(seen.order.meta);
      }
    });
  });
}

test('the head of a narrow list names no columns, and the box for all rows stays', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const letGo = await listWithLinksHeld(page);
  letGo();
  const edges = page.getByRole('separator', { name: /Width of the column/ });
  await expect(edges).toHaveCount(0);
  await expect(page.locator('.head input[type="checkbox"]')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(edges).toHaveCount(2);
});

test('actions shown in every row of a narrow list stand below the row and leave its marks their width', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tasks-desktop.row-actions', JSON.stringify({ shown: ['status', 'prio', 'move', 'finish'], always: true })));
  await page.setViewportSize({ width: 780, height: 800 });
  const letGo = await listWithLinksHeld(page);
  letGo();
  const rows = page.locator('.line');
  await expect(rows.first().locator('.row-actions.always')).toBeVisible();
  const seen = await rows.first().evaluate((line) => {
    const row = line.querySelector('button.row')!;
    return {
      below: line.querySelector('.row-actions')!.getBoundingClientRect().top - row.getBoundingClientRect().bottom,
      marks: Number.parseFloat(getComputedStyle(row).gridTemplateColumns.split(' ')[2] ?? '0'),
      sideways: line.scrollWidth - line.clientWidth,
    };
  });
  expect(seen.below).toBeGreaterThan(-1);
  expect(seen.marks, 'the column of the marks').toBeGreaterThan(8 * 16);
  expect(seen.sideways).toBeLessThanOrEqual(1);
});

// A list with a scroll bar is narrower than its head (a headless browser draws none: the padding stands for it).
test('the head of a list names no columns where its rows, beside a scroll bar, have none', async ({ page }) => {
  await page.setViewportSize({ width: 620, height: 800 });
  const letGo = await listWithLinksHeld(page);
  letGo();
  // (set by script: the page's policy refuses a style element)
  await page.locator('.rows').evaluate((el) => (el as HTMLElement).style.setProperty('padding-right', '17px'));
  for (const width of [610, 620, 625, 630]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const stacked = getComputedStyle(document.querySelector('button.row')!).gridTemplateColumns.split(' ').length === 1;
          const names = getComputedStyle(document.querySelector('.head .cols')!).display !== 'none';
          return stacked && names;
        }),
      )
      .toBe(false);
  }
});

test('the column names of a list stand over their columns where the actions of a row stand below it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tasks-desktop.row-actions', JSON.stringify({ shown: ['status', 'prio', 'move', 'finish'], always: true })));
  await page.setViewportSize({ width: 820, height: 800 });
  const letGo = await listWithLinksHeld(page);
  letGo();
  await expect(page.locator('.line .row-actions.always').first()).toBeVisible();
  // A headless browser draws no scroll bar, so head and row have the same room; the box that marks a row is 3px off.
  const columns = () =>
    page.evaluate(() =>
      ['.head .cols', 'button.row'].map((selector) => {
        const grid = document.querySelector(selector)!;
        const widths = getComputedStyle(grid).gridTemplateColumns.split(' ').map((w) => Math.round(Number.parseFloat(w)));
        return [Math.round(grid.getBoundingClientRect().left), ...widths];
      }),
    );
  const [head, row] = await columns();
  expect(head!.length).toBe(4);
  head!.forEach((value, i) => expect(Math.abs(value - row![i]!), `head ${head} against row ${row}`).toBeLessThanOrEqual(4));
});

// Below 52rem the bar of a row is not drawn: what it does must stay to be seen, without a hover, a key to know or a long
// press (tasks-desktop/zeilenaktionen-unter-52rem-sichtbares-mehr-statt).
test('a narrow row has a button More with the actions of the bar, by mouse, finger and key', async ({ newContext, baseURL }) => {
  const actions = ['Move to another area', 'Finish ...', 'Copy the id', 'P1', 'blocked'];
  for (const hasTouch of [false, true]) {
    const context = await newContext({ viewport: { width: 420, height: 800 }, hasTouch, locale: 'en-US', baseURL: baseURL! });
    const page = await context.newPage();
    const letGo = await listWithLinksHeld(page);
    letGo();
    const row = page.locator('.line').first();
    const more = row.getByRole('button', { name: /^More for / });
    // seen before anything is pointed at, and large enough for a finger
    await expect(more).toBeVisible();
    const box = (await more.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
    // beside the marks, not over them nor over the title
    const clear = await row.evaluate((line) => {
      const button = line.querySelector('[data-row-more]')!.getBoundingClientRect();
      return [line.querySelector('.title')!, ...line.querySelectorAll('.meta .tag')].every((el) => {
        const r = el.getBoundingClientRect();
        return r.right <= button.left + 1 || r.left >= button.right || r.bottom <= button.top + 1 || r.top >= button.bottom;
      });
    });
    expect(clear, 'the button lies over nothing').toBe(true);
    expect(await row.evaluate((line) => line.scrollWidth - line.clientWidth)).toBeLessThanOrEqual(1);

    const menu = page.getByRole('menu', { name: 'Context menu' });
    const listed = async () => {
      await expect(menu).toBeVisible();
      for (const name of actions) await expect(menu.getByText(name, { exact: true })).toBeVisible();
    };
    if (hasTouch) await more.tap();
    else await more.click();
    await listed();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(more).toBeFocused();
    await page.keyboard.press('Enter');
    await listed();
    // an action of it works from there: the choice of the area opens
    await menu.getByText('Move to another area', { exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await context.close();
  }
});

test('a wide row has its bar and no button More; the names of the columns stand over them where it is', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const letGo = await listWithLinksHeld(page);
  letGo();
  await expect(page.locator('.line').first()).toBeVisible();
  await expect(page.locator('[data-row-more]:visible')).toHaveCount(0);
  await page.setViewportSize({ width: 820, height: 800 });
  await expect(page.locator('.line [data-row-more]').first()).toBeVisible();
  const right = (selector: string) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().right);
  expect(Math.abs((await right('.head .cols')) - (await right('button.row')))).toBeLessThanOrEqual(4);
});
