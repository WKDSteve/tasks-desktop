// The floats of the page: a task opens in a float over the list (no detail beside it), the float can be moved and
// sized with the mouse and the keyboard and keeps its place, it can be detached into a window of its own; the detail
// in it has a line per text field, a summary of several lines and the large Done button in its lower right corner.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { chooseFromMenu } from './menu';
import { setVaultPref } from './vault-prefs';

test.use({ locale: 'en-US' });

const state = (): { vault: string; token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { vault: string; token: string };

/** How long a test waits for a write to be answered (as app.spec.ts: the engine's 5 s and a call it may wait behind). */
const WRITE_BUDGET = 15_000;

async function pair(page: Page, path = '/'): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

async function showList(page: Page): Promise<void> {
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'List', exact: true }).click();
  await expect(page.locator('button.row').first()).toBeVisible();
}

const float = (page: Page): Locator => page.getByRole('dialog', { name: 'Task' });

/** Open a task of the list in its float and wait until its text is read. */
async function openTask(page: Page, id: string): Promise<Locator> {
  await page.locator('button.row', { hasText: id }).first().click();
  const f = float(page);
  await expect(f.locator('aside.detail .id')).toHaveText(id);
  await expect(f.locator('aside.detail .prose, aside.detail pre.body')).toBeVisible();
  return f;
}

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await locator.boundingBox();
  expect(b).not.toBeNull();
  return b!;
}

/** Drag from the middle of `from` by dx/dy with real mouse steps. */
async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
}

const kept = (page: Page): Promise<Record<string, { x: number; y: number; w?: number; h?: number }>> =>
  page.evaluate(() => JSON.parse(localStorage.getItem('tasks-desktop.floats') ?? '{}') as Record<string, { x: number; y: number; w?: number; h?: number }>);

for (const scheme of ['light', 'dark'] as const) {
  test(`the list opens a task in a float over it, not beside it (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const problems = await pair(page);
    await showList(page);
    // Only the list: no detail beside it, and the list takes the width of the page.
    await expect(page.locator('aside.detail')).toHaveCount(0);
    const list = await box(page.locator('section.list'));
    const main = await box(page.locator('main'));
    expect(list.width).toBeGreaterThan(main.width * 0.9);

    const row = page.locator('button.row', { hasText: 'lib.nvim/alpha' }).first();
    const f = await openTask(page, 'lib.nvim/alpha');
    await expect(f.getByRole('button', { name: 'Move or resize the window' })).toBeVisible();
    // The focus starts on Close (the handle before it would open its long hint over the task).
    await expect(f.locator('button[data-close]')).toBeFocused();
    await expect(f.locator('button[data-close]')).toHaveText('Close');
    // In the list, "Show in the list" would show what is behind the float: it is not offered there.
    await expect(f.getByRole('button', { name: 'Show in the list' })).toHaveCount(0);
    await expectAccessible(page, `the list with a task in its float (${scheme})`);

    // Escape closes it; the row keeps the selection and gets the focus back. The pointer leaves the float first: resting
    // on a field of the task it would open that field's hint, and the first Escape would close the hint (WCAG 1.4.13).
    await page.mouse.move(0, 0);
    await expect(page.locator('#hint-tip')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(f).toHaveCount(0);
    await expect(row).toBeFocused();
    await expect(row).toHaveAttribute('aria-current', 'true');

    // The keys: j moves the selection without opening anything, o opens the selected task.
    await page.locator('main').focus();
    await page.keyboard.press('j');
    await expect(f).toHaveCount(0);
    const next = (await page.locator('button.row[aria-current="true"] .id').innerText()).trim();
    expect(next).not.toBe('lib.nvim/alpha');
    await page.keyboard.press('o');
    await expect(f.locator('aside.detail .id')).toHaveText(next);
    // A float scrolled down opens the next time at the top of its task.
    await expect(f.locator('aside.detail .prose, aside.detail pre.body')).toBeVisible();
    const body = f.locator('.detail-body');
    await page.setViewportSize({ width: 1000, height: 320 });
    await body.evaluate((el) => (el.scrollTop = 300));
    expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(f).toHaveCount(0);
    await page.keyboard.press('o');
    await expect(f).toBeVisible();
    expect(await body.evaluate((el) => el.scrollTop)).toBe(0);
    await page.keyboard.press('Escape');
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test('a task is detached from its float into a window of its own, which shows that task alone', async ({ page, context }) => {
  const problems = await pair(page);
  await showList(page);
  const f = await openTask(page, 'lib.nvim/beta');
  const [win] = await Promise.all([
    context.waitForEvent('page'),
    f.getByRole('button', { name: 'Open in a window of its own' }).click(),
  ]);
  // The float here closes: the task went to the other window.
  await expect(f).toHaveCount(0);
  await win.waitForLoadState();
  // The new window is paired (the tab's session came with it) and shows the task alone; the fragment stays in the
  // address while it does, so that a reload opens the task again.
  await expect(win.getByRole('menubar')).toBeVisible();
  await expect(win.locator('main aside.detail .id')).toHaveText('lib.nvim/beta');
  await expect(win.locator('section.list')).toHaveCount(0);
  await expect(win.getByRole('dialog', { name: 'Task' })).toHaveCount(0);
  // Done stands at the lower edge of the card here too, whatever the card has scrolled to.
  await win.setViewportSize({ width: 900, height: 360 });
  const card = win.locator('main aside.detail');
  const body = card.locator('.detail-body');
  const done = card.getByRole('button', { name: 'Done', exact: true });
  await expect.poll(() => body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const before = await box(done);
  await body.evaluate((el) => (el.scrollTop = 100_000));
  expect(await box(done)).toEqual(before);
  await expect(done).toBeInViewport();
  await body.evaluate((el) => (el.scrollTop = 0));
  await win.locator('body').evaluate((el) => (el as HTMLElement).focus());
  await win.keyboard.press('PageDown');
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const cardBox = await box(card);
  expect(cardBox.y + cardBox.height - (before.y + before.height)).toBeLessThan(40);
  expect(await win.evaluate(() => location.hash)).toBe('#task=lib.nvim%2Fbeta');
  await win.reload();
  await expect(win.locator('main aside.detail .id')).toHaveText('lib.nvim/beta');
  await expectAccessible(win, 'the window of one task');
  // A view chosen in that window makes it a page of views again.
  await win.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await win.getByRole('menuitemradio', { name: 'List', exact: true }).click();
  await expect(win.locator('section.list')).toBeVisible();
  await expect(win.locator('aside.detail')).toHaveCount(0);
  // The address is the history's again: the view, and the task that stays chosen in it.
  await expect.poll(() => win.evaluate(() => location.hash)).toBe('#view=list&open=lib.nvim%2Fbeta');
  await win.close();
  expect(problems).toEqual([]);
});

test('a task opens in a new tab like a link: middle click, Ctrl+click and the context menu; this page stays', async ({ page, context }) => {
  const problems = await pair(page);
  await showList(page);
  const row = page.locator('button.row', { hasText: 'lib.nvim/beta' }).first();
  const alone = async (opening: Promise<unknown>): Promise<void> => {
    const [tab] = await Promise.all([context.waitForEvent('page'), opening]);
    await tab.waitForLoadState();
    // The new tab is paired (a copy of this tab's session) and shows the task alone.
    await expect(tab.locator('main aside.detail .id')).toHaveText('lib.nvim/beta');
    expect(new URL(tab.url()).hash).toBe('#task=lib.nvim%2Fbeta');
    await tab.close();
  };
  await alone(row.click({ button: 'middle' }));
  await alone(row.click({ modifiers: ['ControlOrMeta'] }));
  // This page did not choose the task: no float opened over the list.
  await expect(float(page)).toHaveCount(0);
  await row.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await alone(menu.getByRole('menuitem', { name: 'Open in a new tab' }).click());
  await expect(float(page)).toHaveCount(0);
  await expect(page.locator('section.list')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a new tab takes the session of an open tab that answers late', async ({ page, context }) => {
  // It keeps a tab busy on purpose, and on a loaded machine that tab is the last to run.
  test.slow();
  await pair(page);
  // Only a tab with an open stream answers.
  await expect(page.locator('header .conn')).toHaveText('live', { timeout: 60_000 });
  const tab = await context.newPage();
  // A busy machine: the open tab answers long after the new tab stopped waiting and offered to pair. Only the new tab
  // is waited for: when the block ends says nothing, and a loaded machine can take very long to report it.
  void page
    .evaluate(() => {
      const end = performance.now() + 1500;
      while (performance.now() < end);
    })
    .catch(() => {});
  await tab.goto('/#view=inbox');
  await expect(tab.locator('section.inbox')).toBeVisible({ timeout: 60_000 });
  expect(await tab.evaluate(() => sessionStorage.getItem('tasks-desktop.session'))).toBe(state().token);
  await tab.close();
});

test('a view of the menu is a link: a new tab at its address takes the session of an open tab, a reload keeps the place, Back walks the places', async ({ page, context }) => {
  const problems = await pair(page);
  await showList(page);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#view=list');
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  const inbox = page.getByRole('menuitemradio', { name: 'Inbox', exact: true });
  expect(await inbox.evaluate((e) => e.tagName)).toBe('A');
  const href = await inbox.getAttribute('href');
  expect(href).toBe('/#view=inbox');
  await page.keyboard.press('Escape');
  // A tab the browser opens itself (its context menu): it gets no copy of this tab's session storage.
  const tab = await context.newPage();
  await tab.goto(href!);
  await expect(tab.getByRole('menubar')).toBeVisible();
  await expect(tab.locator('section.inbox')).toBeVisible();
  expect(await tab.evaluate(() => sessionStorage.getItem('tasks-desktop.session'))).toBe(state().token);
  await tab.close();
  // A reload opens the place the address names.
  await page.reload();
  await expect(page.locator('section.list')).toBeVisible();
  // The open task is part of the place; Back closes it again, and the address follows.
  await openTask(page, 'lib.nvim/beta');
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#view=list&open=lib.nvim%2Fbeta');
  await page.goBack();
  await expect(float(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#view=list');
  expect(problems).toEqual([]);
});

test('the filter belongs to its place: typing writes no entry, Back and Forward set the filter each place had, a link carries it', async ({ page, context }) => {
  const problems = await pair(page);
  await showList(page);
  const search = page.getByRole('searchbox', { name: /search/i }).first();
  const goTo = async (name: string) => {
    await chooseFromMenu(page, 'View', name);
  };
  const entries = () => page.evaluate(() => history.length);
  const filterInAddress = () =>
    page.evaluate(() => {
      const part = location.hash.slice(1).split('&').find((p) => p.startsWith('filter='));
      return part === undefined ? null : (JSON.parse(decodeURIComponent(part.slice(7))) as unknown);
    });

  // Typing in the search box is no step of the history: the entry of the place takes the words, and the address too.
  const before = await entries();
  await search.pressSequentially('beta', { delay: 30 });
  await expect.poll(filterInAddress).toEqual({ query: 'beta' });
  expect(await entries()).toBe(before);

  // Another place keeps the filter; the list, come back to, drops it there; Forward gives the other place its own.
  await goTo('Inbox');
  await expect(page.locator('section.inbox')).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue('beta');
  await search.fill('');
  await expect.poll(filterInAddress).toBeNull();
  await page.goForward();
  await expect(page.locator('section.inbox')).toBeVisible();
  await expect.poll(filterInAddress).toEqual({ query: 'beta' });
  await page.goBack();
  await expect(search).toHaveValue('');

  // A link with the filter: a new tab shows the place with it.
  await search.fill('beta');
  await expect.poll(filterInAddress).toEqual({ query: 'beta' });
  const tab = await context.newPage();
  await tab.goto(page.url());
  await expect(tab.getByRole('searchbox', { name: /search/i }).first()).toHaveValue('beta');
  await tab.close();
  expect(problems).toEqual([]);
});

test('the plan, the order of the list and the field of the statistics belong to their place: no entry of their own, Back and Forward set them, a link carries plan and order', async ({ page, context }) => {
  const problems = await pair(page);
  const goTo = async (name: string) => {
    await chooseFromMenu(page, 'View', name);
  };
  const entries = () => page.evaluate(() => history.length);
  const inAddress = (key: string) =>
    page.evaluate((k) => {
      const part = location.hash.slice(1).split('&').find((p) => p.startsWith(`${k}=`));
      return part === undefined ? null : decodeURIComponent(part.slice(k.length + 1));
    }, key);
  const plan = page.getByRole('combobox', { name: 'Plan', exact: true });
  const order = page.locator('select[data-sort]');
  const cut = page.getByRole('group', { name: 'Cut up by' });

  // The plan view with a plan: no entry of its own, the address names it.
  await goTo('Plan');
  const before = await entries();
  await plan.selectOption('lib.nvim/the-plan');
  await expect.poll(() => inAddress('plan')).toBe('lib.nvim/the-plan');
  expect(await entries()).toBe(before);
  // The list in another order, the statistics by kind.
  await goTo('List');
  await order.selectOption('roi');
  await expect.poll(() => inAddress('sort')).toBe('roi');
  await chooseFromMenu(page, 'View', 'Overview');
  await cut.getByRole('button', { name: 'Kind' }).click();
  await expect(cut.getByRole('button', { name: 'Kind' })).toHaveAttribute('aria-pressed', 'true');
  // The field of the statistics is kept in the entry, not in the address.
  await page.waitForTimeout(600);
  expect(await inAddress('stats')).toBeNull();
  // Elsewhere each changes again.
  await goTo('Plan');
  await plan.selectOption('');
  await goTo('List');
  await order.selectOption('default');
  await chooseFromMenu(page, 'View', 'Overview');
  await cut.getByRole('button', { name: 'Status' }).click();
  await page.waitForTimeout(600);

  // Back walks the places, each with its own.
  await page.goBack();
  await expect(order).toHaveValue('default');
  await page.goBack();
  await expect(plan).toHaveValue('');
  await page.goBack();
  await expect(cut.getByRole('button', { name: 'Kind' })).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(order).toHaveValue('roi');
  await page.goBack();
  await expect(plan).toHaveValue('lib.nvim/the-plan');
  // Forward too.
  await page.goForward();
  await expect(order).toHaveValue('roi');
  await page.goForward();
  await expect(cut.getByRole('button', { name: 'Kind' })).toHaveAttribute('aria-pressed', 'true');

  // A link with plan and order: a new tab shows them (from the address: the order remembered in this browser is the
  // plan's order meanwhile).
  await page.goBack();
  await setVaultPref(page, 'sort', 'default');
  const tab = await context.newPage();
  await tab.goto(page.url());
  await expect(tab.locator('select[data-sort]')).toHaveValue('roi');
  await tab.close();
  await page.goBack();
  const second = await context.newPage();
  await second.goto(page.url());
  await expect(second.getByRole('combobox', { name: 'Plan', exact: true })).toHaveValue('lib.nvim/the-plan');
  await second.close();
  await page.evaluate(() => {
    localStorage.removeItem('tasks-desktop.sort');
    localStorage.removeItem('tasks-desktop.stats');
  });
  expect(problems).toEqual([]);
});

test('eight windows of one tab are all live on one stream, and the next one takes over when its window closes', async ({ page, context }) => {
  test.setTimeout(120_000);
  const streams: string[] = [];
  context.on('request', (request) => {
    if (request.url().includes('/api/tasks/events')) streams.push(request.url());
  });
  const problems = await pair(page);
  await showList(page);
  const conn = (p: Page): Locator => p.locator('header .conn');
  await expect(conn(page)).toHaveText('live', { timeout: WRITE_BUDGET });
  const windows: Page[] = [];
  const ids = ['lib.nvim/alpha', 'lib.nvim/beta', 'lib.nvim/gamma', 'lib.nvim/delta'];
  for (let i = 0; i < 7; i++) {
    const f = await openTask(page, ids[i % ids.length] as string);
    const [win] = await Promise.all([context.waitForEvent('page'), f.getByRole('button', { name: 'Open in a window of its own' }).click()]);
    windows.push(win);
  }
  for (const win of windows) await expect(conn(win)).toHaveText('live', { timeout: WRITE_BUDGET });
  expect(streams).toHaveLength(1);

  // The tab that holds the stream closes: one of the others holds it now, and all of them stay live.
  await page.close();
  await expect.poll(() => streams.length, { timeout: WRITE_BUDGET }).toBe(2);
  for (const win of windows) await expect(conn(win)).toHaveText('live', { timeout: WRITE_BUDGET });
  expect(problems).toEqual([]);
});

test('a browser that cannot share the stream: the fifth window of one tab gets no live connection from the hub, and its bar says so', async ({ page, context }) => {
  test.setTimeout(90_000);
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
  });
  const problems = await pair(page);
  await showList(page);
  const conn = (p: Page): Locator => p.locator('header .conn');
  await expect(conn(page)).toHaveText('live', { timeout: WRITE_BUDGET });
  // The detached windows share the session of the tab, and the hub gives one session four event streams.
  const windows: Page[] = [];
  for (const id of ['lib.nvim/alpha', 'lib.nvim/beta', 'lib.nvim/gamma', 'lib.nvim/delta']) {
    const f = await openTask(page, id);
    const [win] = await Promise.all([context.waitForEvent('page'), f.getByRole('button', { name: 'Open in a window of its own' }).click()]);
    await expect(win.locator('main aside.detail .id')).toHaveText(id, { timeout: WRITE_BUDGET });
    windows.push(win);
  }
  for (const win of windows.slice(0, 3)) await expect(conn(win)).toHaveText('live', { timeout: WRITE_BUDGET });
  const fifth = windows[3] as Page;
  await expect(conn(fifth)).toHaveText('not live: too many windows', { timeout: WRITE_BUDGET });
  await expect(conn(fifth)).toHaveAttribute('data-hint', /at most four live connections/);
  await expectAccessible(fifth, 'the bar of a window the hub gave no stream');
  for (const win of windows) await win.close();
  // The other windows let go of theirs: this tab still has its own.
  await expect(conn(page)).toHaveText('live');
  // The refused stream is the browser's console error of that window, not one of this one.
  expect(problems).toEqual([]);
});

test('the handle of a dialog comes first in the order of the focus without taking it, and a heading drawn later moves the dialog too', async ({ page }) => {
  const slug = `float-head-e2e-${Date.now().toString(36)}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Float head e2e\nstatus: doing\nkind: task\n---\n\nx\n`);
  try {
    const problems = await pair(page);
    // The capture: its title has the focus (autofocus); the handle drawn in the upper right corner is the stop before it.
    await showList(page);
    await page.locator('main').focus();
    await page.keyboard.press('c');
    const capture = page.getByRole('dialog', { name: 'New task' });
    const title = capture.getByLabel('Title', { exact: true });
    await expect(title).toBeFocused();
    // Back from the title: the info button in the head of the dialog, then the handle in front of it.
    await page.keyboard.press('Shift+Tab');
    await expect(capture.getByRole('button', { name: /^Explanation: New task/ })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(capture.getByRole('button', { name: 'Move or resize the window' })).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(title).toBeFocused();
    // Tab brought the focus to the field: its hint shows, and the first Escape closes the hint, the second the dialog.
    const tip = page.locator('#hint-tip');
    await expect(tip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(capture).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(capture).toHaveCount(0);

    // A dialog without a field of its own to focus: the browser's first control would be the handle; the focus goes on
    // to the control after it.
    await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
    await page.getByRole('menuitemradio', { name: 'Today', exact: true }).click();
    await page.locator('button.tile[data-count="doing"]').click();
    // The actions of a row are drawn in the row under the pointer (or with the focus).
    const move = page.getByRole('region', { name: 'doing' }).getByRole('button', { name: `Move lib.nvim/${slug} to another area` });
    await page.getByRole('region', { name: 'doing' }).locator('li.row-host', { has: page.locator(`[aria-label="Move lib.nvim/${slug} to another area"]`) }).hover();
    await move.click();
    const choose = page.getByRole('dialog', { name: 'Move to another area' });
    await expect(choose.getByLabel('Area')).toBeFocused();
    await choose.getByLabel('Area').selectOption('cascade.nvim');
    await choose.getByRole('button', { name: 'Check the move' }).click();

    // The second step draws a heading of its own while the dialog stays open: it is a handle too.
    const confirm = page.getByRole('dialog', { name: 'Move to cascade.nvim?' });
    const heading = confirm.getByRole('heading', { name: 'Move to cascade.nvim?' });
    await expect(heading).toHaveClass(/\bfloat-head\b/);
    // The engine's answer to the check makes the dialog taller, and a modal dialog is centred: it moves up. Measured
    // before the answer and pressed after it, the mouse missed the heading and nothing moved (CI 42801206174: the answer
    // came 48 ms after the click, between the measuring and the press). The confirm button names the new id once the
    // answer is there.
    await expect(confirm.getByRole('button', { name: `Move (becomes cascade.nvim/${slug})` })).toBeVisible({ timeout: WRITE_BUDGET });
    const before = await box(confirm);
    const h = await box(heading);
    await dragBy(page, { x: h.x + 20, y: h.y + h.height / 2 }, -50, 20);
    const after = await box(confirm);
    expect(Math.abs(after.x - (before.x - 50))).toBeLessThanOrEqual(2);
    await expectAccessible(page, 'the second step of the move with its heading as a handle');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toHaveCount(0);
    expect(readFileSync(file, 'utf8')).toContain('status: doing');
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});

test('a task the address names that the list does not have is told, and the page stays as it is', async ({ page }) => {
  // A page loaded at that address, as a detached window is. Not open, it may be a finished one: the engine is asked for
  // the finished task of the id once (capability `task_finished`), and its "not found" is the browser's one line about
  // a 404, nothing else.
  const asked: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname === '/api/tasks/task') asked.push(url.search);
  });
  const problems = await pair(page, '/#task=lib.nvim%2Fno-such-task');
  await expect(page.getByText('The task lib.nvim/no-such-task is not in the list')).toBeVisible();
  await expect(page.locator('main aside.detail')).toHaveCount(0);
  expect(asked).toEqual(['?id=lib.nvim/no-such-task&finished=1']);
  expect(problems).toEqual(['error: Failed to load resource: the server responded with a status of 404 (Not Found)']);
});

test('the float of a task is moved and sized with the mouse, stays in the window, and keeps its place', async ({ page }) => {
  const problems = await pair(page);
  await showList(page);
  let f = await openTask(page, 'lib.nvim/alpha');
  const start = await box(f);

  // A drag of the head moves it by as much as the mouse went.
  const handle = await box(f.getByRole('button', { name: 'Move or resize the window' }));
  await dragBy(page, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, -120, -40);
  const moved = await box(f);
  expect(Math.abs(moved.x - (start.x - 120))).toBeLessThanOrEqual(2);
  expect(Math.abs(moved.y - Math.max(8, start.y - 40))).toBeLessThanOrEqual(2);
  expect(moved.width).toBeCloseTo(start.width, 0);

  // The browser's grip in the lower right corner makes it smaller; the upper left corner stays.
  await dragBy(page, { x: moved.x + moved.width - 4, y: moved.y + moved.height - 4 }, -100, -80);
  const sized = await box(f);
  expect(sized.width).toBeLessThan(moved.width - 60);
  expect(sized.height).toBeLessThan(moved.height - 40);
  expect(Math.abs(sized.x - moved.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(sized.y - moved.y)).toBeLessThanOrEqual(2);
  const place = (await kept(page))['task'];
  expect(place).toBeDefined();
  expect(Math.abs(place!.x - sized.x)).toBeLessThanOrEqual(1);
  expect(Math.abs((place!.w ?? 0) - sized.width)).toBeLessThanOrEqual(1);

  // Closed and opened again (and after a reload): the same place and size.
  await page.keyboard.press('Escape');
  await expect(f).toHaveCount(0);
  await page.reload();
  await showList(page);
  f = await openTask(page, 'lib.nvim/beta');
  const again = await box(f);
  expect(Math.abs(again.x - sized.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(again.y - sized.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(again.width - sized.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(again.height - sized.height)).toBeLessThanOrEqual(1);

  // Dragged far out of the window: it stops at its edge.
  const view = page.viewportSize()!;
  const h2 = await box(f.getByRole('button', { name: 'Move or resize the window' }));
  await dragBy(page, { x: h2.x + h2.width / 2, y: h2.y + h2.height / 2 }, view.width + 400, view.height + 400);
  const edge = await box(f);
  expect(edge.x + edge.width).toBeLessThanOrEqual(view.width);
  expect(edge.y + edge.height).toBeLessThanOrEqual(view.height);
  expect(edge.x).toBeGreaterThanOrEqual(0);
  expect(edge.y).toBeGreaterThanOrEqual(0);
  expect(problems).toEqual([]);
});

test('the float is moved and sized by the keyboard on its handle, and Home puts it back', async ({ page }) => {
  await pair(page);
  await showList(page);
  const f = await openTask(page, 'lib.nvim/alpha');
  const handle = f.getByRole('button', { name: 'Move or resize the window' });
  // The pointer goes to the corner of the window first: the click that opened the float left it where the float now
  // moves, and when the float moves under a resting pointer the browser sends a mouseover, on which the kit's popup
  // goes away although the focus is still on the handle (about every third run; the kit's task is
  // appkit/tooltip-bleibt-solange-der-fokus-da-ist).
  await page.mouse.move(0, 0);
  await handle.focus();
  const before = await box(f);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  const moved = await box(f);
  expect(Math.round(moved.x)).toBe(Math.round(before.x) - 16);
  expect(Math.round(moved.y)).toBe(Math.max(8, Math.round(before.y) - 16));
  await page.keyboard.press('Shift+ArrowLeft');
  const narrower = await box(f);
  expect(Math.round(narrower.width)).toBe(Math.round(moved.width) - 16);
  expect(Math.round(narrower.x)).toBe(Math.round(moved.x));
  expect((await kept(page))['task']?.w).toBe(Math.round(narrower.width));
  // Home: the place of a dialog again, nothing kept.
  await page.keyboard.press('Home');
  const back = await box(f);
  expect(Math.abs(back.x - before.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(back.width - before.width)).toBeLessThanOrEqual(1);
  expect((await kept(page))['task']).toBeUndefined();
  // The focus stayed in the float (the dialog keeps it). Escape closes the hint of the handle first (as everywhere on
  // the page), then the float.
  await expect(handle).toBeFocused();
  await expect(page.locator('#hint-tip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#hint-tip')).toBeHidden();
  await expect(f).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(f).toHaveCount(0);
});

test('board and views open a task in the float, the inbox keeps its panel for its keys', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Board', exact: true }).click();
  await expect(page.locator('.board')).toBeVisible();
  await expect(page.locator('main aside.detail')).toHaveCount(0);
  const card = page.locator('.card').first();
  await card.click();
  await expect(float(page)).toBeVisible();
  await expectAccessible(page, 'the float over the board');
  await page.keyboard.press('Escape');
  await expect(float(page)).toHaveCount(0);
  await expect(page.locator('.card[aria-current="true"]')).toHaveCount(1);
  // The selected card opens by its key too.
  await page.locator('main').focus();
  await page.keyboard.press('o');
  await expect(float(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(float(page)).toHaveCount(0);

  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Inbox', exact: true }).click();
  await expect(page.locator('main aside.detail')).toHaveCount(1);
});

test('the palette and the docs are floats too', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  const handle = palette.getByRole('button', { name: 'Move or resize the window' });
  await expect(handle).toBeVisible();
  // The box of the palette keeps the focus: the handle only comes first in the order.
  await expect(palette.getByRole('combobox').or(palette.getByRole('textbox')).first()).toBeFocused();
  await expectAccessible(page, 'the palette with its handle');
  await handle.focus();
  const before = await box(palette);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await box(palette)).x).toBeGreaterThan(before.x);
  expect((await kept(page))['palette']).toBeDefined();
  await page.keyboard.press('Home');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);

  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Releasing', exact: true }).click();
  const docs = page.getByRole('dialog', { name: 'Documentation' });
  await expect(docs).toBeVisible();
  await expect(docs.getByRole('button', { name: 'Move or resize the window' })).toBeVisible();
});

test('the other floats move too, each keeps its own place, and they have no violation', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.locator('main').focus();
  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await expect(capture).toBeVisible();
  const handle = capture.getByRole('button', { name: 'Move or resize the window' });
  await expect(handle).toBeVisible();
  await expectAccessible(page, 'the capture with its handle');
  const before = await box(capture);
  // The title of the dialog is a handle too.
  const title = await box(capture.getByRole('heading', { name: 'New task' }));
  await dragBy(page, { x: title.x + 20, y: title.y + title.height / 2 }, 60, 30);
  const after = await box(capture);
  expect(Math.abs(after.x - (before.x + 60))).toBeLessThanOrEqual(2);
  // A tall dialog goes down only as far as its lower edge stays in the window.
  const lowest = page.viewportSize()!.height - 8 - before.height;
  expect(Math.abs(after.y - Math.min(before.y + 30, lowest))).toBeLessThanOrEqual(2);
  const places = await kept(page);
  expect(places['capture']).toBeDefined();
  expect(places['task']).toBeUndefined();
  await page.keyboard.press('Escape');
  await expect(capture).toHaveCount(0);

  // The float of a task did not move with it.
  const f = await openTask(page, 'lib.nvim/alpha');
  const t = await box(f);
  const view = page.viewportSize()!;
  expect(Math.abs(t.x + t.width / 2 - view.width / 2)).toBeLessThanOrEqual(2);
});

test('the float speaks German too, and has no violation there', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tasks-desktop.lang', 'de'));
  await pair(page);
  await page.getByRole('menuitem', { name: /^Ansicht(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Liste', exact: true }).click();
  await page.locator('button.row', { hasText: 'lib.nvim/alpha' }).first().click();
  const f = page.getByRole('dialog', { name: 'Task' });
  await expect(f.locator('aside.detail .prose')).toBeVisible();
  await expect(f.getByRole('button', { name: 'Fenster verschieben oder Größe ändern' })).toBeVisible();
  await expect(f.getByRole('button', { name: 'In eigenem Fenster öffnen' })).toBeVisible();
  await expect(f.getByRole('button', { name: 'Schließen', exact: true })).toBeVisible();
  await expect(f.getByRole('button', { name: 'Erledigt', exact: true })).toBeVisible();
  await expect(f.getByLabel('Zusammenfassung', { exact: true })).toHaveJSProperty('tagName', 'TEXTAREA');
  await expectAccessible(page, 'the float in German');
});

test('on a phone the float fits the screen, a kept place too', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  // A place kept on a large screen.
  await page.addInitScript(() => {
    localStorage.setItem('tasks-desktop.floats', JSON.stringify({ task: { x: 900, y: 500, w: 1200, h: 900 } }));
  });
  // The list by its address, not by the menu: in a window this narrow the popup of View reaches past the right edge,
  // the click on its entry first scrolls the page sideways, Options comes to lie under the pointer that rests on View,
  // and the bar opens that menu instead (appkit-ui switches the open menu on hover). The entry is gone then and the
  // click waited for it to the end of the test (CI runs 43535423823 and 43636854784; 10 of 30 on a quiet machine).
  await pair(page, '/#view=list');
  await expect(page.locator('button.row').first()).toBeVisible();
  const f = await openTask(page, 'lib.nvim/alpha');
  const b = await box(f);
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(375);
  expect(b.y + b.height).toBeLessThanOrEqual(812);
  // Nothing of the page scrolls sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await expectAccessible(page, 'the float on a phone');
});

test('the detail: the title on a line of its own, a summary of several lines, Done large in the lower right corner', async ({ page }) => {
  const slug = `float-detail-e2e-${Date.now().toString(36)}`;
  const id = `lib.nvim/${slug}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  const title = 'A long title that has to be read whole in the detail, with many words in it, more than a narrow field shows';
  // A body long enough that the float scrolls: Done has to stay in its corner, not at the end of the text.
  const body = Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1} of the body.`).join('\n\n');
  writeFileSync(file, `---\ntitle: ${title}\nstatus: open\nkind: task\nsummary: First words\n---\n\n${body}\n`);
  try {
    const problems = await pair(page);
    await showList(page);
    await expect(page.locator('button.row', { hasText: id })).toHaveCount(1, { timeout: WRITE_BUDGET });
    const f = await openTask(page, id);

    // The title field takes the whole width of the fields, and shows all of the title.
    const fields = await box(f.getByRole('group', { name: 'Change', exact: true }));
    const titleField = f.getByLabel('Title', { exact: true });
    expect((await box(titleField)).width).toBeGreaterThan(fields.width * 0.95);
    await expect(titleField).toHaveValue(title);

    // The summary is a field of several lines, as wide as the title.
    const summary = f.getByLabel('Summary', { exact: true });
    expect(await summary.evaluate((el) => el.tagName)).toBe('TEXTAREA');
    const summaryBox = await box(summary);
    expect(summaryBox.height).toBeGreaterThan((await box(titleField)).height * 2);
    expect(summaryBox.width).toBeGreaterThan(fields.width * 0.95);
    // A line break becomes a space (the engine keeps one line), Enter writes.
    const written = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops', {
      timeout: WRITE_BUDGET,
    });
    await summary.fill('First line\nsecond line');
    await summary.press('Enter');
    await written;
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^summary: First line second line$/m);
    await expect(f.getByLabel('Summary', { exact: true })).toHaveValue('First line second line');
    // The focus stays in the summary (on the page, a letter would be a key of the page).
    await expect(f.getByLabel('Summary', { exact: true })).toBeEditable();
    await expect(f.getByLabel('Summary', { exact: true })).toBeFocused();
    // The toast of the change stands in the float (it is modal: one outside could not be reached), and its Undo works.
    const undone = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops', {
      timeout: WRITE_BUDGET,
    });
    await f.getByRole('button', { name: 'Undo', exact: true }).click();
    await undone;
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^summary: First words$/m);
    // The file can have it before the page: the field stays read-only until the write is through (CI, d0cffd1).
    await expect(f.getByLabel('Summary', { exact: true })).toHaveJSProperty('readOnly', false, { timeout: WRITE_BUDGET });
    await expect(f.getByLabel('Summary', { exact: true })).toHaveValue('First words', { timeout: WRITE_BUDGET });

    // Done: its name, larger than the buttons around it, in the lower right corner of the float.
    const done = f.getByRole('button', { name: 'Done', exact: true });
    await expect(done).toBeVisible();
    const d = await box(done);
    const close = await box(f.locator('button[data-close]'));
    expect(d.height).toBeGreaterThan(close.height * 1.3);
    expect(d.width).toBeGreaterThan(close.width * 1.5);
    const fb = await box(f);
    expect(fb.x + fb.width - (d.x + d.width)).toBeLessThan(40);
    expect(fb.y + fb.height - (d.y + d.height)).toBeLessThan(40);
    // It does not move while the task scrolls: the text is longer than the float, and at its top as at its end Done is
    // at the same place, and nothing of the text runs under it (it is outside the part that scrolls).
    const scroller = f.locator('.detail-body');
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 200)).toBe(true);
    for (const scroll of [0, 100_000]) {
      await scroller.evaluate((el, to) => (el.scrollTop = to), scroll);
      expect(await box(done)).toEqual(d);
      await expect(done).toBeInViewport();
      expect((await box(scroller)).y + (await box(scroller)).height).toBeLessThanOrEqual(d.y);
    }
    // With the focus on a button of the head the keys still scroll the task, and on paper nothing is cut off.
    await scroller.evaluate((el) => (el.scrollTop = 0));
    await f.locator('button[data-close]').focus();
    await page.keyboard.press('PageDown');
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await page.emulateMedia({ media: 'print' });
    expect(await scroller.evaluate((el) => getComputedStyle(el).overflowY)).toBe('visible');
    await page.emulateMedia({ media: 'screen' });
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expectAccessible(page, `the detail with Done in its corner (${theme})`);
    }
    await expectAccessible(page, 'the detail with Done in its corner');
    await done.click();
    await expect(page.getByRole('dialog', { name: 'Finish this task?' })).toBeVisible();
    await page.keyboard.press('Escape');
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});

test('after a write the focus is in the field the person is in: the one moved to meanwhile, the choice after Tab, the note', async ({ page }) => {
  test.setTimeout(60_000);
  const slug = `float-focus-e2e-${Date.now().toString(36)}`;
  const id = `lib.nvim/${slug}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Focus probe\nstatus: open\nkind: task\nsummary: First words\n---\n\nThe body.\n`);
  // Each write is held at the door of the hub until the test lets it through: what the person does meanwhile is done
  // while it is under way, however fast the engine is.
  let posts = 0;
  const waiting: (() => void)[] = [];
  await page.route('**/api/tasks/ops', async (route) => {
    posts += 1;
    await new Promise<void>((resolve) => waiting.push(resolve));
    await route.continue();
  });
  try {
    const problems = await pair(page);
    await showList(page);
    await expect(page.locator('button.row', { hasText: id })).toHaveCount(1, { timeout: WRITE_BUDGET });
    const f = await openTask(page, id);
    const title = f.getByLabel('Title', { exact: true });
    const summary = f.getByLabel('Summary', { exact: true });
    const status = f.locator('select[data-field="status"]');
    const note = f.locator('input[data-field="note"]');

    /** Start a write with `start`, do `meanwhile` while it is held, then let it through and wait until it has ended. */
    const write = async (start: () => Promise<void>, meanwhile: () => Promise<void> = async () => {}): Promise<void> => {
      const before = posts;
      const answered = page.waitForResponse(
        (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops',
        { timeout: WRITE_BUDGET },
      );
      await start();
      await expect.poll(() => posts).toBe(before + 1);
      await expect(title).toHaveJSProperty('readOnly', true);
      await meanwhile();
      waiting.shift()?.();
      await answered;
      await expect(title).toHaveJSProperty('readOnly', false, { timeout: WRITE_BUDGET });
    };

    // Enter in the title, and the person goes on into the summary while the write is under way: the summary keeps the
    // focus when the fields are drawn anew, not the title it was started in.
    await title.fill('Focus probe renamed');
    await write(
      () => title.press('Enter'),
      () => summary.click(),
    );
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^title: Focus probe renamed$/m);
    await expect(summary).toBeFocused();
    await expect(title).not.toBeFocused();

    // Tab writes the summary and goes on to the status, which is disabled while the write is under way: the status has
    // the focus when it has ended (on the page, a letter would be a key of the page).
    await summary.fill('Second words');
    await write(() => summary.press('Tab'));
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^summary: Second words$/m);
    await expect(status).toBeFocused();

    // Enter in the note: the line is read-only while the note is written (Enter again writes nothing), and keeps the
    // focus.
    await note.fill('A note held at the door');
    await write(
      () => note.press('Enter'),
      async () => {
        await expect(note).toHaveJSProperty('readOnly', true);
        await expect(note).toBeFocused();
        await note.press('Enter');
      },
    );
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('A note held at the door');
    await expect(note).toHaveValue('');
    await expect(note).toBeFocused();

    // The person leaves the field for the page while the write is under way: the focus is not taken back.
    await title.fill('Focus probe left');
    await write(
      () => title.press('Enter'),
      () => f.locator('aside.detail .task-title').click(),
    );
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^title: Focus probe left$/m);
    await page.waitForTimeout(300);
    await expect(title).not.toBeFocused();
    // The same when the focus goes to no control at all (the page itself).
    await title.fill('Focus probe gone');
    await write(
      () => title.press('Enter'),
      () => title.evaluate((el) => el.blur()),
    );
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^title: Focus probe gone$/m);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

    // One write each: the second Enter in the note was not one.
    expect(posts).toBe(5);
    expect(readFileSync(file, 'utf8').match(/A note held at the door/g)).toHaveLength(1);
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    for (const go of waiting.splice(0)) go();
    await page.unroute('**/api/tasks/ops');
    removeFile(file);
  }
});
