import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { chooseFromMenu } from './menu';

// The findings of the walk through the page (2026-10-17): layout, keyboard and wording, each with the test that was
// red before its fix. The page is the one of `app.spec.ts`, paired the same way; every test runs axe on the state
// it makes and ends with the policy violations of the page (none).

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page): Promise<void> {
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/');
  await expect(page.getByRole('menubar')).toBeVisible();
}

test.afterEach(async ({ page }) => {
  expect(await violations(page)).toEqual([]);
});

/** Close the float of a task when one is open: it is modal, the page behind it is not reached while it is. */
async function closeFloat(page: Page): Promise<void> {
  const float = page.locator('dialog.peek[open]');
  if ((await float.count()) === 0) return;
  await expect(async () => {
    if ((await float.count()) > 0) await float.locator('button[data-close]').click({ timeout: 1000 });
    await expect(float).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

async function showList(page: Page): Promise<void> {
  await closeFloat(page);
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'List', exact: true }).click();
  await expect(page.locator('button.row').first()).toBeVisible();
}

test('the fields of the detail are one line tall (the text editor had taken their class)', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.locator('button.row').first().click();
  const title = page.locator('aside.detail .edit input').first();
  await expect(title).toBeVisible();
  const box = await title.boundingBox();
  expect(box, 'the title field has a box').not.toBeNull();
  // One line of text with its padding; the column rule made it 14rem (about 224px) tall.
  expect(box?.height ?? 0).toBeLessThan(60);
  const label = page.locator('aside.detail .edit label').first();
  const labelBox = await label.boundingBox();
  expect(labelBox?.height ?? 0).toBeLessThan(90);
  await expectAccessible(page, 'the list with the detail open');
});

test('in a narrow window the title of a row keeps a width and its tags wrap', async ({ page }) => {
  // One column, 448px for a row: the id column and four tags left nothing for the title before.
  await page.setViewportSize({ width: 480, height: 800 });
  await pair(page);
  await showList(page);
  // The row with the most tags is the one the tags would squeeze.
  const measured = await page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('button.row')];
    let best: { tags: number; title: number; id: string } = { tags: -1, title: 0, id: '' };
    for (const row of rows) {
      const tags = row.querySelectorAll('.meta .tag').length;
      const title = row.querySelector<HTMLElement>('.title')?.getBoundingClientRect().width ?? 0;
      const id = row.querySelector('.id')?.textContent ?? '';
      if (tags > best.tags) best = { tags, title, id };
    }
    return best;
  });
  expect(measured.tags, 'a row with tags').toBeGreaterThanOrEqual(3);
  // 6rem at the page's 14px: the tags took it down to zero before.
  expect(measured.title, measured.id).toBeGreaterThanOrEqual(80);
  // The name of the area before the title (the list mixes two areas here) gives way to it: it is there, and cut.
  await expect(page.locator('.rows[data-areas="bands"] .line.banded .area').first()).toBeAttached();
  await expectAccessible(page, 'the list in a narrow window');
});

test('the last menu opens inside the window, and a choice closes when the focus leaves it', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 800 });
  await pair(page);
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  const popup = page.getByRole('menu', { name: 'Help' });
  await expect(popup).toBeVisible();
  const box = await popup.boundingBox();
  expect(box, 'the popup has a box').not.toBeNull();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(480);
  await expectAccessible(page, 'the open Help menu');
  await page.keyboard.press('Escape');

  await showList(page);
  // The popup of the element before is still warm when the choice is pressed (the order that once put a popup under the
  // pointer in a window this narrow; a press of the mouse shows no popup of its own since appkit v0.13.1).
  await page.getByRole('menuitem', { name: 'Help', exact: true }).hover();
  await expect(page.locator('#hint-tip')).toBeVisible();
  await page.getByRole('button', { name: 'Areas', exact: true }).click();
  const choice = page.getByRole('group', { name: 'Areas' });
  await expect(choice).toBeVisible();
  // A press on the padding of the popup (no control there) keeps it open: the person is still in the choice.
  await choice.getByRole('checkbox').first().focus();
  await choice.click({ position: { x: 3, y: 3 } });
  await expect(choice).toBeVisible();
  await expectAccessible(page, 'the open choice of areas');
  // Shift+Tab from the trigger leaves the choice for the control before it: the popup must not stay open behind.
  await page.getByRole('button', { name: 'Areas', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(choice).toHaveCount(0);
});

/** What the kit's popup counts as a control (`CONTROL` of appkit-ui/tooltip.ts; Playwright loads no TypeScript of a package). */
const CONTROL =
  'a[href], button, input, select, textarea, summary, label, [contenteditable]:not([contenteditable="false"]), ' +
  '[role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], ' +
  '[role="checkbox"], [role="radio"], [role="switch"], [role="option"], [role="tab"], [role="combobox"], ' +
  '[role="slider"], [role="treeitem"]';

test('a hint goes where it covers no other control: the one of Help in a wide window', async ({ page }) => {
  // Below Help the popup would lie on the filters; above, beside or below - it takes a place that is free. Wide: right
  // of Help is room for the popup (26rem at most); at 1200 px there is none since the bar has eleven tabs.
  await page.setViewportSize({ width: 1400, height: 800 });
  await pair(page);
  await showList(page);
  await page.keyboard.press('Escape');
  const help = (await page.getByRole('menuitem', { name: 'Help', exact: true }).boundingBox())!;
  await page.mouse.move(help.x + help.width / 2, help.y + help.height / 2);
  await expect(page.locator('#hint-tip')).toBeVisible();
  // The popup that is shown is the one of Help (not a warm one of another element), and it stands beside Help.
  await expect(page.locator('[aria-describedby~="hint-tip"]')).toHaveText('Help');
  // Every control of the page whose rectangle meets the popup and that is there in the middle of the overlap: none.
  const covered = await page.evaluate((controls) => {
    const tip = document.getElementById('hint-tip')!;
    const host = tip.parentElement!;
    const r = tip.getBoundingClientRect();
    const anchor = document.querySelector('[aria-describedby~="hint-tip"]')!;
    const found: string[] = [];
    for (const control of document.querySelectorAll(controls)) {
      if (control === anchor || anchor.contains(control) || host.contains(control)) continue;
      const c = control.getBoundingClientRect();
      const x0 = Math.max(r.x, c.x);
      const y0 = Math.max(r.y, c.y);
      const x1 = Math.min(r.right, c.right);
      const y1 = Math.min(r.bottom, c.bottom);
      if (x1 <= x0 || y1 <= y0) continue;
      const top = document.elementsFromPoint((x0 + x1) / 2, (y0 + y1) / 2).find((e) => !host.contains(e));
      if (top?.closest(controls) === control) found.push(control.textContent?.trim().slice(0, 30) || control.tagName);
    }
    const a = anchor.getBoundingClientRect();
    const beside = Math.abs(r.top - a.bottom) < 12 || Math.abs(a.top - r.bottom) < 12 || Math.abs(r.left - a.right) < 12 || Math.abs(a.left - r.right) < 12;
    return { found, beside };
  }, CONTROL);
  expect(covered).toEqual({ found: [], beside: true });
});

test('a hint that lies on the next control lets the pointer through, so the first press reaches the control', async ({ page }) => {
  // At a narrow width the popup of Help finds no free place (no room above the menu bar, none beside it) and lies on a
  // control below it. Which width and which control that is depends on the menus of the bar (with five menus the filter
  // Areas at 448 px; with eight the bar wraps and the popup meets the controls of the list at about 570 px): the test
  // looks for the first width where the popup covers a control. Raw mouse events, as a person moves (Playwright's click
  // would scroll and wait until the target is free); the pointer rests on Help first, as a person reading it does.
  await pair(page);
  await showList(page);
  await page.keyboard.press('Escape');
  const tip = page.locator('#hint-tip');
  let cover: { x: number; y: number } | null = null;
  for (const width of [570, 580, 590, 448, 430, 470, 410, 490, 560, 600, 520, 540]) {
    await page.setViewportSize({ width, height: 800 });
    await page.mouse.move(0, 700);
    await expect(tip).toBeHidden();
    const help = (await page.getByRole('menuitem', { name: 'Help', exact: true }).boundingBox())!;
    await page.mouse.move(help.x + help.width / 2, help.y + help.height / 2);
    await page.waitForTimeout(600);
    await expect(tip).toBeVisible();
    // A control of the page (not of the menu bar) that the popup lies on, there in the middle of the overlap: it is
    // marked, and the middle is where the pointer goes.
    cover = await page.evaluate((controls) => {
      const over = document.getElementById('hint-tip')!.getBoundingClientRect();
      for (const control of document.querySelectorAll<HTMLElement>(controls)) {
        if (control.closest('[role="menubar"], #hint-tip')) continue;
        const r = control.getBoundingClientRect();
        const left = Math.max(r.left, over.left);
        const right = Math.min(r.right, over.right);
        const top = Math.max(r.top, over.top);
        const bottom = Math.min(r.bottom, over.bottom);
        if (right - left < 4 || bottom - top < 4) continue;
        const x = (left + right) / 2;
        const y = (top + bottom) / 2;
        if (document.elementFromPoint(x, y)?.closest(controls) !== control) continue;
        control.setAttribute('data-covered', '');
        return { x, y };
      }
      return null;
    }, CONTROL);
    if (cover) break;
  }
  // The case of the test: the popup lies on a control (without this the test would pass when the layout simply put the
  // popup elsewhere).
  expect(cover, 'at one of the widths the popup of Help covers a control of the page').not.toBeNull();
  const { x, y } = cover!;
  // Which element the press reaches is noted; what the control would do is held back (whichever control the layout puts
  // there, a later test of the group must find the page as it was).
  await page.evaluate(() => {
    const w = window as unknown as { pressed?: boolean };
    const hold = (e: Event): void => {
      const reached = !!(e.target as Element).closest('[data-covered]');
      if (e.type === 'pointerdown') w.pressed = reached;
      if (reached) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) document.addEventListener(type, hold, { capture: true });
  });
  await page.mouse.move(x, y, { steps: 4 });
  const under = () => page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.id ?? '', [x, y]);
  // Still there with the pointer on it, and it lets the pointer through.
  await expect(tip).toBeVisible();
  expect(await tip.evaluate((el) => (el as HTMLElement).style.pointerEvents)).toBe('none');
  // The popup lies on the control but lets the pointer through: the element under the pointer is not the popup (before,
  // it stayed while the pointer was on it and caught the first press).
  expect(await under()).not.toBe('hint-tip');
  await page.mouse.down();
  await page.mouse.up();
  // The first press reached the control the popup lay on.
  expect(await page.evaluate(() => (window as unknown as { pressed?: boolean }).pressed)).toBe(true);
  await expectAccessible(page, 'the control pressed past the hint of Help');
});

test('an explanation stays open when it is pressed in (its text can be copied) until a press outside', async ({ page }) => {
  await pair(page);
  await closeFloat(page);
  await page.getByRole('menuitem', { name: /^Plan(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Plan', exact: true }).click();
  await page.keyboard.press('Escape');
  const tip = page.locator('#hint-tip');
  // An explanation that has a place of its own (one that lies on a control lets the pointer through and cannot be
  // pressed in): the first of the info buttons whose popup does.
  const infos = page.getByRole('button', { name: /^Explanation: / });
  await expect(infos.first()).toBeVisible();
  let found = false;
  for (let i = 0; i < (await infos.count()) && !found; i++) {
    await infos.nth(i).hover();
    await page.waitForTimeout(500);
    found = (await tip.isVisible()) && (await tip.evaluate((el) => (el as HTMLElement).style.pointerEvents)) !== 'none';
  }
  expect(found).toBe(true);
  await expect(tip).toBeVisible();
  const box = (await tip.boundingBox())!;
  // A press on its text, then the pointer goes away: it is still there after the pause it would have gone in.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(2, 400, { steps: 4 });
  await page.waitForTimeout(600);
  await expect(tip).toBeVisible();
  // A press outside takes it away.
  await page.mouse.move(2, 400);
  await page.mouse.down();
  await page.mouse.up();
  await expect(tip).toBeHidden();
});

test('in a menu the explanation of an entry goes at once when the pointer is on the next entry', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.keyboard.press('Escape');
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  const items = page.getByRole('menu').getByRole('menuitemradio');
  const first = items.nth(0);
  const second = items.nth(1);
  const hintOf = async (item: typeof first) => (await item.getAttribute('data-hint')) ?? '';
  const firstHint = await hintOf(first);
  const secondHint = await hintOf(second);
  expect(firstHint).not.toBe('');
  expect(firstHint).not.toBe(secondHint);
  await first.hover();
  await page.waitForTimeout(600);
  const tip = page.locator('#hint-tip');
  await expect(tip).toHaveText(firstHint);
  const b = (await second.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
  // Never the old text on the next entry: either the popup of the second one, or none yet. Asked once, at once (an
  // assertion that waits would also pass when the old popup stays until the new one comes, as it did before).
  const stale = await tip.evaluate((el, old) => {
    const style = getComputedStyle(el);
    const shown = !(el as HTMLElement).hidden && style.display !== 'none' && style.visibility !== 'hidden';
    return shown && (el.textContent ?? '').includes(old);
  }, firstHint);
  expect(stale).toBe(false);
  await page.waitForTimeout(600);
  await expect(tip).toHaveText(secondHint);
});

async function capture(page: Page, title: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press('c');
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await dialog.getByLabel('Title').fill(title);
  await dialog.locator('select').first().selectOption('lib.nvim');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  // The new task opens in its float over the list.
  await expect(page.locator('dialog.peek[open]')).toBeVisible();
  await closeFloat(page);
}

test('a sign on a row has a word for the screen reader, the count alone is live, the detail is a named landmark', async ({
  page,
}) => {
  await pair(page);
  await showList(page);
  await capture(page, 'Durchgang without a priority');
  // The "?" of a task without a priority is read as the word, not as a question mark.
  const row = page.getByRole('button', { name: /Durchgang without a priority.*no priority/ });
  await expect(row).toBeVisible();
  // The live region is the count only: no button is read out again with every change.
  const count = page.getByRole('status').filter({ hasText: /^\d+ of \d+$/ });
  await expect(count).toHaveCount(1);
  await expect(count.getByRole('button')).toHaveCount(0);
  // The detail is a landmark named for what it is, not for one of its sections.
  await row.click();
  await expect(page.getByRole('complementary', { name: 'Task detail' })).toBeVisible();
  await expectAccessible(page, 'the list with a task without a priority and its detail');
});

test('a blocker that is not in the list is no button, and "Close" is no direction of the graph', async ({ page }) => {
  await pair(page);
  await showList(page);
  // The hostile task waits on a markup id (not a task) and on lib.nvim/alpha (one).
  await page.locator('button.row', { hasText: 'lib.nvim/xss-frontmatter' }).first().click();
  const detail = page.getByRole('complementary', { name: 'Task detail' });
  await expect(detail.getByRole('heading', { name: 'Waits for' })).toBeVisible();
  const waits = detail.locator('h3:has-text("Waits for") + ul');
  await expect(waits.locator('li')).toHaveCount(2);
  await expect(waits.getByRole('button')).toHaveCount(1);
  await expect(waits.getByRole('button')).toContainText('lib.nvim/alpha');

  await detail.getByRole('button', { name: 'What do I need for this?' }).click();
  const direction = page.getByRole('group', { name: 'Direction' });
  await expect(direction).toBeVisible();
  await expect(direction.getByRole('button', { name: 'Close' })).toHaveCount(0);
  await expectAccessible(page, 'the detail with the graph open');
  await page.getByRole('button', { name: 'Close', exact: true }).first().click();
});

test('a refusal is an alert, a "Saved." is not', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Manage vaults ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vaults' });
  await dialog.getByLabel(/^Name/).fill('nowhere');
  await dialog.getByLabel(/^Folder/).fill('Z:/no/such/folder/durchgang');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const alert = page.getByRole('alert').filter({ hasText: /there is no such folder/ });
  await expect(alert).toBeVisible();
  // The alert is a live region of its own: not inside the polite status region, which would read it a second time
  // or at the wrong moment.
  await expect(alert.locator('xpath=ancestor::*[@aria-live or @role="status"]')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: /there is no such folder/ })).toHaveCount(0);
  await expectAccessible(page, 'the vaults dialog with a refusal');
  // the button of the dialog, not the x of the message that stands inside it (also named Close)
  await dialog.locator('.actions').getByRole('button', { name: 'Close' }).click();
});

test('words that only match tasks the filters keep out say so', async ({ page }) => {
  await pair(page);
  await showList(page);
  // Only cascade.nvim is shown; the words are in the body of a lib.nvim task.
  await page.getByRole('button', { name: 'Areas', exact: true }).click();
  const choice = page.getByRole('group', { name: 'Areas' });
  await expect(choice).toBeVisible();
  await choice.getByRole('checkbox', { name: /^cascade\.nvim/ }).check();
  await page.keyboard.press('Escape');
  await page.getByPlaceholder('Search id and title').fill('plain body');
  await expect(page.getByText('The words occur in tasks the filters of the list keep out.')).toBeVisible();
  await expectAccessible(page, 'the list with hidden hits');
});

test('the finished tasks under the list say "none of this area" for one area, not "none at all"', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.getByText('More filters', { exact: false }).first().click();
  await page.getByLabel('Show finished tasks under the list').check();
  const finished = page.getByRole('region', { name: 'Finished' });
  await expect(finished).toBeVisible();
  // The last 90 days: the fixture's finished tasks (2025-12-30 ... 2026-01-02) are out of it; another spec may have
  // finished a lib.nvim task today. With one area the engine is asked for that area alone, so an empty answer says
  // nothing about the period as a whole: the sentence must not claim that nothing was finished.
  await finished.getByLabel('Period').selectOption('90');
  await page.getByRole('button', { name: 'Areas', exact: true }).click();
  const choice = page.getByRole('group', { name: 'Areas' });
  await choice.getByRole('checkbox', { name: /^cascade\.nvim/ }).check();
  await page.keyboard.press('Escape');
  await expect(finished.getByText('No task of this area was finished in this period.')).toBeVisible();
  await expect(finished.getByText('No task was finished in this period.')).toHaveCount(0);
  await expectAccessible(page, 'the finished tasks of one area');
});

test('the finished view dims the old figures and says "Loading" until the answer of the new period is there', async ({ page }) => {
  await pair(page);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  let held = false;
  await page.route('**/api/tasks/finished**', async (route) => {
    if (held) await gate;
    await route.continue();
  });
  await chooseFromMenu(page, 'View', 'Finished');
  const view = page.locator('.done');
  await expect(view).toHaveAttribute('aria-busy', 'false');
  held = true;
  await view.locator('section.head select').first().selectOption('all');
  await expect(view).toHaveAttribute('aria-busy', 'true');
  await expect(view.getByRole('status').filter({ hasText: 'Loading' })).toBeVisible();
  release();
  await expect(view).toHaveAttribute('aria-busy', 'false');
  await expect(view.getByRole('status').filter({ hasText: 'Loading' })).toHaveCount(0);
  await expectAccessible(page, 'the finished view after loading');
});

test('the menu bar is one tab stop: Tab leaves it, Left, Right, Home and End walk the menus', async ({ page }) => {
  await pair(page);
  const triggers = page.getByRole('menubar').getByRole('menuitem');
  const count = await triggers.count();
  expect(count).toBeGreaterThanOrEqual(4);
  // Only one trigger takes the tab stop.
  const stops = await page.evaluate(() => [...document.querySelectorAll('[role="menubar"] button.mb-trigger')].filter((b) => (b as HTMLElement).tabIndex === 0).length);
  expect(stops).toBe(1);
  await triggers.first().focus();
  await page.keyboard.press('End');
  await expect(triggers.nth(count - 1)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(triggers.first()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(triggers.nth(1)).toBeFocused();
  // The trigger used last holds the stop; Tab goes past the bar, not to the next menu.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('menubar').locator(':focus')).toHaveCount(0);
  await page.keyboard.press('Shift+Tab');
  await expect(triggers.nth(1)).toBeFocused();
  await expectAccessible(page, 'the menu bar');
});

test('"Show more" in the finished view loads the next page and adds it below the first', async ({ page }) => {
  await pair(page);
  // The hub's page is 100 tasks: the fixture has four finished ones, so the pages are made from the real answer.
  await page.route('**/api/tasks/finished**', async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch();
    const doc = (await response.json()) as { items: Record<string, unknown>[]; total: number; limit: number; next_offset?: number };
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const item = (i: number) => ({
      area: 'lib.nvim',
      slug: `paged-${i}`,
      done: '2025-12-30',
      kind: 'task',
      title: `Paged finished task ${i}`,
      id: `lib.nvim/paged-${i}`,
      file: `lib.nvim/Backlog/TASKS/2025-12-30_paged-${i}.md`,
    });
    const items = offset === 0 ? Array.from({ length: 100 }, (_, i) => item(i)) : Array.from({ length: 20 }, (_, i) => item(100 + i));
    const body = { ...doc, total: 120, limit: 100, items, ...(offset === 0 ? { next_offset: 100 } : { next_offset: undefined }) };
    await route.fulfill({ response, json: body });
  });
  await chooseFromMenu(page, 'View', 'Finished');
  const list = page.getByRole('region', { name: 'Finished tasks, newest first' });
  await expect(list.getByText('Paged finished task 99')).toBeVisible();
  await expect(list.getByText('Paged finished task 100')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(list.getByText('Paged finished task 119')).toBeVisible();
  // The first page is still there, and with the last page the button is gone.
  await expect(list.getByText('Paged finished task 0', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await expectAccessible(page, 'the finished view with two pages');
});

test('the marks of rows, cards and stage lines are explained with one tab stop each view, by the keyboard', async ({ page }) => {
  await pair(page);
  const legend = (scope: string, what: string) => page.locator(scope).getByRole('button', { name: `Explanation: ${what}` });
  const check = async (scope: string, what = 'the marks of a task') => {
    const button = legend(scope, what);
    await expect(button).toHaveCount(1);
    await button.focus();
    const tip = page.getByRole('tooltip');
    await expect(tip).toBeVisible();
    for (const words of ['Priority: 1', '↔ n', '⚑ n', 'not written']) await expect(tip).toContainText(words);
    // A screen reader hears it with the button, also without the popup.
    await expect(button).toHaveAttribute('aria-describedby', /\S/);
    await page.keyboard.press('Escape');
  };
  await showList(page);
  await check('p.count');
  await expectAccessible(page, 'the list with its legend');
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Board', exact: true }).click();
  await check('.wrap > p.count');
  await page.getByRole('menuitem', { name: /^Plan(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Plan', exact: true }).click();
  // The plan explains its stages first, and says so in the name of the button.
  await check('section.stages', 'the stages and the marks of a task');
});

// The walk through every view in both languages and both themes (the part of the explanations task that asks for
// it): no key of the dictionary shows as text, the page does not scroll sideways, axe finds no contrast problem. One
// walk in three parts, each on a page of its own: the whole walk took 52-55 s alone and past the 90 s of a slow test
// on a busy machine, step by step without a stop (two traces of 2026-12-14: no step over 2 s, axe about 40 s of it).
type Part = 'the tab View' | 'the tabs Plan and Check' | 'the tab Office, a context menu and a matrix';
const PARTS: readonly Part[] = ['the tab View', 'the tabs Plan and Check', 'the tab Office, a context menu and a matrix'];

/** The page paired in `lang` and `theme`, and the check of what it shows now. */
async function startIn(page: Page, lang: 'en' | 'de', theme: 'light' | 'dark'): Promise<(name: string) => Promise<void>> {
  await page.addInitScript(
    ([l, th]) => {
      localStorage.setItem('tasks-desktop.lang', l!);
      localStorage.setItem('tasks-desktop.theme', th!);
    },
    [lang, theme],
  );
  await pair(page);
  /** No key of the dictionary as text, no sideways scroll, no finding of axe: on what the page shows now. */
  const readsWell = async (name: string) => {
    const bad = await page.evaluate(() => {
      const text = document.body.innerText;
      const keys = text.split(/\s+/).filter((w) => /^[a-z]+(\.[a-z0-9_-]+){1,}$/.test(w) && /^(today|plan|board|list|filter|hint|menu|check|graph|inbox|matrix|count|detail|nav|status|state|prop|vaults|views|remind|mark)\./.test(w));
      return { keys, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    expect(bad.keys, `${lang} ${theme} ${name}: raw keys`).toEqual([]);
    expect(bad.wide, `${lang} ${theme} ${name}: sideways scroll`).toBeLessThanOrEqual(1);
    await expectAccessible(page, `${lang} ${theme} ${name}`);
  };
  // The memory was read: the menu has the words of the language, the page has the colours of the theme.
  await expect(page.getByRole('menuitem', { name: lang === 'de' ? /^Ansicht(,|$)/ : /^View(,|$)/ })).toBeVisible();
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const lum = bg.match(/\d+/g)!.slice(0, 3).map(Number).reduce((x, y) => x + y, 0) / 3;
  expect(theme === 'dark' ? lum < 100 : lum > 150, `${theme} background ${bg}`).toBe(true);
  // The tab names the view shown once the page has drawn it (a click before that finds the tab drawn again).
  await expect(page.getByRole('menubar').getByRole('menuitem').nth(2)).toHaveAccessibleName(/current: |aktuell: /);
  return readsWell;
}

/** Every view of the tab at `idx` of the menu bar (View 2, Plan 3, Check 4) reads well. */
async function walkTab(page: Page, idx: number, readsWell: (name: string) => Promise<void>): Promise<void> {
  const tabMenu = page.getByRole('menubar').getByRole('menuitem').nth(idx);
  await tabMenu.click();
  // The views of the tab: the plain entries, then the views of each submenu (they are in the page while it is open).
  const plain = await (async () => {
    // The first click right after the start may find the bar drawn again: click until the menu is open.
    await expect(async () => {
      if ((await page.getByRole('menuitemradio').count()) === 0) await tabMenu.click();
      await expect(page.getByRole('menuitemradio').first()).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10000 });
    const n = await page.getByRole('menuitemradio').count();
    await page.keyboard.press('Escape');
    return n;
  })();
  await tabMenu.click();
  const parents = await page.locator('button.mb-parent:not([disabled])').count();
  await page.keyboard.press('Escape');
  const sizes: number[] = [];
  for (let j = 0; j < parents; j++) {
    await tabMenu.click();
    await page.locator('button.mb-parent:not([disabled])').nth(j).click();
    sizes.push(await page.locator('.mb-subpopup').getByRole('menuitemradio').count());
    // The first Escape closes the submenu, the second the menu.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  // View holds the daily views and More, Plan and Check their views plain; the export submenu has no view in it.
  expect(plain).toBeGreaterThan(idx === 2 ? 3 : 2);
  if (idx === 2) expect(sizes.filter((n) => n > 0).length).toBeGreaterThanOrEqual(1);
  const visit = async (sub: number | null, i: number): Promise<void> => {
    await tabMenu.click();
    if (sub !== null) await page.locator('button.mb-parent:not([disabled])').nth(sub).click();
    const radio = (sub === null ? page.getByRole('menuitemradio') : page.locator('.mb-subpopup').getByRole('menuitemradio')).nth(i);
    const name = (await radio.textContent())?.trim() ?? String(i);
    await radio.click();
    await page.waitForTimeout(400);
    await readsWell(name);
  };
  for (let i = 0; i < plain; i++) await visit(null, i);
  for (let j = 0; j < sizes.length; j++) for (let i = 0; i < sizes[j]!; i++) await visit(j, i);
}

for (const lang of ['en', 'de'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const part of PARTS) {
      test(`every view reads well in ${lang} and ${theme}, ${part}: no raw key, no sideways scroll, no violation`, async ({ page }) => {
        test.slow();
        const readsWell = await startIn(page, lang, theme);
        if (part === 'the tab View') {
          await walkTab(page, 2, readsWell);
          return;
        }
        if (part === 'the tabs Plan and Check') {
          await walkTab(page, 3, readsWell);
          await walkTab(page, 4, readsWell);
          return;
        }
        // The tab Office: its views (meetings, calendar, timeline, reminders) read well too.
        const officeTab = page.getByRole('menubar').getByRole('menuitem', { name: /^Office(,|$)/ });
        await officeTab.click();
        const offices = await page.getByRole('menuitemradio').count();
        await page.keyboard.press('Escape');
        expect(offices).toBeGreaterThanOrEqual(3);
        for (let i = 0; i < offices; i++) {
          await officeTab.click();
          const radio = page.getByRole('menuitemradio').nth(i);
          const name = (await radio.textContent())?.trim() ?? String(i);
          await radio.click();
          await page.waitForTimeout(400);
          await readsWell(name);
        }

        // The views beyond their tab: the context menu of a row, open, and a matrix (a view to try) with an open cell.
        await page.getByRole('menubar').getByRole('menuitem').nth(2).click();
        await page.getByRole('menuitemradio', { name: lang === 'de' ? 'Liste' : 'List', exact: true }).click();
        const row = page.locator('button.row').first();
        await expect(row).toBeVisible();
        const menu = page.getByRole('menu', { name: lang === 'de' ? 'Kontextmenü' : 'Context menu' });
        // The list may draw again (the engine's fields arrive) and take the focus from the row: ask again until it opens.
        await expect(async () => {
          await row.focus();
          await page.keyboard.press('Shift+F10');
          await expect(menu).toBeVisible({ timeout: 1500 });
        }).toPass({ timeout: 10000 });
        await readsWell('the context menu');
        await menu.getByRole('menuitem', { name: 'Matrix', exact: true }).click();
        const matrix = page.locator('section.open table');
        await expect(matrix).toBeVisible();
        await page.locator('section.open td button').first().click();
        await expect(page.locator('section.cell')).toBeVisible();
        await readsWell('a matrix with an open cell');
      });
    }
  }
}

test('Back and Forward of the browser walk through the views and the open task', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.locator('button.row').first().click();
  await expect(page.locator('aside.detail .edit input').first()).toBeVisible();
  // Back closes the task, Back again leaves the list, Forward returns.
  await page.goBack();
  await expect(page.locator('aside.detail .edit input')).toHaveCount(0);
  await expect(page.locator('button.row').first()).toBeVisible();
  await page.goBack();
  await expect(page.locator('button.row')).toHaveCount(0);
  await page.goForward();
  await expect(page.locator('button.row').first()).toBeVisible();
  await page.goForward();
  await expect(page.locator('aside.detail .edit input').first()).toBeVisible();
});

test('Back closes the popup of a task and Forward opens it again; closing it by hand leaves the place', async ({ page }) => {
  await pair(page);
  await page.getByRole('menuitem', { name: /^Plan(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Plan', exact: true }).click();
  const first = page.getByRole('region', { name: 'Stages' }).locator('.stage li').getByRole('button').first();
  const title = (await first.innerText()).trim();
  await first.click();
  const popup = page.getByRole('dialog', { name: 'Task' });
  await expect(popup.locator('aside.detail .task-title')).toHaveText(title);
  // Back: the plan without the popup (not the view before it).
  await page.goBack();
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Stages' })).toBeVisible();
  // Forward: the popup is open on the same task.
  await page.goForward();
  await expect(popup.locator('aside.detail .task-title')).toHaveText(title);
  // Closed by hand it is a place of its own: Back opens it again (the entry is made a moment after the popup went).
  const entries = await page.evaluate(() => history.length);
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.length)).toBe(entries + 1);
  await page.goBack();
  await expect(popup.locator('aside.detail .task-title')).toHaveText(title);
});

test('the tasks the list shows are saved as a CSV file from the Project menu', async ({ page }) => {
  await pair(page);
  await showList(page);
  const shown = await page.locator('button.row').count();
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Save tasks as CSV file ...', exact: true }).click(),
  ]);
  // The name says the view and the day.
  expect(download.suggestedFilename()).toMatch(/^tasks-list-\d{4}-\d{2}-\d{2}\.csv$/);
  await expect(page.getByText(`${shown} tasks saved.`)).toBeVisible();
  const csv = readFileSync((await download.path()) as string, 'utf8');
  // The file starts with a byte order mark (a spreadsheet reads the umlauts as UTF-8) and ends rows with CR LF.
  expect(csv.startsWith('\ufeff')).toBe(true);
  const lines = csv.slice(1).trimEnd().split('\r\n');
  expect(lines[0]).toBe('id,title,status,actor,kind,prio,effort,value,severity,plan,phase,tags,updated');
  expect(lines.length - 1, 'one row per task shown').toBe(shown);
});

test('the page may write the clipboard from the Project menu and may not read it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await pair(page);
  await showList(page);
  const shown = await page.locator('button.row').count();
  // The policy of the page: write for itself, read for nobody.
  const policy = await page.evaluate(() => {
    const p = (document as unknown as { featurePolicy: { allowsFeature(name: string): boolean } }).featurePolicy;
    return { write: p.allowsFeature('clipboard-write'), read: p.allowsFeature('clipboard-read') };
  });
  expect(policy).toEqual({ write: true, read: false });
  // What went to the clipboard is recorded on the way (the page cannot read it back): the CSV, without the byte order
  // mark of a file, one row for each task shown.
  await page.evaluate(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = async (text: string) => {
      w.__copied.push(text);
      return write(text);
    };
  });
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Copy tasks as CSV', exact: true }).click();
  await expect(page.getByText(`${shown} tasks copied.`)).toBeVisible();
  const copied = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  expect(copied).toHaveLength(1);
  expect(copied[0]!.startsWith('\ufeff')).toBe(false);
  const lines = copied[0]!.trimEnd().split('\r\n');
  expect(lines[0]).toBe('id,title,status,actor,kind,prio,effort,value,severity,plan,phase,tags,updated');
  expect(lines.length - 1).toBe(shown);
});

test('the list can be shown in an order of the engine, and the choice survives a reload', async ({ page }) => {
  await pair(page);
  await showList(page);
  const answered = page.waitForResponse((r) => r.url().includes('/api/tasks/order?sort=prio-effort'));
  await page.locator('select[data-sort]').selectOption('prio-effort');
  const doc = (await (await answered).json()) as { kind: string; ids: string[] };
  expect(doc.kind).toBe('tasks.order');
  expect(doc.ids.length).toBeGreaterThan(1);
  // The rows follow the answer of the engine (the same open tasks, the page lays them along its ids).
  const want = doc.ids.slice(0, 5);
  await expect
    .poll(async () => (await page.locator('button.row .id').allTextContents()).slice(0, 5).map((t) => t.trim()))
    .toEqual(want);
  await page.reload();
  await expect(page.locator('select[data-sort]')).toHaveValue('prio-effort');
});
