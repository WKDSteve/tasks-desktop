import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page, Route } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { aiDesktopDoubleIn } from './ai-desktop';
import { STATE } from './global';
import { ABNAHME_SLUG, HAND_KEYS_SLUG, HAND_SLUG, MIXED_SLUG, origin, pairingLink, pickedFolder, removeFile } from './hub';
import { chooseFromMenu, openExportMenu } from './menu';
import { logLines } from './lines';
import { closeOptions, openOptions, optionSwitch, setOption, toggleOption } from './options';
import { vaultPref } from './vault-prefs';

test.use({ locale: 'en-US' });

const state = (): { config: string; vault: string; token: string } =>
  JSON.parse(readFileSync(STATE, 'utf8')) as { config: string; vault: string; token: string };

/** What the page wrote to the console: an error or a warning is a finding. */
const consoleProblems = new WeakMap<Page, string[]>();

/** The tab holds the session, as it does after the link was followed. */
async function pair(page: Page): Promise<void> {
  await prepare(page);
  await page.addInitScript((token) => {
    sessionStorage.setItem('tasks-desktop.session', token);
  }, state().token);
  await page.goto('/');
  await expect(page.getByRole('menubar')).toBeVisible();
}

/** The link of `tasks-desktop link`, followed. Ten of these a minute at most. */
async function pairByLink(page: Page): Promise<void> {
  await prepare(page);
  await page.goto(pairingLink(state().config));
  await expect(page.getByRole('menubar')).toBeVisible();
}

async function prepare(page: Page): Promise<void> {
  const problems: string[] = [];
  consoleProblems.set(page, problems);
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
}


/** Choose a view in the menu bar (the labels are the page's own language); a float of a task is closed first. */
async function chooseView(page: Page, menu: string, item: string): Promise<void> {
  await closeFloat(page);
  await chooseFromMenu(page, menu, item);
}

async function showList(page: Page): Promise<void> {
  await chooseView(page, 'View', 'List');
  await expect(page.locator('button.row').first()).toBeVisible();
}

/**
 * Drag `source` onto `target` with real mouse steps: the card is read again when the button goes down (a board that has
 * just been redrawn has moved), and `place` picks the upper or lower half of a card.
 */
async function drag(
  page: Page,
  source: Locator,
  target: Locator,
  place: 'upper' | 'lower' | 'middle' = 'middle',
): Promise<void> {
  const from = (await source.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 - 30, from.y + from.height / 2 + 10, { steps: 4 });
  const to = (await target.boundingBox())!;
  const y = place === 'upper' ? to.y + 8 : place === 'lower' ? to.y + to.height - 8 : to.y + to.height / 2;
  await page.mouse.move(to.x + to.width / 2, y, { steps: 10 });
  await page.mouse.up();
}

/**
 * Make a task through the capture dialog; the key is pressed again until the dialog is there (the menu may hold the
 * focus). The new task opens in its float over the list; it is closed again unless `keep` asks for it.
 */
async function capture(page: Page, title: string, { keep = false }: { keep?: boolean } = {}): Promise<void> {
  await closeFloat(page);
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press('c');
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await dialog.getByLabel('Title').fill(title);
  await dialog.locator('select').first().selectOption('lib.nvim');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  // The dialog closes when the write is answered and the list read again. The hub gives the engine 5 s for a call,
  // and a write may first wait for the engine behind another call: on a busy runner that is more than the 5 s of an
  // expect (CI, a8827db).
  await expect(dialog).toHaveCount(0, { timeout: WRITE_BUDGET });
  await expect(taskFloat(page).locator('aside.detail .task-title')).toHaveText(title, { timeout: WRITE_BUDGET });
  if (!keep) await closeFloat(page);
}

/** How long a test waits for a write to be answered: the engine's 5 s for a call, and a call it may wait behind. */
const WRITE_BUDGET = 15_000;

/** The title field of the detail: it is held back only while a write is on its way. */
function detailTitle(page: Page): Locator {
  return page.locator('aside.detail').getByLabel('Title', { exact: true });
}

/**
 * No write of the page is on its way: every card of the board can be dragged again, and the fields of the detail can
 * be edited again (the title is held back only while a write is on its way, and so is the read of the list after its
 * answer). A key or a drag while a write is on its way is not sent (it is refused with a toast), and the board or the inbox may already show the
 * change before the answer is there (the hub's event of the changed file can come first; CI, 5da9dd1 and a098dff).
 * Without a card and without the title there is nothing that could tell, and the wait would pass at once: that is red.
 */
async function settled(page: Page): Promise<void> {
  const cards = page.locator('.card');
  const title = detailTitle(page);
  // The tab of the views says it on the open view (`aria-busy` while a write is on its way).
  const view = page.locator('section.open[aria-busy]');
  await expect(cards.or(title).or(view).first(), 'settled() needs a card, the title of the detail or an open view').toBeAttached();
  await expect(page.locator('.card:not([draggable="true"])')).toHaveCount(0, { timeout: WRITE_BUDGET });
  // The title is read-only while a write is on its way (it keeps the focus; the choices are disabled).
  await expect(title.and(page.locator(':disabled, [readonly]'))).toHaveCount(0, { timeout: WRITE_BUDGET });
  await expect(page.locator('section.open[aria-busy="true"]')).toHaveCount(0, { timeout: WRITE_BUDGET });
}

/** The answer of the next write the page sends (red after WRITE_BUDGET when none is sent or answered). */
function nextAnswer(page: Page): Promise<unknown> {
  const answer = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops',
    { timeout: WRITE_BUDGET },
  );
  // A step that fails before the answer is awaited must not leave a rejection nobody handles.
  answer.catch(() => undefined);
  return answer;
}

/**
 * Do a step that sends one write, and wait until it is answered and the page has read the list again: what the step
 * shows can be looked at with the 5 s of an `expect` after that, and the next key or drag is sent. Red when the step
 * sends no write.
 */
async function write(page: Page, step: () => Promise<unknown>): Promise<void> {
  const answer = nextAnswer(page);
  await step();
  await answer;
  await settled(page);
}

/** How late a write made slow on purpose reaches the engine: more than the 5 s an `expect` waits by default. */
const SLOW_WRITE = 6_000;

/**
 * The calls to `path` (a write: '/api/tasks/ops', a read of the list: '/api/tasks/snapshot') reach the engine `ms`
 * late, as on a busy runner: the hub's event of the changed file and the answer both come late. `times` calls, or
 * every call to the end of the test (an unroute would let a call that is being held go on at once).
 */
async function slow(page: Page, path: string, ms: number, times?: number): Promise<void> {
  const late = async (route: Route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    // A call still held when the test ends has nowhere to go; any other failure shows in the test's own waits.
    await route.continue().catch(() => undefined);
  };
  await page.route((url) => url.pathname === path, late, times === undefined ? {} : { times });
}

/**
 * Hold the answer of the next write until the returned function is called: the write reaches the engine (and the hub
 * tells of the changed file), only the page does not hear the answer yet. A test that never calls it is red at its
 * next wait for the answer (WRITE_BUDGET).
 */
async function holdNextWrite(page: Page): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    '**/api/tasks/ops',
    async (route) => {
      const answer = await route.fetch();
      await held;
      await route.fulfill({ response: answer });
    },
    { times: 1 },
  );
  return release;
}

/** The float a task opens in, over the list (and the overview, the plan). */
function taskFloat(page: Page): Locator {
  return page.locator('dialog.peek[open]');
}

/** A click opens the card of the board in the float: closed again, the card stays selected for the keys. */
async function selectCard(page: Page, card: Locator): Promise<void> {
  await card.click();
  await expect(taskFloat(page)).toHaveCount(1);
  await closeFloat(page);
}

/** Close the float of a task when one is open: the list behind it is not reached while it is. */
/**
 * Close the message of the last write (its × button) before a drag in the bottom left of the page: the message stands
 * there and would take the drop. In the month grid that is the day of the last row's Monday (2026-11-23 was today and
 * in that cell: the calendar tests ran red on that day only).
 */
async function closeToast(page: Page): Promise<void> {
  const toast = page.locator('.toast');
  await expect(async () => {
    if ((await toast.count()) > 0) await toast.getByRole('button', { name: 'Close' }).click({ timeout: 1000 });
    await expect(toast).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

async function closeFloat(page: Page): Promise<void> {
  const float = taskFloat(page);
  if ((await float.count()) === 0) return;
  // Its Close button, in whatever language the page speaks. A float that closes by itself meanwhile (its task was
  // finished) is closed too.
  await expect(async () => {
    if ((await float.count()) > 0) await float.locator('button[data-close]').click({ timeout: 1000 });
    await expect(float).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

async function open(page: Page, id: string): Promise<void> {
  await closeFloat(page);
  await page.locator('button.row', { hasText: id }).first().click();
  await expect(taskFloat(page)).toBeVisible();
  // The detail of THIS task, read: the id is there and the reading is over.
  await expect(page.locator('aside.detail .id')).toHaveText(id);
  await expect(page.locator('aside.detail .muted', { hasText: /Reading the task/ })).toHaveCount(0);
  await expect(page.locator('aside.detail .prose, aside.detail pre.body')).toBeVisible();
}

test('an unpaired page says how to pair, and has no violation', async ({ page }) => {
  await watchViolations(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /not paired/i })).toBeVisible();
  await expect(page.getByText('tasks-desktop open')).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test('the link pairs the tab, the code leaves the address bar, the list is there', async ({ page }) => {
  await pairByLink(page);
  // No code is left in the address; what is there is the place of the page.
  expect(page.url()).not.toContain('pair');
  await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#view=[a-z]+$/);
  await showList(page);
  const rows = await page.locator('button.row').count();
  // The fixture's 14 tasks and the hostile ones added by the test.
  expect(rows).toBeGreaterThanOrEqual(19);
  expect(await violations(page)).toEqual([]);
});

test('a link pasted into the tab that is open pairs it without a reload', async ({ page }) => {
  await watchViolations(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /not paired/i })).toBeVisible();
  const code = pairingLink(state().config).split('#pair=')[1] ?? '';
  // Pasting a link that differs from the address only in the fragment changes the hash and does not reload.
  await page.evaluate((c) => {
    window.location.hash = `#pair=${c}`;
  }, code);
  await showList(page);
  // The code left the address; what is there now is the place of the page.
  expect(await page.evaluate(() => location.hash)).toBe('#view=list');
  await expect(page.getByRole('heading', { name: /not paired/i })).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
});

test('a link with a place pasted into the paired tab goes to that place', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const code = pairingLink(state().config).split('#pair=')[1] ?? '';
  // The link of the hub with a view behind its code, in the tab that is open: only the fragment changes.
  await page.evaluate((c) => {
    window.location.hash = `#pair=${c}&view=tree`;
  }, code);
  await expect(page.locator('section.card.tree')).toBeVisible();
  // The code left the address, the place the link named is what it says now.
  await expect(page).toHaveURL(/#view=tree$/);
  expect(await violations(page)).toEqual([]);
});

test('a code that is refused is said so, with the way out', async ({ page }) => {
  await watchViolations(page);
  await page.goto(`/#pair=${'ab'.repeat(16)}`);
  await expect(page.getByRole('heading', { name: /not paired/i })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: /not accepted/i })).toBeVisible();
  await expect(page.getByText('tasks-desktop open')).toBeVisible();
  await expectAccessible(page, 'the refused pairing page');
  expect(await violations(page)).toEqual([]);
});

test('a hub that stays at its limit for pairing is said so, not that the code was used up', async ({ page }) => {
  await watchViolations(page);
  let trades = 0;
  await page.route('**/auth/exchange', (route) => {
    trades += 1;
    return route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"too_many_attempts"}' });
  });
  await page.goto(`/#pair=${'ab'.repeat(16)}`);
  // Three tries more, three seconds apart.
  await expect(page.getByRole('alert').filter({ hasText: /too many pairing attempts/i })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('alert').filter({ hasText: /not accepted/i })).toHaveCount(0);
  await expect(page.getByText('tasks-desktop open')).toBeVisible();
  expect(trades).toBe(4);
  await expectAccessible(page, 'the pairing page at the limit');
  expect(await violations(page)).toEqual([]);
});

test('the browser enforces Trusted Types and no inline or eval script', async ({ page }) => {
  await pair(page);
  const result = await page.evaluate(() => {
    const out: Record<string, string> = {};
    const attempt = (name: string, fn: () => unknown) => {
      try {
        fn();
        out[name] = 'allowed';
      } catch (e) {
        out[name] = e instanceof Error ? e.name : 'threw';
      }
    };
    out['trustedTypes'] = typeof (window as unknown as { trustedTypes?: unknown }).trustedTypes;
    attempt('innerHTML', () => {
      document.body.innerHTML = 'x';
    });
    attempt('insertAdjacentHTML', () => document.body.insertAdjacentHTML('beforeend', '<b>x</b>'));
    attempt('document.write', () => document.write('x'));
    attempt('script src', () => {
      (document.createElement('script') as unknown as { src: string }).src = '/assets/x.js';
    });
    return out;
  });
  expect(result['trustedTypes']).toBe('object');
  for (const sink of ['innerHTML', 'insertAdjacentHTML', 'document.write', 'script src']) {
    expect(result[sink], sink).toBe('TypeError');
  }
  // Script a test runner puts in by the debugging protocol is exempt from the
  // policy (so `eval` cannot be probed from here: the header without
  // `unsafe-eval` is held by the hub's tests). What is put in as an element is
  // not exempt:
  await page
    .addScriptTag({ content: 'window.__inline = 1' })
    .catch(() => undefined);
  expect(
    await page.evaluate(() => (window as unknown as { __inline?: number }).__inline),
  ).toBeUndefined();
});

/**
 * `g v` opens the tab of the views; pressed again until it is there (right after the pairing the page may not take
 * the keys yet, as `capture` knows).
 */
async function openViewsByKey(page: Page, ready: Locator): Promise<void> {
  await expect(async () => {
    if (!(await ready.isVisible())) {
      await page.locator('main').focus();
      await page.keyboard.press('g');
      await page.keyboard.press('v');
    }
    await expect(ready).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
}

/** The file of the saved view titled `title` in `area` of the test vault, or null when there is none. */
function viewFile(area: string, title: string): string | null {
  const dir = join(state().vault, area, 'ROADMAP', 'views');
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    const text = readFileSync(join(dir, name), 'utf8');
    if (text.includes(`title: ${title}\n`) || text.includes(`title: "${title}"`)) return join(dir, name);
  }
  return null;
}

test('a saved view is made in the tab of the views, kept as a file of the vault, there after a reload; renamed, deleted and back with undo', async ({ page }) => {
  await pair(page);
  // `g v` opens the tab (the keys of the page, not a field).
  const make = page.getByRole('button', { name: 'New view' });
  await openViewsByKey(page, make);
  await expect(make).toBeEnabled();
  await make.click();
  const form = page.getByRole('form', { name: 'New view' });
  await form.getByLabel('Name').fill('E2e view v001');
  await form.getByLabel('Kept in area').selectOption('lib.nvim');
  await form.getByLabel('Group by').selectOption({ label: 'Priority' });
  // The form shows what is being made: the name, where it is kept, how it groups and what it shows.
  const preview = form.locator('dl.preview');
  await expect(preview).toContainText('E2e view v001');
  await expect(preview).toContainText('lib.nvim');
  await expect(preview).toContainText('Priority, Columns');
  await expect(preview).toContainText('every open task');
  await form.getByLabel('Show as').selectOption({ label: 'List' });
  await expect(preview).toContainText('Priority, List');
  await form.getByLabel('Show as').selectOption({ label: 'Columns' });
  await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
  // The file is the engine's: in the area chosen, grouped by the field chosen.
  await expect.poll(() => viewFile('lib.nvim', 'E2e view v001'), { timeout: WRITE_BUDGET }).not.toBeNull();
  const file = viewFile('lib.nvim', 'E2e view v001')!;
  expect(readFileSync(file, 'utf8')).toContain('group_by: prio');
  const open = page.getByRole('region', { name: 'E2e view v001' });
  // The groups are the engine's values of the field: the tasks of the fixture have priority 2.
  await expect(open.locator('section[data-group="2"]')).toBeVisible();
  await expectAccessible(page, 'the tab of the views');

  // Read again from the vault after a reload: the page opens on the tab and the view.
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Saved view', exact: true })).toHaveValue(/^lib\.nvim\//);
  await expect(page.getByRole('region', { name: 'E2e view v001' })).toBeVisible();

  // A name being typed is kept when the views are read again (here after another change of the view).
  const region = page.getByRole('region', { name: 'E2e view v001' });
  await region.getByLabel('Name').fill('E2e view v001 typed');
  const shown = nextAnswer(page);
  await region.getByLabel('Show as').selectOption({ label: 'List' });
  await shown;
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('display: list');
  await expect(region.getByRole('button', { name: /^P2/ })).toBeVisible();
  await expect(region.getByLabel('Name')).toHaveValue('E2e view v001 typed');

  // A name that is empty is refused where it was typed, not also in the form of a new view.
  await page.getByRole('button', { name: 'New view' }).click();
  await region.getByLabel('Name').fill('   ');
  await page.getByRole('button', { name: 'Rename' }).click();
  // At the field, with the focus on it (form-errors-rest.spec.ts has the form of a new view).
  await expect(region.getByLabel('Name')).toHaveAttribute('aria-invalid', 'true');
  await expect(region.getByLabel('Name')).toBeFocused();
  await expect(page.locator('#views-rename-error')).toHaveText('Enter a name.');
  await expect(page.getByRole('form', { name: 'New view' }).getByLabel('Name')).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Renamed: the same file, the new title.
  const renamed = nextAnswer(page);
  await page.getByRole('region', { name: 'E2e view v001' }).getByLabel('Name').fill('E2e view v001 renamed');
  await page.getByRole('button', { name: 'Rename' }).click();
  await renamed;
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('E2e view v001 renamed');

  // Deleted, and back with undo (the engine's inverse, the view as it was).
  const gone = nextAnswer(page);
  await page.getByRole('button', { name: 'Delete view' }).click();
  await gone;
  await expect.poll(() => existsSync(file), { timeout: WRITE_BUDGET }).toBe(false);
  await expect(page.getByRole('region', { name: 'E2e view v001 renamed' })).toHaveCount(0);
  const back = nextAnswer(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await back;
  await expect.poll(() => existsSync(file), { timeout: WRITE_BUDGET }).toBe(true);
  await expect(page.getByRole('region', { name: 'E2e view v001 renamed' })).toBeVisible();
  // Leave the vault as the other tests know it.
  const cleaned = nextAnswer(page);
  await page.getByRole('button', { name: 'Delete view' }).click();
  await cleaned;
  await expect.poll(() => existsSync(file), { timeout: WRITE_BUDGET }).toBe(false);
});

test('a task moved between the groups of a view writes the field: by key first, a refused one leaves the file, one drag with the mouse', async ({ page }) => {
  await pair(page);
  await showList(page);
  await capture(page, 'E2e drag v001 one');
  await capture(page, 'E2e drag v001 two');
  // The view takes the filter of the list: just these two tasks.
  await page.getByRole('searchbox', { name: /search/i }).first().fill('E2e drag v001');
  await expect(page.locator('.rows .line')).toHaveCount(2);
  const make = page.getByRole('button', { name: 'New view' });
  await openViewsByKey(page, make);
  await expect(make).toBeEnabled();
  await make.click();
  const form = page.getByRole('form', { name: 'New view' });
  await form.getByLabel('Name').fill('E2e drag view v001');
  await form.getByLabel('Kept in area').selectOption('lib.nvim');
  await form.getByLabel('Group by').selectOption({ label: 'Tags' });
  await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
  const open = page.getByRole('region', { name: 'E2e drag view v001' });
  const tasks = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const one = join(tasks, 'e2e-drag-v001-one.md');
  const two = join(tasks, 'e2e-drag-v001-two.md');
  const card = (group: string, id: string) => open.locator(`section[data-group="${group}"] [data-view-item="lib.nvim/${id}"]`);
  // Nothing is on its way when the button of a new view can be pressed again.
  // The groups are the engine's tags of the open tasks (other tests add some), the group of none last: read their order.
  const order = await open.locator('section[data-group]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['group'] ?? ''));
  expect(order.at(-1)).toBe('');
  expect(order.length).toBeGreaterThanOrEqual(4);
  const [first, second] = [order.at(-2)!, order.at(-3)!];
  const live = open.locator('p[aria-live="polite"]');

  // The keys first: Shift+h moves the card to the group before.
  await card('', 'e2e-drag-v001-one').focus();
  await write(page, () => page.keyboard.press('Shift+h'));
  await expect.poll(() => readFileSync(one, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`tags: [${first}]`);
  await expect(card(first, 'e2e-drag-v001-one')).toBeFocused();
  await expect(live).toHaveText(`E2e drag v001 one: now in ${first}`);

  // From one tag to another: the tag it leaves goes, the one it enters comes.
  await write(page, () => page.keyboard.press('Shift+h'));
  await expect.poll(() => readFileSync(one, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`tags: [${second}]`);
  await expect(live).toHaveText(`E2e drag v001 one: now in ${second}`);

  // Refused: the file changes after the page showed it, so the engine refuses the move and the file keeps its tag;
  // nothing is announced as moved.
  await page.route('**/api/tasks/ops', async (route) => {
    writeFileSync(one, readFileSync(one, 'utf8') + '\nChanged by someone else.\n');
    await route.continue();
  });
  await card(second, 'e2e-drag-v001-one').focus();
  await write(page, () => page.keyboard.press('Shift+h'));
  await page.unroute('**/api/tasks/ops');
  await expect(page.getByRole('alert').getByText(/changed/i)).toBeVisible();
  expect(readFileSync(one, 'utf8')).toContain(`tags: [${second}]`);
  expect(readFileSync(one, 'utf8')).toContain('Changed by someone else.');
  await expect(live).toHaveText(`E2e drag v001 one: now in ${second}`);
  // At once the same card again: the hub read the changed file before it answered the refusal, so the list the page
  // read after it holds the new version and this move goes through (it was refused the same way before).
  await card(second, 'e2e-drag-v001-one').focus();
  await write(page, () => page.keyboard.press('Shift+l'));
  await expect.poll(() => readFileSync(one, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`tags: [${first}]`);
  await expect(live).toHaveText(`E2e drag v001 one: now in ${first}`);

  // One drag with the mouse: the second task onto the group next to the group of none.
  await write(page, () =>
    drag(page, open.locator('section[data-group=""] li[data-item="lib.nvim/e2e-drag-v001-two"]'), open.locator(`section[data-group="${first}"]`)),
  );
  await expect.poll(() => readFileSync(two, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`tags: [${first}]`);
  await expectAccessible(page, 'a view grouped by tags');

  // A copy by key, the keyboard's Ctrl and drag (WCAG 2.5.7): Shift+Alt+h adds the tag of the group before and keeps the
  // one it leaves; the card is then in both groups, and undo takes the copy back.
  await card(first, 'e2e-drag-v001-two').focus();
  await write(page, () => page.keyboard.press('Shift+Alt+h'));
  const tagsOfTwo = () => (readFileSync(two, 'utf8').match(/^tags: \[(.*)\]$/m)?.[1] ?? '').split(', ').sort();
  await expect.poll(tagsOfTwo, { timeout: WRITE_BUDGET }).toEqual([first, second].sort());
  await expect(live).toHaveText(`E2e drag v001 two: also in ${second}`);
  await expect(card(second, 'e2e-drag-v001-two')).toBeFocused();
  await expect(card(first, 'e2e-drag-v001-two')).toBeVisible();
  await expectAccessible(page, 'a tag copied by key in a view');
  await write(page, () => page.getByRole('button', { name: 'Undo' }).click());
  await expect.poll(tagsOfTwo, { timeout: WRITE_BUDGET }).toEqual([first]);

  // The menu of a group by key: Shift+F10 on a card opens the menu of its group (the heading of a column takes no focus).
  await card(first, 'e2e-drag-v001-two').focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu', { name: 'Context menu' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card(first, 'e2e-drag-v001-two')).toBeFocused();

  // Leave the vault as the other tests know it: the view goes (the two tasks have names no other test uses).
  const gone = nextAnswer(page);
  await page.getByRole('button', { name: 'Delete view' }).click();
  await gone;
});

test('the context menu opens a selection as a view to try: by key from a row, Escape gives the focus back, a group by the mouse, saved only when asked', async ({ page }) => {
  await pair(page);
  await showList(page);
  const viewsDir = join(state().vault, 'lib.nvim', 'ROADMAP', 'views');
  const files = () => (existsSync(viewsDir) ? readdirSync(viewsDir).length : 0);
  const before = files();
  const row = page.locator('button.row').filter({ has: page.locator('.id', { hasText: /^lib\.nvim\/alpha$/ }) });
  const menu = page.getByRole('menu', { name: 'Context menu' });

  // By key: Shift+F10 on the row opens the menu with the focus on its first entry; Escape closes it and gives the
  // focus back to the row.
  await row.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Show in the list' })).toBeFocused();
  await expectAccessible(page, 'the context menu');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Open in a new tab' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Copy the id' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(row).toBeFocused();

  // An entry by key: the area of the task as a list, a view to try - shown on the tab, no file written.
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.keyboard.press('l');
  await expect(menu.getByRole('menuitem', { name: 'List', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const tried = page.getByRole('region', { name: 'lib.nvim', exact: true });
  await expect(tried).toBeVisible();
  // The menu and its row are gone: the focus is on the view that was opened.
  await expect(tried.getByRole('heading', { name: 'lib.nvim', level: 2 })).toBeFocused();
  await expect(tried.getByText('Not saved')).toBeVisible();
  await expect(tried.locator('[data-view-item="lib.nvim/alpha"]')).toBeVisible();
  await expect(tried.locator('[data-view-item^="cascade.nvim/"]')).toHaveCount(0);
  expect(files()).toBe(before);

  // A group by the mouse: the right click on the heading of a group opens the same view narrowed to the group.
  await tried.locator('section[data-group="open"] h3 button').click({ button: 'right' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Columns' }).click();
  const narrowed = page.getByRole('region', { name: 'lib.nvim: open', exact: true });
  await expect(narrowed).toBeVisible();
  await expect(narrowed.locator('section[data-group="open"]')).toBeVisible();
  await expect(narrowed.locator('section[data-group="doing"] [data-view-item]')).toHaveCount(0);
  expect(files()).toBe(before);

  // Saved only when asked: the form of a new view takes its name, field and selection.
  await narrowed.getByRole('button', { name: 'Save as view' }).click();
  const form = page.getByRole('form', { name: 'New view' });
  await expect(form.getByLabel('Name')).toHaveValue('lib.nvim: open');
  await form.getByLabel('Kept in area').selectOption('lib.nvim');
  await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
  await expect.poll(files, { timeout: WRITE_BUDGET }).toBe(before + 1);
  const file = viewFile('lib.nvim', 'lib.nvim: open')!;
  expect(readFileSync(file, 'utf8')).toMatch(/sel_statuses: \[open\]/);
  expect(readFileSync(file, 'utf8')).toMatch(/sel_areas: \[lib\.nvim\]/);
  await expect(page.getByRole('region', { name: 'lib.nvim: open', exact: true }).getByText('Not saved')).toHaveCount(0);
  // Leave the vault as the other tests know it.
  const gone = nextAnswer(page);
  await page.getByRole('button', { name: 'Delete view' }).click();
  await gone;
  await expect.poll(files, { timeout: WRITE_BUDGET }).toBe(before);

  // The plan chosen in the Plan view: the menu opens on the choice, Tab closes it and goes on from the choice, Escape
  // gives the focus back to the choice (not to the label around it).
  await chooseView(page, 'View', 'Plan');
  const choice = page.getByRole('combobox', { name: 'Plan' });
  await choice.selectOption({ index: 1 });
  await choice.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(choice).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(menu).toHaveCount(0);
  await expect(choice).not.toBeFocused();
});

test('a view as a matrix: the count of a cell is its tasks, a click opens it, a card moves by key and by drag, both fields in one write', async ({ page }) => {
  await pair(page);
  await showList(page);
  await capture(page, 'Viewgrid v001 one');
  await capture(page, 'Viewgrid v001 two');
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Viewgrid v001');
  await expect(page.locator('.rows .line')).toHaveCount(2);
  const make = page.getByRole('button', { name: 'New view' });
  await openViewsByKey(page, make);
  await make.click();
  const form = page.getByRole('form', { name: 'New view' });
  await form.getByLabel('Name').fill('E2e matrix view v001');
  await form.getByLabel('Kept in area').selectOption('lib.nvim');
  await form.getByLabel('Group by').selectOption({ label: 'Status' });
  await form.getByLabel('Show as').selectOption({ label: 'Matrix' });
  await form.getByLabel('Rows').selectOption({ label: 'Priority' });
  await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
  const file = viewFile('lib.nvim', 'E2e matrix view v001')!;
  expect(readFileSync(file, 'utf8')).toMatch(/display: matrix/);
  expect(readFileSync(file, 'utf8')).toMatch(/group_by2: prio/);
  const open = page.getByRole('region', { name: 'E2e matrix view v001', exact: true });
  const tasks = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const one = join(tasks, 'viewgrid-v001-one.md');
  const two = join(tasks, 'viewgrid-v001-two.md');

  // The two new tasks are open and have no priority: their cell counts two, and the click shows them.
  const cell = open.getByRole('button', { name: 'not set · open: 2 tasks, show them' });
  await expect(cell).toBeVisible();
  await cell.click();
  // One name for the matrix: its box, not a second one on its table.
  await expect(open.getByRole('region', { name: 'Matrix of E2e matrix view v001', exact: true })).toHaveCount(1);
  expect(await open.locator('table').getAttribute('aria-label')).toBeNull();
  const list = open.getByRole('region', { name: 'not set · open', exact: true });
  await expect(list.locator('[data-matrix-item]')).toHaveCount(2);
  await expectAccessible(page, 'a view as a matrix');

  // The columns are the engine's open statuses: the one right of open is where Shift+l goes.
  const headers = (await open.locator('thead th').allInnerTexts()).slice(1);
  const right = headers[headers.indexOf('open') + 1]!;
  expect(right).toBeTruthy();

  // The keys first: Shift+k a row up (none is the last row, 3 the one above), Shift+l a column to the right.
  await list.locator('[data-matrix-item="lib.nvim/viewgrid-v001-one"]').focus();
  await write(page, () => page.keyboard.press('Shift+k'));
  await expect.poll(() => readFileSync(one, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^prio: 3$/m);
  // The opened cell follows the card, and so does the focus.
  await expect(open.locator('[data-matrix-item="lib.nvim/viewgrid-v001-one"]')).toBeFocused();
  await write(page, () => page.keyboard.press('Shift+l'));
  await expect.poll(() => readFileSync(one, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(new RegExp(`^status: ${right}$`, 'm'));
  expect(readFileSync(one, 'utf8')).toMatch(/^prio: 3$/m);

  // One drag with the mouse: the other card onto the cell of priority 1 and the status right of open - both fields.
  await open.getByRole('button', { name: 'not set · open: 1 task, show it' }).click();
  await write(page, () =>
    drag(
      page,
      open.locator('li:has([data-matrix-item="lib.nvim/viewgrid-v001-two"])'),
      open.locator(`td[data-cell='${JSON.stringify(['1', right])}']`),
    ),
  );
  await expect.poll(() => readFileSync(two, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^prio: 1$/m);
  expect(readFileSync(two, 'utf8')).toMatch(new RegExp(`^status: ${right}$`, 'm'));

  // Leave the vault as the other tests know it: the view goes (the two tasks have names no other test uses).
  const gone = nextAnswer(page);
  await page.getByRole('button', { name: 'Delete view' }).click();
  await gone;
});

test('the board is the built-in view of the views: g b shows it in their bar, it has no delete, a view made there is shown, the choice goes back', async ({ page }) => {
  // A file in the folder of the views that is no view: the views tab names it, the board does not.
  const broken = join(state().vault, 'lib.nvim', 'ROADMAP', 'views', 'broken-e2e-builtin.md');
  mkdirSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'views'), { recursive: true });
  writeFileSync(broken, 'no frontmatter, no view\n');
  await pair(page);
  const choice = page.getByRole('combobox', { name: 'Saved view', exact: true });
  const problems = page.getByText(/Files that are no view/);

  // No view saved yet: the choice says nothing is chosen, so the board is a choice that changes something.
  const make = page.getByRole('button', { name: 'New view' });
  await openViewsByKey(page, make);
  await expect(problems).toBeVisible();
  await expect(choice).toHaveValue('');
  await choice.selectOption('@board');
  await expect(page.getByRole('group', { name: 'Board' })).toBeVisible();
  await expect(problems).toHaveCount(0);
  removeFile(broken);
  // g b: the board, inside the bar of the views, chosen as the built-in view.
  await expect(async () => {
    await page.locator('main').focus();
    await page.keyboard.press('g');
    await page.keyboard.press('b');
    await expect(page.getByRole('group', { name: 'Board' })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await expect(choice).toHaveValue('@board');
  await expect(page.getByRole('button', { name: 'Delete view' })).toHaveCount(0);
  await expectAccessible(page, 'the board in the bar of the views');

  // A view made from there is shown (the board is left), and the choice brings the board back.
  await page.getByRole('button', { name: 'New view' }).click();
  const form = page.getByRole('form', { name: 'New view' });
  await form.getByLabel('Name').fill('E2e builtin v001');
  await form.getByLabel('Kept in area').selectOption('lib.nvim');
  await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
  await expect(page.getByRole('region', { name: 'E2e builtin v001', exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Board' })).toHaveCount(0);
  await choice.selectOption('@board');
  await expect(page.getByRole('group', { name: 'Board' })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: 'Board', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Board', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  // Leave the vault as the other tests know it.
  await choice.selectOption({ label: 'E2e builtin v001' });
  await expect(page.getByRole('region', { name: 'E2e builtin v001', exact: true })).toBeVisible();
  const gone = nextAnswer(page);
  await page.getByRole('button', { name: 'Delete view' }).click();
  await gone;
  await expect.poll(() => viewFile('lib.nvim', 'E2e builtin v001'), { timeout: WRITE_BUDGET }).toBeNull();
});

test('a view by area: a card moved to another area is a question to the engine first, giving up leaves the file, the confirmation moves it', async ({ page }) => {
  const from = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'areaview-v001.md');
  writeFileSync(from, `---\ntitle: Areaview v001\nstatus: open\nkind: task\n---\n\nTo be moved to another area in a view.\n`);
  await pair(page);
  await showList(page);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Areaview v001');
  await expect(page.locator('.rows .line')).toHaveCount(1);
  const make = page.getByRole('button', { name: 'New view' });
  await openViewsByKey(page, make);
  await make.click();
  const form = page.getByRole('form', { name: 'New view' });
  await form.getByLabel('Name').fill('Areaview view v001');
  await form.getByLabel('Kept in area').selectOption('lib.nvim');
  await form.getByLabel('Group by').selectOption({ label: 'Area' });
  await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
  const open = page.getByRole('region', { name: 'Areaview view v001', exact: true });
  const card = (area: string) => open.locator(`section[data-group="${area}"] [data-view-item="${area}/areaview-v001"]`);
  await expect(card('lib.nvim')).toBeVisible();
  // The area to the right of lib.nvim, as the engine orders the areas.
  const order = await open.locator('section[data-group]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['group'] ?? ''));
  const to = order[order.indexOf('lib.nvim') + 1]!;
  expect(to).toBeTruthy();
  const moved = join(state().vault, to, 'ROADMAP', 'tasks', 'areaview-v001.md');
  removeFile(moved);

  // By key: Shift+l asks the engine (a dry run), the dialog says what the move does; giving up leaves the file.
  await card('lib.nvim').focus();
  await page.keyboard.press('Shift+l');
  const dialog = page.getByRole('dialog', { name: `Move to ${to}?` });
  await expect(dialog).toBeVisible();
  await expectAccessible(page, 'the move of a card of a view to another area');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(existsSync(from)).toBe(true);
  expect(existsSync(moved)).toBe(false);
  // The dialog gives the focus back to the card it was opened from.
  await expect(card('lib.nvim')).toBeFocused();

  // Again, and confirmed: the file is moved to the area, the card is in its group, with the focus and said.
  await page.keyboard.press('Shift+l');
  await expect(dialog).toBeVisible();
  await write(page, () => dialog.getByRole('button', { name: new RegExp(`${to.replace('.', '\\.')}/areaview-v001`) }).click());
  await expect.poll(() => existsSync(moved), { timeout: WRITE_BUDGET }).toBe(true);
  expect(existsSync(from)).toBe(false);
  await expect(card(to)).toBeFocused();
  await expect(open.locator('p[aria-live="polite"]')).toHaveText(`Areaview v001: now in ${to}`);

  // Leave the vault as the other tests know it.
  const gone = nextAnswer(page);
  await page.getByRole('button', { name: 'Delete view' }).click();
  await gone;
  removeFile(moved);
});

test('the board says why it cannot make a view when the engine names no fields', async ({ page }) => {
  // The engine does not answer the fields: the button of a new view stays greyed out, and the board says why.
  await page.route('**/api/tasks/groupings', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'engine_busy', message: 'busy' }) }),
  );
  await pair(page);
  await expect(async () => {
    await page.locator('main').focus();
    await page.keyboard.press('g');
    await page.keyboard.press('b');
    await expect(page.getByRole('group', { name: 'Board' })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await expect(page.getByRole('button', { name: 'New view' })).toBeDisabled();
  await expect(page.getByRole('alert').filter({ hasText: 'The engine did not name the fields to group by.' })).toBeVisible();
});

test('the ranges of the fields are asked of the hub once, and the property form offers the ones the engine names', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/tasks/enums') asked.push(r.url());
  });
  await pair(page);
  await showList(page);
  await open(page, 'lib.nvim/alpha');
  const kind = page.locator('aside.detail').getByLabel('Kind');
  await expect(kind).toBeVisible();
  // The engine names these five (its hello.enums); the page has no list of its own to disagree with.
  await expect(kind.locator('option')).toHaveText(['(none)', 'feature', 'task', 'bug', 'idea', 'research']);
  expect(asked).toHaveLength(1);
});

test('hostile titles and bodies run nothing and become text', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  await pair(page);
  await showList(page);

  // Titles with markup are rows of text.
  const row = page.locator('button.row', { hasText: 'xss-title-img' });
  await expect(row.locator('.title')).toContainText('<img src=x onerror=window.__xss=1>');
  await expect(page.locator('button.row img, button.row svg')).toHaveCount(0);

  for (const id of ['xss-title-img', 'xss-title-svg', 'xss-body-html', 'xss-body-links']) {
    await open(page, `lib.nvim/${id}`);
    await expect(page.locator('aside.detail pre, aside.detail .prose')).toBeVisible();
    // No element of the attacker's making anywhere in the page.
    await expect(
      page.locator('main script, main img, main iframe, main object, main embed, main svg'),
    ).toHaveCount(0);
  }

  // The links of the body: only what is allowed, with a safe rel.
  const hrefs = await page
    .locator('aside.detail .prose a')
    .evaluateAll((as) => as.map((a) => [a.getAttribute('href'), a.getAttribute('rel')]));
  expect(hrefs).toEqual([['https://example.org/page', 'noopener noreferrer nofollow']]);

  expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();
  expect(dialogs).toEqual([]);
  expect(requested.filter((u) => u.includes('tracker.invalid'))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('characters that hide or reverse text are shown', async ({ page }) => {
  await pair(page);
  await showList(page);
  await open(page, 'lib.nvim/bidi-title');
  await expect(page.locator('aside.detail .task-title')).toContainText('⟦U+202E⟧');
  await expect(page.locator('aside.detail')).toContainText('⟦U+200B⟧');
  await expect(page.locator('aside.detail .warn')).toBeVisible();
  // The ASCII id stays readable.
  await expect(page.locator('aside.detail .id')).toHaveText('lib.nvim/bidi-title');
});

test('the page writes nothing to the console, in any view', async ({ page }) => {
  await pair(page);
  await expect(page.getByText('Next task')).toBeVisible();
  await showList(page);
  for (const id of [
    'lib.nvim/alpha',
    'lib.nvim/xss-body-html',
    'lib.nvim/xss-body-more',
    'lib.nvim/xss-frontmatter',
    'lib.nvim/wide-content',
  ]) {
    await open(page, id);
  }
  await chooseView(page, 'View', 'Today');
  await chooseView(page, 'View', 'List');
  expect(consoleProblems.get(page)).toEqual([]);
});

test('markup in titles, bodies and fields stays text, in every field', async ({ page }) => {
  await pair(page);
  await showList(page);
  for (const id of ['xss-body-more', 'xss-frontmatter']) {
    await open(page, `lib.nvim/${id}`);
    await expect(page.locator('main script, main img, main iframe, main form, main style')).toHaveCount(
      0,
    );
  }
  // The fields are text of the detail, not elements.
  await open(page, 'lib.nvim/xss-frontmatter');
  await expect(page.locator('aside.detail')).toContainText('<img src=x onerror=window.__xss=19>');
  const hrefs = await page
    .locator('aside.detail a')
    .evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  expect(hrefs).toEqual([]);
  await open(page, 'lib.nvim/xss-body-more');
  const links = await page
    .locator('aside.detail .prose a')
    .evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  expect(links).toEqual(['https://example.org/auto']);
  expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();
  expect(await violations(page)).toEqual([]);
});

test('the rows come in frames and j keeps the selected row in view', async ({ page }) => {
  await pair(page);
  await showList(page);
  const total = Number(
    ((await page.locator('.count').innerText()).match(/of (\d+)/) ?? [])[1] ?? 0,
  );
  // Every row is there a moment after the first ones.
  await expect.poll(() => page.locator('button.row').count()).toBe(total);

  // A long way down with the key, the selected row is on the screen.
  for (let i = 0; i < 17; i++) await page.keyboard.press('j');
  const selected = page.locator('button.row[aria-current="true"]');
  await expect(selected).toBeVisible();
  const inView = await selected.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const rows = el.closest('.rows')?.getBoundingClientRect();
    return !!rows && box.top >= rows.top - 1 && box.bottom <= rows.bottom + 1;
  });
  expect(inView).toBe(true);
  // The view is remembered: a reload opens on the list.
  await page.reload();
  await expect(page.locator('button.row').first()).toBeVisible();
});

test('a word that is only in the text of a task finds the task, with the place', async ({
  page,
}) => {
  await pair(page);
  await showList(page);
  await page.getByPlaceholder('Search id and title').fill('tracker.invalid');
  // The list holds nothing for it (no title or id has the word); the hub's
  // index of the texts is built a moment after it starts.
  const hit = page.locator('section.hits button.hit', { hasText: 'lib.nvim/xss-body-links' });
  await expect(hit).toBeVisible({ timeout: 15_000 });
  await expect(hit.locator('mark')).toContainText('tracker.invalid');
  // Text only: the match is not an element of the attacker's.
  await expect(page.locator('section.hits img, section.hits script, section.hits a')).toHaveCount(0);
  // The block stands below the rows of the list, not above them.
  const table = await page.locator('.table').boundingBox();
  const block = await page.locator('.table section.hits').boundingBox();
  expect(table).not.toBeNull();
  expect(block).not.toBeNull();
  // Inside the table of the list, under its head of columns (the rows come first, then the block).
  expect(block!.y).toBeGreaterThan(table!.y + 20);
  // The hit opens the task, in the float over the list.
  await hit.click();
  await expect(taskFloat(page).locator('aside.detail .id')).toHaveText('lib.nvim/xss-body-links');
  await closeFloat(page);
  // The area that was chosen holds for the text as well.
  await page.getByPlaceholder('Search id and title').fill('tracker.invalid');
  await expect(hit).toBeVisible();
  await page.getByRole('button', { name: 'Areas' }).click();
  await page.getByRole('checkbox', { name: 'cascade.nvim' }).check();
  await expect(hit).toHaveCount(0);
  // A second area added: any of them counts, so the hit of the first is back.
  await page.getByRole('checkbox', { name: 'lib.nvim' }).check();
  await expect(hit).toBeVisible();
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await page.keyboard.press('Escape');
  await expect(hit).toBeVisible();
  // Nothing in the text either: said so.
  await page.getByPlaceholder('Search id and title').fill('zzzqqqxxx');
  await expect(page.getByText('Nothing in the texts either.')).toBeVisible({ timeout: 10_000 });
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the search clears with one press: its own button, Escape and the reset of all filters (${scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await pair(page);
    await showList(page);
    const search = page.getByRole('searchbox', { name: 'Search id and title' });
    const clear = page.getByRole('button', { name: 'Clear the search' });
    const reset = page.getByRole('button', { name: 'Clear all filters' });
    const count = page.locator('p.count [role="status"]');
    await expect(count).not.toHaveText('');
    const all = await count.textContent();
    // Nothing to clear: neither button is there.
    await expect(clear).toHaveCount(0);
    await expect(reset).toHaveCount(0);

    // Words alone narrow the list: the button in the field and the reset of all filters come with them.
    await search.fill('lib.nvim/alpha');
    await expect(count).not.toHaveText(all!);
    await expect(clear).toBeVisible();
    await expect(clear).toHaveAttribute('title', 'Clear the search');
    await expect(reset).toBeVisible();
    await expectAccessible(page, `the list with words in the search (${scheme})`);

    // The keyboard reaches the button from the field; Enter empties it and the focus is back in the field. The page put
    // it there (no Tab): the field is described by its hint, the popup stays closed (appkit v0.65.0).
    const tip = page.locator('#hint-tip');
    await search.focus();
    await page.keyboard.press('Tab');
    await expect(clear).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(count).toHaveText(all!);
    await expect(clear).toHaveCount(0);
    await expect(reset).toHaveCount(0);
    await expect(tip).toBeHidden();
    await expect(search).toHaveAttribute('aria-describedby', /hint-desc/);

    // Tab brings the focus back to the field: its hint shows. With the hint open the first Escape closes the hint only
    // and the words stay; the second empties the field.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(search).toBeFocused();
    await expect(tip).toBeVisible();
    await search.fill('lib.nvim/alpha');
    await expect(clear).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(search).toHaveValue('lib.nvim/alpha');
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(count).toHaveText(all!);

    // Chrome empties a search box on Escape by itself, Firefox does not: an Escape made by the page has no action of
    // the browser, so only the page's own handling empties the field here. One within a composition leaves it.
    await search.fill('lib.nvim/alpha');
    const escape = (composing: boolean): Promise<boolean> =>
      search.evaluate((el, isComposing) => {
        const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing });
        el.dispatchEvent(e);
        return e.defaultPrevented;
      }, composing);
    expect(await escape(true)).toBe(false);
    await expect(search).toHaveValue('lib.nvim/alpha');
    expect(await escape(false)).toBe(true);
    await expect(search).toHaveValue('');

    // A click on the button: the same, and the focus that stays in the field shows no hint.
    await search.fill('lib.nvim/alpha');
    await expect(tip).toBeHidden();
    await clear.click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(tip).toBeHidden();

    // The reset of all filters takes the words away together with a chosen area.
    await search.fill('lib.nvim/alpha');
    await page.getByRole('button', { name: /^Areas/ }).click();
    await page.getByRole('group', { name: 'Areas' }).getByRole('checkbox', { name: /^lib\.nvim( \(\d+\))?$/ }).check();
    await page.keyboard.press('Escape');
    await reset.click();
    await expect(search).toHaveValue('');
    await expect(page.locator('ul.active')).toHaveCount(0);
    await expect(count).toHaveText(all!);
    expect(await violations(page)).toEqual([]);
    expect(consoleProblems.get(page)).toEqual([]);
  });
}

test('the export: the button of a view, the View menu and the palette take what the view shows, with its groups; a private area stays in the app', async ({
  page,
}) => {
  test.slow();
  // Tasks of a name of their own for each repeat and retry (other tests change the fixture's tasks); they go again at
  // the end. cascade.nvim is told private to this page only: the hub's own file says public, and other tests count.
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const word = `exportpick${tag}`;
  const made = [
    ['lib.nvim', 'one', 'parked'],
    ['lib.nvim', 'two', 'open'],
    ['cascade.nvim', 'three', 'open'],
  ].map(([area, n, status]) => {
    const path = join(state().vault, area!, 'ROADMAP', 'tasks', `export-e2e-${tag}-${n}.md`);
    writeFileSync(path, `---\ntitle: ${word} ${n}\nstatus: ${status}\nkind: task\n---\n\nText.\n`);
    return path;
  });
  const lib = [`lib.nvim/export-e2e-${tag}-one`, `lib.nvim/export-e2e-${tag}-two`];
  const said = 'tasks saved; 1 of private or unclassified areas stay in the app.';
  // The private area is asked about before anything leaves; here only the released ones go.
  const released = () => page.getByRole('dialog', { name: 'Export areas that are not released?' }).getByRole('button', { name: 'Only released areas' }).click();
  try {
    await page.route('**/api/tasks/areas', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { areas: { name: string; data_class: string }[] };
      for (const a of body.areas) if (a.name === 'cascade.nvim') a.data_class = 'private';
      await route.fulfill({ response, json: body });
    });
    await pair(page);
    await showList(page);
    const box = page.getByRole('searchbox', { name: 'Search id and title' });
    await expect(async () => {
      await box.fill(word);
      await expect(page.locator('.rows .line')).toHaveCount(3, { timeout: 2000 });
    }).toPass({ timeout: WRITE_BUDGET });

    // The list: the button stands in its row of filters and says what it does; its popup is reached by the keyboard
    // and closed by Escape, back on the button.
    const button = page.locator('.filters details.export summary');
    await expect(button).toHaveText(/Export/);
    await expect(button).toHaveAttribute('aria-label', 'Export the tasks of this view');
    // A task is selected (its float closed again): the Escape that closes the popup is the popup's, and the selection
    // stays.
    await page.locator('button.row', { hasText: `export-e2e-${tag}-one` }).click();
    await expect(page.locator('aside.detail .id')).toHaveText(lib[0]!);
    await closeFloat(page);
    const chosen = page.locator('button.row[aria-current="true"] .id');
    await expect(chosen).toHaveText(lib[0]!);
    await button.focus();
    await page.keyboard.press('Enter');
    const popup = page.getByRole('group', { name: 'Ways to export' });
    await expect(popup.getByRole('button', { name: 'Save as JSON ...' })).toBeVisible();
    await expectAccessible(page, 'the list with the export open');
    await page.keyboard.press('Tab');
    await expect(popup.getByRole('button', { name: 'Save as CSV ...' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
    await expect(button).toBeFocused();
    await expect(chosen).toHaveText(lib[0]!);
    // A press elsewhere closes it too (it would cover the rows below it).
    await button.click();
    await expect(popup).toBeVisible();
    await page.locator('p.count').click();
    await expect(popup).toBeHidden();

    // JSON of the list: the tasks shown in the list's order, the private one left in the app and said so.
    await button.click();
    await popup.getByRole('button', { name: 'Save as JSON ...' }).click();
    await expect(page.getByRole('dialog', { name: 'Export areas that are not released?' })).toContainText('Private (1)');
    await expectAccessible(page, 'the question before an export');
    const [json] = await Promise.all([page.waitForEvent('download'), released()]);
    expect(json.suggestedFilename()).toMatch(/^tasks-list-\d{4}-\d{2}-\d{2}\.json$/);
    const doc = JSON.parse(readFileSync((await json.path()) as string, 'utf8')) as { view: string; tasks: { id: string; group?: string }[] };
    expect(doc.view).toBe('list');
    const listed = await page.locator('.rows .line .id').allTextContents();
    expect(doc.tasks.map((x) => x.id)).toEqual(listed.filter((id) => id.startsWith('lib.nvim/')));
    expect(doc.tasks.every((x) => x.group === undefined)).toBe(true);
    await expect(page.getByText(`2 ${said}`)).toBeVisible();

    // The board from the View menu: CSV with the column each task stands in, open before parked. (Parked, not doing:
    // the overview's list of doing tasks is dragged in by another test, and a row coming and going there moves it.)
    await chooseView(page, 'View', 'Board');
    await expect(page.locator('.foldall details.export summary')).toBeVisible();
    await openExportMenu(page);
    await page.getByRole('menuitem', { name: 'Save tasks as CSV file ...', exact: true }).click();
    const [csv] = await Promise.all([page.waitForEvent('download'), released()]);
    expect(csv.suggestedFilename()).toMatch(/^tasks-board-\d{4}-\d{2}-\d{2}\.csv$/);
    const lines = readFileSync((await csv.path()) as string, 'utf8').slice(1).trimEnd().split('\r\n');
    expect(lines[0]!.startsWith('group,id,title,')).toBe(true);
    expect(lines.slice(1).map((l) => l.split(',').slice(0, 2).join(' '))).toEqual([`open ${lib[1]}`, `parked ${lib[0]}`]);

    // The plan from the palette: each task with its stage.
    await chooseView(page, 'View', 'Plan');
    await expect(page.locator('.toolbar details.export summary')).toBeVisible();
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await page.keyboard.type('Export: Save as JSON');
    await page.keyboard.press('Enter');
    const [plan] = await Promise.all([page.waitForEvent('download'), released()]);
    expect(plan.suggestedFilename()).toMatch(/^tasks-plan-\d{4}-\d{2}-\d{2}\.json$/);
    const stages = JSON.parse(readFileSync((await plan.path()) as string, 'utf8')) as { tasks: { id: string; group: string }[] };
    expect(stages.tasks.map((x) => x.id).sort()).toEqual([...lib].sort());
    // Each task with the stage the view shows it under, in the view's words.
    for (const x of stages.tasks) {
      const stage = page.locator('.stage', { has: page.locator(`li[data-id="${x.id}"]`) });
      await expect(stage.locator('h2')).toHaveText(new RegExp(`^${x.group} \\(\\d+\\)$`));
    }

    // A view that shows nothing exports nothing, and says so.
    await showList(page);
    await box.fill(`${word} none of these`);
    await expect(page.locator('.rows .line')).toHaveCount(0);
    await page.locator('.filters details.export summary').click();
    await popup.getByRole('button', { name: 'Save as CSV ...' }).click();
    await expect(page.getByText('Nothing to export: the view shows no task.')).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    for (const path of made) removeFile(path);
  }
});

test('the view prints as a page of its own: its rows and groups, the filters on top, nothing of a private area, and only that page on paper', async ({
  page,
}) => {
  test.slow();
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const word = `printpick${tag}`;
  const made = [
    ['lib.nvim', 'one', 'parked'],
    ['lib.nvim', 'two', 'open'],
    ['cascade.nvim', 'three', 'open'],
  ].map(([area, n, status]) => {
    const path = join(state().vault, area!, 'ROADMAP', 'tasks', `print-e2e-${tag}-${n}.md`);
    writeFileSync(path, `---\ntitle: ${word} ${n}\nstatus: ${status}\nkind: task\n---\n\nText.\n`);
    return path;
  });
  try {
    // cascade.nvim is private to this page only (the hub's file says public, and other tests count).
    await page.route('**/api/tasks/areas', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { areas: { name: string; data_class: string }[] };
      for (const a of body.areas) if (a.name === 'cascade.nvim') a.data_class = 'private';
      await route.fulfill({ response, json: body });
    });
    // The print dialog is a stub that counts; the page stays until afterprint, which the test sends.
    await page.addInitScript(() => {
      (window as unknown as { __prints: number }).__prints = 0;
      window.print = () => void ((window as unknown as { __prints: number }).__prints += 1);
    });
    await pair(page);
    await showList(page);
    const box = page.getByRole('searchbox', { name: 'Search id and title' });
    await expect(async () => {
      await box.fill(word);
      await expect(page.locator('.rows .line')).toHaveCount(3, { timeout: 2000 });
    }).toPass({ timeout: WRITE_BUDGET });

    await chooseView(page, 'View', 'Board');
    await page.locator('.foldall details.export summary').click();
    await page.getByRole('button', { name: 'Print or save as PDF ...' }).click();
    const ask = page.getByRole('dialog', { name: 'Export areas that are not released?' });
    await expect(ask).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __prints: number }).__prints)).toBe(0);
    await ask.getByRole('button', { name: 'Only released areas' }).click();
    expect(await page.evaluate(() => (window as unknown as { __prints: number }).__prints)).toBe(1);
    const sheet = page.locator('#view-print');
    await expect(sheet.locator('h1')).toHaveText('Tasks');
    await expect(sheet.locator('p').first()).toHaveText(/^Board · \d{4}-\d{2}-\d{2} · 2 tasks$/);
    // The word of the search is in the title of the private task too: the page says that a search narrows the list,
    // not the word.
    await expect(sheet).toContainText('Filtered by: a search (its words are not printed');
    for (const fact of await sheet.locator('p').allTextContents()) expect(fact).not.toContain(word);
    await expect(sheet).toContainText('1 tasks of private or unclassified areas are not printed.');
    // The board's columns as sections; the private task is not on the page.
    await expect(sheet.locator('h2')).toHaveText(['open', 'parked']);
    await expect(sheet.locator('tbody tr td:first-child')).toHaveText([`lib.nvim/print-e2e-${tag}-two`, `lib.nvim/print-e2e-${tag}-one`]);
    await expect(sheet).not.toContainText('cascade.nvim');

    // On screen the page is not seen; on paper it is the only thing.
    await expect(sheet).toBeHidden();
    await page.emulateMedia({ media: 'print' });
    await expect(sheet).toBeVisible();
    await expect(page.locator('div.shell')).toBeHidden();
    await page.emulateMedia({ media: 'screen' });

    // When the dialog is done the page goes.
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(sheet).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.classList.contains('print-view'))).toBe(false);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    for (const path of made) removeFile(path);
  }
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the plan as a graph: the stages as rows, the dependencies as arrows, the keys walk the tasks, and the choice stays (${scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await pair(page);
    await chooseView(page, 'View', 'Plan');
    const choice = page.getByRole('group', { name: 'Show the plan as' });
    await choice.getByRole('button', { name: 'Graph' }).click();
    await expect(choice.getByRole('button', { name: 'Graph' })).toHaveAttribute('aria-pressed', 'true');
    const graph = page.getByRole('region', { name: 'The plan as a graph' });
    await expect(graph).toBeVisible();
    const node = (id: string) => graph.locator(`[data-node="${id}"]`);

    // The fixture: beta and iota wait for alpha (blocked_by), cyc-a and cyc-b for each other.
    await expect(node('lib.nvim/alpha')).toBeVisible();
    const rowOf = async (id: string) => node(id).evaluate((el) => el.closest('[data-row]')?.getAttribute('data-row'));
    const alphaRow = Number(await rowOf('lib.nvim/alpha'));
    expect(Number(await rowOf('lib.nvim/beta'))).toBeGreaterThan(alphaRow);
    expect(Number(await rowOf('cascade.nvim/iota'))).toBeGreaterThan(alphaRow);
    expect(await rowOf('lib.nvim/cyc-a')).toBe('cycle');
    await expect(graph.locator('[data-row="cycle"]')).toContainText('lib.nvim/cyc-');
    // An arrow for each dependency, hard ones solid, from the task waited for to the one that waits.
    const arrowTo = graph.locator('path[data-edge="lib.nvim/alpha>lib.nvim/beta"]');
    await expect(arrowTo).toHaveAttribute('data-kind', 'blocked_by');
    await expect(graph.locator('path[data-edge="lib.nvim/alpha>cascade.nvim/iota"]')).toHaveCount(1);
    // The arrow runs from the bottom of alpha to the top of beta.
    const geometry = await page.evaluate(() => {
      const box = (id: string) => document.querySelector(`[data-node="${id}"]`)!.getBoundingClientRect();
      const line = document.querySelector<SVGPathElement>('path[data-edge="lib.nvim/alpha>lib.nvim/beta"]')!;
      const total = line.getTotalLength();
      const svg = line.ownerSVGElement!.getBoundingClientRect();
      const start = line.getPointAtLength(0);
      const end = line.getPointAtLength(total);
      return { a: box('lib.nvim/alpha'), b: box('lib.nvim/beta'), start: { x: start.x + svg.left, y: start.y + svg.top }, end: { x: end.x + svg.left, y: end.y + svg.top } };
    });
    expect(Math.abs(geometry.start.y - geometry.a.bottom)).toBeLessThan(2);
    expect(Math.abs(geometry.end.y - geometry.b.top)).toBeLessThan(2);
    expect(geometry.start.x).toBeGreaterThan(geometry.a.left);
    expect(geometry.start.x).toBeLessThan(geometry.a.right);
    expect(geometry.end.x).toBeGreaterThan(geometry.b.left);
    expect(geometry.end.x).toBeLessThan(geometry.b.right);

    // One tab stop; the arrow keys walk: down from alpha to a task of a later row.
    await expect(graph.locator('[data-node][tabindex="0"]')).toHaveCount(1);
    await node('lib.nvim/alpha').focus();
    await page.keyboard.press('ArrowDown');
    const below = await page.evaluate(() => document.activeElement?.closest('[data-row]')?.getAttribute('data-row'));
    expect(Number(below)).toBeGreaterThan(alphaRow);
    await expect(graph.locator('[data-node][tabindex="0"]')).toHaveCount(1);

    // The dependencies as a table, and a click opens a task as the stages do.
    await graph.getByText(/^The dependencies as a list/).click();
    const table = graph.locator('details.edges table');
    await expect(table.locator('tr', { hasText: 'Beta waits for alpha' }).first()).toContainText('hard (blocked_by)');
    await node('lib.nvim/beta').click();
    await expect(page.locator('aside.detail .id')).toHaveText('lib.nvim/beta');
    await expectAccessible(page, `the plan as a graph (${scheme})`);

    // The choice stays over a reload.
    await page.reload();
    await chooseView(page, 'View', 'Plan');
    await expect(page.getByRole('region', { name: 'The plan as a graph' })).toBeVisible();
    expect(consoleProblems.get(page)).toEqual([]);
  });
}

test('the plan as a graph: n draws only what a task needs, u only what waits for it, and one press gives the whole plan back', async ({ page }) => {
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  const choice = page.getByRole('group', { name: 'Show the plan as' });
  await choice.getByRole('button', { name: 'Graph' }).click();
  const graph = page.getByRole('region', { name: 'The plan as a graph' });
  const node = (id: string) => graph.locator(`[data-node="${id}"]`);
  // The fixture: beta and iota wait for alpha (blocked_by), cyc-a and cyc-b for each other.
  await expect(node('cascade.nvim/iota')).toBeVisible();

  // n on beta: only beta and what it needs (alpha); iota and the cycle are not drawn.
  await node('lib.nvim/beta').focus();
  await page.keyboard.press('n');
  await expect(graph.locator('p.focus-note')).toContainText('Only what Beta waits for alpha needs.');
  await expect(node('cascade.nvim/iota')).toHaveCount(0);
  await expect(node('lib.nvim/cyc-a')).toHaveCount(0);
  await expect(node('lib.nvim/alpha')).toBeVisible();
  await expect(node('lib.nvim/beta')).toHaveClass(/\broot\b/);
  await expect(graph.locator('path[data-edge="lib.nvim/alpha>lib.nvim/beta"]')).toHaveCount(1);
  // The key stays on the task (the panel above does not take it).
  await expect(node('lib.nvim/beta')).toBeFocused();

  // u on alpha: alpha and what waits for it (beta and iota), not the cycle.
  await node('lib.nvim/alpha').focus();
  await page.keyboard.press('u');
  await expect(graph.locator('p.focus-note')).toContainText(/^Only what waits for /);
  await expect(node('cascade.nvim/iota')).toBeVisible();
  await expect(node('lib.nvim/beta')).toBeVisible();
  await expect(node('lib.nvim/cyc-a')).toHaveCount(0);
  await expect(node('lib.nvim/alpha')).toHaveClass(/\broot\b/);
  await expectAccessible(page, 'the focus of the graph');

  // The whole plan again.
  await graph.getByRole('button', { name: 'Show the whole plan' }).click();
  await expect(graph.locator('p.focus-note')).toHaveCount(0);
  await expect(node('lib.nvim/cyc-a')).toBeVisible();
  await expect(node('cascade.nvim/iota')).toBeVisible();
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the plan as a graph: an arrow is taken away or turned hard or soft, by its menu, by Delete and by the table, and undone', async ({ page }) => {
  test.slow();
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const plan = `graph-edit-e2e-${tag}`;
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP');
  const planFile = join(dir, 'plans', `${plan}.md`);
  const a = join(dir, 'tasks', `${plan}-a.md`);
  const b = join(dir, 'tasks', `${plan}-b.md`);
  writeFileSync(planFile, `---\ntitle: Graph edit ${tag}\nstatus: doing\nareas: [lib.nvim]\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nA plan of this test.\n`);
  writeFileSync(a, `---\ntitle: Edit first ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\n---\n\nText.\n`);
  writeFileSync(b, `---\ntitle: Edit second ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\nblocked_by: [lib.nvim/${plan}-a]\n---\n\nText.\n`);
  try {
    await pair(page);
    await chooseView(page, 'View', 'Plan');
    const select = page.getByRole('combobox', { name: 'Plan' });
    await expect(select.locator(`option[value="lib.nvim/${plan}"]`)).toBeAttached();
    await select.selectOption(`lib.nvim/${plan}`);
    await page.getByRole('group', { name: 'Show the plan as' }).getByRole('button', { name: 'Graph' }).click();
    const graph = page.getByRole('region', { name: 'The plan as a graph' });
    // A write of the graph: its answer, then the list read again (the graph is busy until then).
    const graphWrite = async (step: () => Promise<unknown>): Promise<void> => {
      const answer = nextAnswer(page);
      await step();
      await answer;
      await expect(graph).toHaveAttribute('aria-busy', 'false', { timeout: WRITE_BUDGET });
    };
    const edge = `lib.nvim/${plan}-a>lib.nvim/${plan}-b`;
    const line = graph.locator(`path.line[data-edge="${edge}"]`);
    await expect(line).toHaveAttribute('data-kind', 'blocked_by');

    // A click on the middle of the arrow opens its menu; soft it is. The click goes to a point: the arrow is in view.
    await graph.locator(`path.hit[data-edge-key="blocked_by:${edge}"]`).scrollIntoViewIfNeeded();
    const mid = await graph.locator(`path.hit[data-edge-key="blocked_by:${edge}"]`).evaluate((el) => {
      const path = el as SVGPathElement;
      const at = path.getPointAtLength(path.getTotalLength() / 2);
      const box = path.ownerSVGElement!.getBoundingClientRect();
      return { x: box.left + at.x, y: box.top + at.y };
    });
    await page.mouse.click(mid.x, mid.y);
    const menu = graph.getByRole('group', { name: `Edit second ${tag} waits for Edit first ${tag}, hard (blocked_by)` });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('button').first()).toBeFocused();
    await expectAccessible(page, 'the menu of an arrow');
    await graphWrite(() => menu.getByRole('button', { name: 'Make it soft (after)' }).click());
    await expect(line).toHaveAttribute('data-kind', 'after');
    await expect.poll(() => readFileSync(b, 'utf8')).toMatch(new RegExp(`^after: \\[?lib\\.nvim/${plan}-a\\]?$`, 'm'));
    expect(readFileSync(b, 'utf8')).not.toMatch(/^blocked_by:/m);
    // The keys go on from the task that waits.
    await expect(graph.locator(`[data-node="lib.nvim/${plan}-b"]`)).toBeFocused();

    // Tab from the task reaches its arrow; Enter opens the menu, Escape gives the arrow the keys back, Delete takes it away.
    await page.keyboard.press('Tab');
    const hit = graph.locator(`path.hit[data-edge-key="after:${edge}"]`);
    await expect(hit).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(graph.getByRole('group', { name: /waits for/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(graph.getByRole('group', { name: /waits for/ })).toHaveCount(0);
    await expect(hit).toBeFocused();
    await graphWrite(() => page.keyboard.press('Delete'));
    await expect(graph.locator(`path.line[data-edge="${edge}"]`)).toHaveCount(0);
    await expect.poll(() => readFileSync(b, 'utf8')).not.toMatch(/^after:/m);

    // Undo: the soft arrow is back.
    await graphWrite(() => page.getByRole('button', { name: 'Undo' }).click());
    await expect(line).toHaveAttribute('data-kind', 'after');

    // The table does the same: hard again.
    await graph.getByText(/^The dependencies as a list/).click();
    await graphWrite(() => graph.locator('details.edges').getByRole('button', { name: /^Make it hard \(blocked_by\): / }).click());
    await expect(line).toHaveAttribute('data-kind', 'blocked_by');
    await expect.poll(() => readFileSync(b, 'utf8')).toMatch(/^blocked_by:/m);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    for (const path of [a, b, planFile]) removeFile(path);
  }
});

test('the plan as a graph: a task dropped on another joins them, so do l and the keys, and the engine refuses a cycle', async ({ page }) => {
  test.slow();
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const plan = `graph-join-e2e-${tag}`;
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP');
  const planFile = join(dir, 'plans', `${plan}.md`);
  const file = (n: string) => join(dir, 'tasks', `${plan}-${n}.md`);
  const id = (n: string) => `lib.nvim/${plan}-${n}`;
  writeFileSync(planFile, `---\ntitle: Graph join ${tag}\nstatus: doing\nareas: [lib.nvim]\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nA plan of this test.\n`);
  // a first; b waits for a; c stands alone.
  writeFileSync(file('a'), `---\ntitle: Join a ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\n---\n\nText.\n`);
  writeFileSync(file('b'), `---\ntitle: Join b ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\nblocked_by: [${id('a')}]\n---\n\nText.\n`);
  writeFileSync(file('c'), `---\ntitle: Join c ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\n---\n\nText.\n`);
  try {
    await pair(page);
    await chooseView(page, 'View', 'Plan');
    const select = page.getByRole('combobox', { name: 'Plan' });
    await expect(select.locator(`option[value="lib.nvim/${plan}"]`)).toBeAttached();
    await select.selectOption(`lib.nvim/${plan}`);
    await page.getByRole('group', { name: 'Show the plan as' }).getByRole('button', { name: 'Graph' }).click();
    const graph = page.getByRole('region', { name: 'The plan as a graph' });
    const node = (n: string) => graph.locator(`[data-node="${id(n)}"]`);
    const line = (from: string, to: string) => graph.locator(`path.line[data-edge="${id(from)}>${id(to)}"]`);
    const graphWrite = async (step: () => Promise<unknown>): Promise<void> => {
      const answer = nextAnswer(page);
      await step();
      await answer;
      await expect(graph).toHaveAttribute('aria-busy', 'false', { timeout: WRITE_BUDGET });
    };
    await expect(line('a', 'b')).toHaveAttribute('data-kind', 'blocked_by');

    // The mouse: a dropped on c, c waits for a.
    await graphWrite(() => node('a').dragTo(node('c')));
    await expect(line('a', 'c')).toHaveAttribute('data-kind', 'blocked_by');
    await expect.poll(() => readFileSync(file('c'), 'utf8')).toMatch(new RegExp(`^blocked_by: \\[?${id('a').replace(/[.]/g, '\\.')}\\]?$`, 'm'));

    // The keys: l on b, the arrow keys choose c, the arrow to come is drawn and said; Alt+Enter sets it soft.
    await node('b').focus();
    await page.keyboard.press('l');
    const note = graph.locator('p.link-note');
    await expect(note).toContainText(`Joining Join b ${tag}`);
    // b and c share a row (both wait for a): c is beside b.
    const beside = (await node('c').boundingBox())!.x > (await node('b').boundingBox())!.x ? 'ArrowRight' : 'ArrowLeft';
    await page.keyboard.press(beside);
    await expect(node('c')).toBeFocused();
    await expect(note).toHaveText(`Join c ${tag} then waits for Join b ${tag} (hard).`);
    await expect(graph.locator('path.line.preview')).toHaveCount(1);
    await expectAccessible(page, 'a join of the graph on its way');
    await graphWrite(() => page.keyboard.press('Alt+Enter'));
    await expect(line('b', 'c')).toHaveAttribute('data-kind', 'after');
    await expect(note).toBeEmpty();

    // Escape stops a join, and nothing is written.
    await node('c').focus();
    await page.keyboard.press('l');
    await expect(note).not.toBeEmpty();
    await page.keyboard.press('Escape');
    await expect(note).toBeEmpty();
    await expect(graph.locator('path.line.preview')).toHaveCount(0);

    // b dropped on a: a would wait for b, which waits for a. The engine says no; nothing changes.
    const before = readFileSync(file('a'), 'utf8');
    await graphWrite(() => node('b').dragTo(node('a')));
    await expect(page.getByRole('alert')).toContainText('would form a cycle');
    await expect(line('b', 'a')).toHaveCount(0);
    expect(readFileSync(file('a'), 'utf8')).toBe(before);
  } finally {
    for (const path of [file('a'), file('b'), file('c'), planFile]) removeFile(path);
  }
});

test('the plan as a graph by phase: a row per phase, a drop on the free space of a row or Alt with a key sets the phase, and the choice stays', async ({ page }) => {
  test.slow();
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const plan = `graph-phase-e2e-${tag}`;
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP');
  const planFile = join(dir, 'plans', `${plan}.md`);
  const file = (n: string) => join(dir, 'tasks', `${plan}-${n}.md`);
  const id = (n: string) => `lib.nvim/${plan}-${n}`;
  writeFileSync(planFile, `---\ntitle: Graph phase ${tag}\nstatus: doing\nareas: [lib.nvim]\nphase_order: [build, test]\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nA plan of this test.\n`);
  writeFileSync(file('a'), `---\ntitle: Phase a ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\nphase: build\n---\n\nText.\n`);
  writeFileSync(file('b'), `---\ntitle: Phase b ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\nphase: test\n---\n\nText.\n`);
  writeFileSync(file('c'), `---\ntitle: Phase c ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\n---\n\nText.\n`);
  try {
    await pair(page);
    await chooseView(page, 'View', 'Plan');
    const select = page.getByRole('combobox', { name: 'Plan' });
    await expect(select.locator(`option[value="lib.nvim/${plan}"]`)).toBeAttached();
    await select.selectOption(`lib.nvim/${plan}`);
    await page.getByRole('group', { name: 'Show the plan as' }).getByRole('button', { name: 'Graph' }).click();
    const graph = page.getByRole('region', { name: 'The plan as a graph' });
    const node = (n: string) => graph.locator(`[data-node="${id(n)}"]`);
    const rowOf = (n: string) => node(n).evaluate((el) => el.closest('[data-row]')?.getAttribute('data-row'));
    const graphWrite = async (step: () => Promise<unknown>): Promise<void> => {
      const answer = nextAnswer(page);
      await step();
      await answer;
      await expect(graph).toHaveAttribute('aria-busy', 'false', { timeout: WRITE_BUDGET });
    };
    const phaseOf = (n: string) => readFileSync(file(n), 'utf8').match(/^phase: (.*)$/m)?.[1] ?? '';

    // By phase: the phases of the plan in order, the tasks without one last.
    const rowsBy = graph.getByRole('group', { name: 'Rows by' });
    await rowsBy.getByRole('button', { name: 'Phase' }).click();
    await expect(rowsBy.getByRole('button', { name: 'Phase' })).toHaveAttribute('aria-pressed', 'true');
    await expect(graph.locator('[data-row]')).toHaveCount(3);
    expect(await graph.locator('[data-row]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-row')))).toEqual(['phase:build', 'phase:test', 'phase:']);
    expect(await rowOf('a')).toBe('phase:build');
    expect(await rowOf('c')).toBe('phase:');
    await expectAccessible(page, 'the plan graph by phase');

    // The mouse: c dropped on the head of the row of build (free space, no task) goes into build.
    await graphWrite(() => node('c').dragTo(graph.getByRole('group', { name: 'Phase build' }).locator('.row-head')));
    await expect.poll(() => rowOf('c')).toBe('phase:build');
    await expect.poll(() => phaseOf('c')).toBe('build');

    // A drag with Shift over a task of its row says it would stand before it; on the free space of another row it says
    // the phase instead (the drop there moves it, it does not order it). The events as a real drag sends them.
    const said = await page.evaluate(
      ([from, before]) => {
        const el = (sel: string) => document.querySelector(sel)!;
        const note = () => document.querySelector('p.link-note')!.textContent ?? '';
        const data = new DataTransfer();
        const send = (target: Element, type: string, shiftKey: boolean) =>
          target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, shiftKey }));
        send(el(`[data-node="${CSS.escape(from)}"]`), 'dragstart', false);
        send(el(`[data-node="${CSS.escape(before)}"]`), 'dragover', true);
        return new Promise<string[]>((done) =>
          requestAnimationFrame(() => {
            const first = note();
            send(el('[data-row="phase:test"] .row-head'), 'dragover', false);
            requestAnimationFrame(() => {
              const second = note();
              send(el(`[data-node="${CSS.escape(from)}"]`), 'dragend', false);
              done([first, second]);
            });
          }),
        );
      },
      [id('c'), id('a')] as const,
    );
    expect(said[0]).toContain('then stands before');
    expect(said[1]).toBe(`Phase c ${tag} then belongs to phase test.`);
    expect(phaseOf('c')).toBe('build');

    // The keys: Alt with the down key, a into the next phase (test), then once more into none (the key goes away).
    await node('a').focus();
    await graphWrite(() => page.keyboard.press('Alt+ArrowDown'));
    await expect.poll(() => rowOf('a')).toBe('phase:test');
    await expect.poll(() => phaseOf('a')).toBe('test');
    await expect(node('a')).toBeFocused();
    await graphWrite(() => page.keyboard.press('Alt+ArrowDown'));
    await expect.poll(() => rowOf('a')).toBe('phase:');
    await expect.poll(() => readFileSync(file('a'), 'utf8')).not.toMatch(/^phase:/m);

    // A task dropped on a task still joins them, also by phase: b waits for c.
    await graphWrite(() => node('c').dragTo(node('b')));
    await expect(graph.locator(`path.line[data-edge="${id('c')}>${id('b')}"]`)).toHaveAttribute('data-kind', 'blocked_by');
    expect(phaseOf('b')).toBe('test');

    // The choice stays over a reload (the plan is chosen again: the page does not keep it).
    await page.reload();
    await chooseView(page, 'View', 'Plan');
    await page.getByRole('combobox', { name: 'Plan' }).selectOption(`lib.nvim/${plan}`);
    await expect(page.getByRole('group', { name: 'Rows by' }).getByRole('button', { name: 'Phase' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('group', { name: 'Rows by' }).getByRole('button', { name: 'Stage' }).click();
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    for (const path of [file('a'), file('b'), file('c'), planFile]) removeFile(path);
  }
});

test('the plan as a graph: a task moves inside its row with Shift and a key or a drag, only on screen, kept for the plan, and back', async ({ page }) => {
  test.slow();
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const plan = `graph-order-e2e-${tag}`;
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP');
  const planFile = join(dir, 'plans', `${plan}.md`);
  const files = ['a', 'b', 'c'].map((n) => join(dir, 'tasks', `${plan}-${n}.md`));
  writeFileSync(planFile, `---\ntitle: Graph order ${tag}\nstatus: doing\nareas: [lib.nvim]\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nA plan of this test.\n`);
  ['a', 'b', 'c'].forEach((n, i) =>
    writeFileSync(files[i]!, `---\ntitle: Order ${n} ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\n---\n\nText.\n`),
  );
  const texts = () => files.map((f) => readFileSync(f, 'utf8'));
  const before = texts();
  try {
    await pair(page);
    await chooseView(page, 'View', 'Plan');
    const select = page.getByRole('combobox', { name: 'Plan' });
    await expect(select.locator(`option[value="lib.nvim/${plan}"]`)).toBeAttached();
    await select.selectOption(`lib.nvim/${plan}`);
    await page.getByRole('group', { name: 'Show the plan as' }).getByRole('button', { name: 'Graph' }).click();
    const graph = page.getByRole('region', { name: 'The plan as a graph' });
    // The three wait for nothing: one row (the first stage).
    const order = () => graph.locator('[data-row="0"] [data-node]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-node')!));
    await expect.poll(async () => (await order()).length).toBe(3);
    const first = await order();
    const [x, y, z] = first as [string, string, string];
    const node = (id: string) => graph.locator(`[data-node="${id}"]`);
    await expect(graph.getByRole('button', { name: 'Back to the order of the plan' })).toHaveCount(0);

    // Shift with the left key: the second one first; the keys stay on it.
    await node(y).focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(order).toEqual([y, x, z]);
    await expect(node(y)).toBeFocused();

    // A drag with Shift onto a task of the same row: the last one before the first. (Playwright's drag does not carry
    // a held Shift into the drag events; the events of a real drag with Shift are sent here as the browser sends them.)
    await page.evaluate(
      ([from, to]) => {
        const el = (id: string) => document.querySelector(`[data-node="${CSS.escape(id)}"]`)!;
        const data = new DataTransfer();
        const send = (target: Element, type: string, shiftKey: boolean) =>
          target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, shiftKey }));
        send(el(from), 'dragstart', false);
        send(el(to), 'dragover', true);
        send(el(to), 'drop', true);
        send(el(from), 'dragend', true);
      },
      [z, y] as const,
    );
    await expect.poll(order).toEqual([z, y, x]);
    // Shown only: no file changed, and no arrow was made.
    expect(texts()).toEqual(before);
    await expect(graph.locator('path.line')).toHaveCount(0);

    // Kept for the plan over a reload.
    await page.reload();
    await chooseView(page, 'View', 'Plan');
    await page.getByRole('combobox', { name: 'Plan' }).selectOption(`lib.nvim/${plan}`);
    await expect.poll(order).toEqual([z, y, x]);
    await expectAccessible(page, 'the plan graph with an order of its own');

    // Back to the order of the plan.
    await graph.getByRole('button', { name: 'Back to the order of the plan' }).click();
    await expect.poll(order).toEqual(first);
    await expect(graph.getByRole('button', { name: 'Back to the order of the plan' })).toHaveCount(0);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    for (const path of [...files, planFile]) removeFile(path);
  }
});

/** Each entry of the open popup of Export: whole in the window, and the element at its middle is the entry itself. */
async function exportEntriesReachable(page: Page): Promise<{ name: string; inside: boolean; hit: boolean }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('details.export[open] .popup button')].map((b) => {
      const r = b.getBoundingClientRect();
      const root = document.documentElement;
      const inside = r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= root.clientWidth && r.bottom <= root.clientHeight;
      return { name: b.textContent ?? '', inside, hit: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b };
    }),
  );
}

/**
 * Open the popup of Export in the list and take the pointer off its button: the hint of the button would come after
 * a moment and may lie on the first entries.
 */
async function openExport(page: Page): Promise<void> {
  await page.locator('.filters details.export summary').click();
  await page.mouse.move(0, 0);
  await expect(page.locator('#hint-tip')).toBeHidden();
  await expect(page.locator('details.export[open] .popup.placed')).toBeVisible();
}

test('the popup of Export stays whole: in a list sized small and in a narrow window', async ({ page }) => {
  // A list sized to its smallest: it scrolls what does not fit, and the popup must not be cut by it.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('sized-once') === null) {
      sessionStorage.setItem('sized-once', '1');
      localStorage.setItem('tasks-desktop.sizes', JSON.stringify({ list: { w: 1, h: 1 } }));
    }
  });
  await pair(page);
  await showList(page);
  await expect(page.locator('section.list')).toHaveCSS('overflow', 'auto');
  const button = page.locator('.filters details.export summary');
  const popup = page.locator('details.export .popup');
  await openExport(page);
  let entries = await exportEntriesReachable(page);
  // Save as CSV, JSON, Markdown; copy as CSV, JSON, Markdown, rich text, Markdown with links written out; print.
  expect(entries).toHaveLength(9);
  expect(entries.filter((e) => !e.inside || !e.hit)).toEqual([]);
  // The entry works from there: a click saves.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as CSV ...' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^tasks-list-/);

  // A narrow window, the list in its own size again: the row of filters wraps and the button can stand at the left.
  await page.evaluate(() => localStorage.removeItem('tasks-desktop.sizes'));
  await page.setViewportSize({ width: 420, height: 800 });
  await page.reload();
  await showList(page);
  await expect(page.locator('section.list')).not.toHaveCSS('overflow', 'auto');
  await openExport(page);
  entries = await exportEntriesReachable(page);
  expect(entries).toHaveLength(9);
  expect(entries.filter((e) => !e.inside || !e.hit)).toEqual([]);
  await button.press('Escape');
  await expect(popup).toBeHidden();

  // A wide window: the popup hangs under its button, its right edge at the button's.
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExport(page);
  const at = await page.evaluate(() => {
    const b = document.querySelector('.filters details.export summary')!.getBoundingClientRect();
    const p = document.querySelector('details.export[open] .popup')!.getBoundingClientRect();
    // `+ 0` makes a -0 of a fraction below the pixel 0 (`toEqual` tells them apart)
    return { right: Math.round(p.right - b.right) + 0, gap: Math.round(p.top - b.bottom) + 0 };
  });
  expect(at).toEqual({ right: 0, gap: 4 });
  // A scroll of a block around the button (here the rows of the list, or whatever scrolls) closes the popup: it would
  // stand alone where the button went.
  const scrolled = await page.evaluate(() => {
    const blocks = [document.scrollingElement as HTMLElement, ...document.querySelectorAll<HTMLElement>('main, section.list, .rows')];
    const block = blocks.find((el) => el.scrollHeight > el.clientHeight + 50);
    if (!block) return null;
    block.scrollBy(0, 40);
    return block.tagName;
  });
  expect(scrolled).not.toBeNull();
  await expect(popup).toBeHidden();

  // A short window: neither below nor above the button is room; the popup is held inside the window.
  await page.evaluate(() =>
    [document.scrollingElement, ...document.querySelectorAll('main, section.list, .rows')].forEach((el) => el?.scrollTo(0, 0)),
  );
  await page.setViewportSize({ width: 1280, height: 260 });
  await openExport(page);
  entries = await exportEntriesReachable(page);
  expect(entries).toHaveLength(9);
  expect(entries.filter((e) => !e.inside || !e.hit)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a choice of several areas says how they combine and does not move under the pointer', async ({ page }) => {
  await pair(page);
  await showList(page);
  const areas = page.getByRole('button', { name: /^Areas/ });
  await areas.click();
  const popup = page.getByRole('group', { name: 'Areas' });
  await expect(popup.getByText(/any of the ones chosen \(OR\)/)).toBeVisible();
  const before = await areas.boundingBox();
  const popupBefore = await popup.boundingBox();
  // The label grows ("Areas: cascade.nvim") and shrinks ("Areas: 2"): the button and the popup stay where they were.
  await popup.getByRole('checkbox', { name: 'cascade.nvim' }).check();
  await popup.getByRole('checkbox', { name: 'lib.nvim' }).check();
  expect(await areas.boundingBox()).toEqual(before);
  // The popup grows downwards (the button that clears the choice comes in) but stays where it was.
  const popupAfter = await popup.boundingBox();
  expect({ x: popupAfter?.x, y: popupAfter?.y, width: popupAfter?.width }).toEqual({
    x: popupBefore?.x,
    y: popupBefore?.y,
    width: popupBefore?.width,
  });
  await expect(popup).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(areas).toHaveText(/Areas: 2/);
  // Tags: a task holds several, so the choice offers "all of them" and the chip says so.
  await page.getByText('More filters', { exact: false }).first().click();
  await page.getByRole('button', { name: /^Tag/ }).click();
  const tags = page.getByRole('group', { name: 'Tag' });
  await tags.getByRole('checkbox', { name: /^ui/ }).check();
  await tags.getByRole('radio', { name: 'all of them (AND)' }).check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /Tag \(all\): ui/ })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the chips of the filter say how they combine: or within a field, and between fields, in the list and the strip', async ({
  page,
}) => {
  await pair(page);
  await showList(page);
  await page.getByRole('button', { name: /^Areas/ }).click();
  const areas = page.getByRole('group', { name: 'Areas' });
  await areas.getByRole('checkbox', { name: 'cascade.nvim' }).check();
  await areas.getByRole('checkbox', { name: 'lib.nvim' }).check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Status/ }).first().click();
  await page.getByRole('group', { name: 'Status' }).getByRole('checkbox', { name: 'open', exact: true }).check();
  await page.keyboard.press('Escape');
  // The words are text of the chips: a screen reader hears them with the value.
  const words = (list: Locator) => list.locator('li').evaluateAll((lis) => lis.map((li) => li.querySelector('.join')?.textContent ?? ''));
  const listChips = page.getByRole('list', { name: 'Filters that are on' }).first();
  await expect.poll(() => words(listChips)).toEqual(['', 'or', 'and', '']);
  await expect(listChips.locator('li').nth(1)).toHaveText(/^or\s*Area/);
  // The strip over the other views says the same.
  await chooseView(page, 'View', 'Board');
  const strip = page.getByTestId('filter-note').getByRole('list');
  await expect.poll(() => words(strip)).toEqual(['', 'or', 'and', '', '']);
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the columns of the list take the width they are dragged to, and a cut text shows whole on the pointer', async ({ page }) => {
  await pair(page);
  await showList(page);
  const edge = page.getByRole('separator', { name: 'Width of the column ID' });
  const firstId = page.locator('button.row .id').first();
  const before = (await firstId.boundingBox())!.width;
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = (await firstId.boundingBox())!.width;
  expect(after).toBeGreaterThan(before + 60);
  // Remembered: a reload keeps the width.
  await page.reload();
  await expect(page.locator('button.row').first()).toBeVisible();
  expect(Math.abs((await page.locator('button.row .id').first().boundingBox())!.width - after)).toBeLessThan(2);
  // The keyboard moves the edge too, and Enter gives the default back.
  const again = page.getByRole('separator', { name: 'Width of the column ID' });
  await again.focus();
  await page.keyboard.press('Enter');
  expect(Math.abs((await page.locator('button.row .id').first().boundingBox())!.width - before)).toBeLessThan(2);
  // The marks start from the width of the marks of the rows, not from the width of their name in the head: one press
  // narrows them by one step.
  const metaWidths = () =>
    page.locator('button.row .meta').evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().width)));
  const widest = await metaWidths();
  expect(widest).toBeGreaterThan(100);
  const marksEdge = page.getByRole('separator', { name: 'Width of the column Marks' });
  await marksEdge.focus();
  expect(Math.abs(Number(await marksEdge.getAttribute('aria-valuenow')) - widest)).toBeLessThan(2);
  await page.keyboard.press('ArrowRight');
  expect(Math.abs((await metaWidths()) - (widest - 16))).toBeLessThan(3);
  await page.keyboard.press('Enter');
  // The marks on the right: dragged narrow, the title of the row with the widest marks gets the room.
  const widestRow = await page
    .locator('button.row .meta')
    .evaluateAll((els) => {
      const widths = els.map((e) => e.getBoundingClientRect().width);
      return widths.indexOf(Math.max(...widths));
    });
  const title = page.locator('button.row .title').nth(widestRow);
  const titleBefore = (await title.boundingBox())!.width;
  const marks = page.getByRole('separator', { name: 'Width of the column Marks' });
  await marks.focus();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
  expect((await title.boundingBox())!.width).toBeGreaterThan(titleBefore);
  // A title that is cut shows all of it in the hint popup. (The list takes the whole width of the page, no detail
  // beside it: a window of the width it had then cuts the titles.)
  await page.setViewportSize({ width: 800, height: 720 });
  await page.getByRole('separator', { name: 'Width of the column ID' }).focus();
  for (let i = 0; i < 30; i += 1) await page.keyboard.press('ArrowRight');
  const cut = page.locator('button.row .title').filter({ hasText: /.{20,}/ }).first();
  await cut.hover();
  const full = (await cut.textContent()) ?? '';
  await expect(page.locator('#hint-tip')).toHaveText(full);
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the warnings of the plan are folded when the page opens, and the stages fold one step at a time and stay so', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  // The warnings: their head with the count, the list only on a press.
  const warnings = page.getByRole('group', { name: 'Warnings of the plan' });
  await expect(warnings.locator('summary')).toHaveText(/Warnings of the plan \(\d+\)/);
  const cycle = warnings.getByText('lib.nvim/cyc-a', { exact: false }).first();
  await expect(cycle).toBeHidden();
  // The explaining icon is there while the tile is folded, and it is a small round button, not the width of the tile.
  const about = page.getByRole('button', { name: 'Explanation: Warnings of the plan' });
  await expect(about).toBeVisible();
  const folded = await about.boundingBox();
  expect(folded!.width).toBeLessThan(40);
  await warnings.locator('summary').click();
  await expect(cycle).toBeVisible();
  const unfolded = await about.boundingBox();
  expect(unfolded!.width).toBeLessThan(40);

  const stages = page.getByRole('region', { name: 'Stages' });
  const first = stages.locator('.stage').first();
  const key = await first.getAttribute('data-stage');
  const name = key === 'cycle' ? 'Without a stage' : `Stage ${key}`;
  const tasks = first.locator('li');
  const height = (await first.boundingBox())!.height;
  await expect(tasks.first()).toBeVisible();
  // Open, then its head only, then a narrow strip, then open again.
  await first.getByRole('button', { name: `Fold ${name}`, exact: true }).click();
  await expect(tasks).toHaveCount(0);
  expect((await first.boundingBox())!.height).toBeLessThan(height);
  const width = (await first.boundingBox())!.width;
  await first.getByRole('button', { name: `Fold ${name} to a narrow strip` }).click();
  expect((await first.boundingBox())!.width).toBeLessThan(width / 2);
  expect(await violations(page)).toEqual([]);
  // Kept over a reload.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Stages' }).locator('.stage').first()).toBeVisible();
  await expect(page.locator(`.stage[data-stage="${key}"]`)).toHaveClass(/narrow/);
  await page.locator(`.stage[data-stage="${key}"]`).getByRole('button', { name: `Open ${name}` }).click();
  await expect(page.locator(`.stage[data-stage="${key}"] li`).first()).toBeVisible();
  // The button for all of them folds every stage, and the next press makes them narrow strips.
  await page.getByRole('button', { name: 'Fold all stages', exact: true }).click();
  await expect(page.locator('.stages li')).toHaveCount(0);
  await page.getByRole('button', { name: 'Fold all stages to a narrow strip' }).click();
  await expect(page.locator('.stage:not(.narrow)')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open all stages' }).click();
  await expect(page.locator('.stage.folded')).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a column of the board folds to its head and to a narrow strip, the others take its room, and it stays so', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Board');
  const column = (name: string) => page.getByRole('region', { name, exact: true });
  const open = column('open');
  await expect(open.locator('.card').first()).toBeVisible();
  const parkedX = (await column('parked').boundingBox())!.x;
  await open.getByRole('button', { name: 'Fold open', exact: true }).click();
  await expect(open.locator('.card')).toHaveCount(0);
  await open.getByRole('button', { name: 'Fold open to a narrow strip' }).click();
  // The narrow column gives its width to the others: the column after it moves up beside it.
  expect((await open.boundingBox())!.width).toBeLessThan(80);
  expect((await column('parked').boundingBox())!.x).toBeLessThan(parkedX - 30);
  expect(await violations(page)).toEqual([]);
  await page.reload();
  await expect(page.getByRole('region', { name: 'open', exact: true })).toHaveClass(/narrow/);
  await page.getByRole('region', { name: 'open', exact: true }).getByRole('button', { name: 'Open open' }).click();
  await expect(page.getByRole('region', { name: 'open', exact: true }).locator('.card').first()).toBeVisible();
  expect(consoleProblems.get(page)).toEqual([]);
});

test('h and l on the board pass a folded column: the selection never lands on a card that is not drawn', async ({ page }) => {
  await pair(page);
  await chooseView(page, 'View', 'Board');
  const column = (name: string) => page.getByRole('region', { name, exact: true });
  await expect(column('blocked').locator('.card').first()).toBeVisible();
  await column('decision').getByRole('button', { name: 'Fold decision', exact: true }).click();
  await expect(column('decision').locator('.card')).toHaveCount(0);
  await selectCard(page, column('doing').locator('.card').first());
  await expect(column('doing').locator('[aria-current="true"]')).toHaveCount(1);
  await page.keyboard.press('l');
  // Past the folded column to the next one that shows its cards.
  await expect(column('blocked').locator('[aria-current="true"]')).toHaveCount(1);
  await page.keyboard.press('h');
  await expect(column('doing').locator('[aria-current="true"]')).toHaveCount(1);
});

test('a tile of today and the list take the size their grip is dragged to, keep it, and give it back', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Today');
  const tile = page.getByRole('region', { name: 'Waits for you' });
  await expect(tile).toBeVisible();
  const toggle = tile.getByRole('button', { name: 'Change the size of Waits for you' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  // The grip is the browser's, in the lower right corner.
  const before = (await tile.boundingBox())!;
  await page.mouse.move(before.x + before.width - 3, before.y + before.height - 3);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width + 60, before.y + before.height + 90, { steps: 6 });
  await page.mouse.up();
  const after = (await tile.boundingBox())!;
  expect(after.height).toBeGreaterThan(before.height + 60);
  expect(await violations(page)).toEqual([]);
  // Kept over a reload, without the grip.
  await page.reload();
  const again = page.getByRole('region', { name: 'Waits for you' });
  await expect(again).toBeVisible();
  expect(Math.abs((await again.boundingBox())!.height - after.height)).toBeLessThan(2);
  const toggleAgain = again.getByRole('button', { name: 'Change the size of Waits for you' });
  await expect(toggleAgain).toHaveAttribute('aria-pressed', 'false');
  // The size of the layout back.
  await toggleAgain.click();
  await again.getByRole('button', { name: 'Give Waits for you the size of the layout back' }).click();
  expect(Math.abs((await again.boundingBox())!.height - before.height)).toBeLessThan(2);

  // The keyboard: the arrow keys on the size button move the lower right corner, one step per press.
  await toggleAgain.focus();
  const keyed = (await again.boundingBox())!;
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => Math.round((await again.boundingBox())!.height - keyed.height)).toBe(48);
  expect(Math.round((await again.boundingBox())!.width - keyed.width)).toBe(-16);
  // The grip stops at the smallest size a block is kept at: it does not shrink further and jump back on release.
  const small = (await again.boundingBox())!;
  await page.mouse.move(small.x + small.width - 3, small.y + small.height - 3);
  await page.mouse.down();
  await page.mouse.move(small.x - 400, small.y - 400, { steps: 6 });
  const held = (await again.boundingBox())!;
  await page.mouse.up();
  expect(held.width).toBeGreaterThanOrEqual(160 - 1);
  expect(held.height).toBeGreaterThanOrEqual(80 - 1);
  const released = (await again.boundingBox())!;
  expect(Math.abs(released.height - held.height)).toBeLessThan(2);
  expect(Math.abs(released.width - held.width)).toBeLessThan(2);

  // The list: made lower, it scrolls in itself.
  await showList(page);
  const sizeList = page.getByRole('button', { name: 'Change the size of the list' });
  await sizeList.click();
  const list = page.locator('.sizing').first();
  // The grip is at the lower end of the list.
  await list.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  const box = (await list.boundingBox())!;
  await page.mouse.move(box.x + box.width - 3, box.y + box.height - 3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 3, box.y + box.height - 200, { steps: 6 });
  await page.mouse.up();
  expect((await list.boundingBox())!.height).toBeLessThan(box.height - 40);
  await page.reload();
  await expect(page.locator('button.row').first()).toBeVisible();
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('tasks-desktop.sizes') ?? '{}') as object);
  expect(Object.keys(kept)).toContain('list');
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a change in the vault arrives and the selection stays', async ({ page }) => {
  await pair(page);
  await showList(page);
  await open(page, 'lib.nvim/beta');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'beta.md');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace(/^title: (.*)$/m, 'title: $1 CHANGED'));
  await expect(page.locator('aside.detail .task-title')).toContainText('CHANGED', {
    timeout: 8000,
  });
  await expect(page.locator('button.row[aria-current="true"]')).toContainText('lib.nvim/beta');
  writeFileSync(file, text);
});

test('the list comes from the cache before the hub answers', async ({ page }) => {
  await pair(page);
  await showList(page);
  // The cache is written once the classes are known: wait for the entry itself, not for a fixed time.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const open = indexedDB.open('tasks-desktop', 1);
            open.onerror = () => resolve(false);
            open.onupgradeneeded = () => open.result.createObjectStore('list');
            open.onsuccess = () => {
              const db = open.result;
              try {
                const get = db.transaction('list').objectStore('list').get('current');
                get.onsuccess = () => resolve(get.result !== undefined);
                get.onerror = () => resolve(false);
              } catch {
                resolve(false);
              } finally {
                db.close();
              }
            };
          }),
      ),
    )
    .toBe(true);
  // From now on the hub answers nothing until the list is seen: what shows can only be the cache. Held, not delayed
  // by a fixed time: a loaded runner then needs longer, never gets a list from the hub (before: the hub 1.5 s late
  // and the list within 1.4 s, a race on a busy machine).
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/**', async (route) => {
    await held;
    // A call still held when the test ends (the page asks on its own, too) has nowhere to go: the unroute below has
    // let it through already, and its `continue` then throws "Route is already handled!" (CI run 43661612407).
    await route.continue().catch(() => undefined);
  });
  // What the page got from the hub before it showed the list: every call it made from here on, answered (counted in the
  // page, not in the route: that one counts only after the hold, which is never before the list).
  const asked = new Set<import('@playwright/test').Request>();
  let answered = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) asked.add(request);
  });
  page.on('response', (response) => {
    if (asked.has(response.request())) answered++;
  });
  await page.reload();
  const started = Date.now();
  await chooseView(page, 'View', 'List');
  await expect(page.locator('button.row').first()).toBeVisible();
  console.log(`first list after reload, the hub held: ${Date.now() - started} ms`);
  await expect(page.locator('.banner')).toContainText('last known list');
  expect(answered).toBe(0);
  release();
  await page.unroute('**/api/**');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`no accessibility violations in ${scheme}: today, list and detail`, async ({ page }) => {
    // Eight runs of axe: about 8 s here, but with another repository's job on the same machine a single run took 5 to
    // 8 s and the 30 s of a test ran out while the work went on (test.slow gives three times as much).
    test.slow();
    await page.emulateMedia({ colorScheme: scheme });
    await pair(page);
    // Today waits for `next`.
    await expect(page.getByText('Next task')).toBeVisible();
    await expect(page.locator('.tile').first()).toBeVisible();
    const today = await new AxeBuilder({ page }).analyze();
    expect(today.violations, JSON.stringify(today.violations, null, 1)).toEqual([]);

    await showList(page);
    await open(page, 'lib.nvim/alpha');
    await expect(page.locator('aside.detail .prose')).toBeVisible();
    const list = await new AxeBuilder({ page }).analyze();
    expect(list.violations, JSON.stringify(list.violations, null, 1)).toEqual([]);

    // Content that scrolls: a long code line and a wide table.
    await open(page, 'lib.nvim/wide-content');
    await expect(page.locator('aside.detail .prose table')).toBeVisible();
    const wide = await new AxeBuilder({ page }).analyze();
    expect(wide.violations, JSON.stringify(wide.violations, null, 1)).toEqual([]);

    // The plan view: stages, a path, tags in the accent colour.
    await chooseView(page, 'View', 'Plan');
    await expect(page.getByRole('region', { name: 'Stages' })).toBeVisible();
    const plan = await new AxeBuilder({ page }).analyze();
    expect(plan.violations, JSON.stringify(plan.violations, null, 1)).toEqual([]);

    // The board, and the command palette over it.
    await chooseView(page, 'View', 'Board');
    await expect(page.getByRole('group', { name: 'Board' })).toBeVisible();
    await expectAccessible(page, 'the board');
    // Hover and focus show the colours of the app's palette (the accent, the focus ring): no violation either.
    await page.getByRole('menubar').getByRole('menuitem').first().hover();
    await expectAccessible(page, `the board with the pointer on the menu bar (${scheme})`);
    await page.locator('.card').first().focus();
    await expect(page.locator('.card').first()).toBeFocused();
    await expectAccessible(page, `the board with a card in focus (${scheme})`);
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await expectAccessible(page, 'the command palette');
    await page.keyboard.press('Escape');
  });
}

test('the page loads only the language it shows, and the other one when the person switches to it', async ({ page }) => {
  const words: string[] = [];
  page.on('request', (request) => {
    const name = /\/assets\/(i18n-(?:de|en))-[^/]+\.js$/.exec(new URL(request.url()).pathname)?.[1];
    if (name) words.push(name);
  });
  // The German words are held until the page has been looked at while they are on their way.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/assets\/i18n-de-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  await pair(page);
  const bar = page.getByRole('menubar').getByRole('menuitem');
  await expect(bar).toHaveText(['Work', 'Project', /^\W*View$/, 'Plan', 'Review', 'Office', 'Lists', 'Documents', 'Learning plans', 'Options', 'Help']);
  expect(words).toEqual(['i18n-en']);
  await toggleOption(page, 'Deutsch');
  await expect.poll(() => words).toEqual(['i18n-en', 'i18n-de']);
  // While German loads, the page stays English: never a key in place of a word.
  await expect(bar).toHaveText(['Work', 'Project', /^\W*View$/, 'Plan', 'Review', 'Office', 'Lists', 'Documents', 'Learning plans', 'Options', 'Help']);
  release();
  await expect(bar).toHaveText(['Arbeit', 'Projekt', /^\W*Ansicht$/, 'Planen', 'Prüfen', 'Office', 'Listen', 'Dokumente', 'Lernpläne', 'Optionen', 'Hilfe']);
  // A reload starts in German, with the German words alone.
  await page.unroute(/\/assets\/i18n-de-[^/]+\.js$/);
  words.length = 0;
  await page.reload();
  await expect(bar).toHaveText(['Arbeit', 'Projekt', /^\W*Ansicht$/, 'Planen', 'Prüfen', 'Office', 'Listen', 'Dokumente', 'Lernpläne', 'Optionen', 'Hilfe']);
  expect(words).toEqual(['i18n-de']);
  // Back to English for the tests after this one in the same profile.
  await setOption(page, 'lang', 'English');
  await expect(bar).toHaveText(['Work', 'Project', /^\W*View$/, 'Plan', 'Review', 'Office', 'Lists', 'Documents', 'Learning plans', 'Options', 'Help']);
});

test('the German page has no violations either', async ({ page }) => {
  await pair(page);
  await toggleOption(page, 'Deutsch');
  await expect(page.getByRole('menuitem', { name: 'Ansicht' })).toBeVisible();
  // The name of the app is a name: it stays "Tasks" in German. The menus: the appearance is in the view,
  // the vaults in the project, and the language is in the options.
  // The mark alone, its name for a screen reader, the name and the version in the hint (a build has a version, and a word was never there twice).
  await expect(page.locator('.kit-brand')).toHaveText('');
  await expect(page.locator('.kit-brand')).toHaveAttribute('aria-label', 'Tasks');
  await expect(page.locator('.kit-brand')).toHaveAttribute('data-hint', /^Tasks \d+\.\d+\.\d+/);
  // Its icon is really drawn: the policy of the page lets it through.
  await expect.poll(() => page.locator('.kit-brand img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  const bar = page.getByRole('menubar').getByRole('menuitem');
  await expect(bar).toHaveText(['Arbeit', 'Projekt', /^\W*Ansicht$/, 'Planen', 'Prüfen', 'Office', 'Listen', 'Dokumente', 'Lernpläne', 'Optionen', 'Hilfe']);
  await showListDe(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations, JSON.stringify(result.violations, null, 1)).toEqual([]);
  // The region of the hint popup is named in German too: the word comes from the page, not from the kit.
  await chooseView(page, 'View', 'Plan');
  await page.locator('.chips .info').focus();
  await expect(page.getByRole('region', { name: 'Erklärung', exact: true })).toBeAttached();
  await page.keyboard.press('Escape');
  await chooseView(page, 'Ansicht', 'Board');
  await expect(page.getByRole('group', { name: 'Board' })).toBeVisible();
  await expectAccessible(page, 'the board, German');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Befehlspalette' })).toBeVisible();
  await expectAccessible(page, 'the command palette, German');
  await page.keyboard.press('Escape');
});

async function showListDe(page: Page): Promise<void> {
  await chooseView(page, 'Ansicht', 'Liste');
  await expect(page.locator('button.row').first()).toBeVisible();
}

test('a key that is not part of the chord is left alone', async ({ page }) => {
  await pair(page);
  await page.locator('body').click();
  await page.keyboard.press('g');
  await page.keyboard.press('Tab');
  // Tab moved the focus: it was not swallowed by the chord.
  const tag = await page.evaluate(() => document.activeElement?.tagName);
  expect(tag).not.toBe('BODY');
  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(page.locator('button.row').first()).toBeVisible();
});

test('the overview is at the top right, tiles can be put away, choices combine', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await expect(page.getByText('Next task')).toBeVisible();

  // The counts stand to the right of the work and in view without scrolling.
  const overview = page.locator('aside.overview');
  await expect(overview).toBeVisible();
  const box = await overview.boundingBox();
  const size = page.viewportSize();
  expect(box && size && box.x > size.width / 2 && box.y < size.height / 2).toBe(true);

  // A tile can be put away; it stays away after a reload.
  await page.getByRole('button', { name: 'Hide this tile' }).first().click();
  await expect(overview).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Next task')).toBeVisible();
  await expect(overview).toHaveCount(0);
  // The way back is an icon with the count; the words are its hint and its name.
  const hiddenTiles = page.getByRole('button', { name: /Hidden tiles \(1\)/ });
  await expect(hiddenTiles).toHaveText('1');
  await hiddenTiles.hover();
  await expect(page.locator('#hint-tip')).toHaveText('Hidden tiles (1): show again');
  await hiddenTiles.click();
  await expect(overview).toBeVisible();

  // The name of a choice is the button, not an option of it.
  await showList(page);
  const status = page.getByRole('button', { name: 'Status', exact: true });
  await status.click();
  await expect(page.getByRole('checkbox', { name: 'Status' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'doing' }).check();
  await page.getByRole('checkbox', { name: 'open', exact: true }).check();
  await expect(page.getByRole('button', { name: 'Status: 2' })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('checkbox', { name: 'doing' })).toHaveCount(0);
});

test('the tiles of the overview can be put in another order with the keys, the order stays, and is reset', async ({ page }) => {
  // The tiles are drawn as their data arrives, the last of it being the next task, asked after the list: the order is
  // read once that answer is in (a signal, not a pause), and every later look polls until it holds.
  const nextRead = () => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/tasks/next');
  let read = nextRead();
  await pair(page);
  await read;
  await expect(page.getByText('Next task')).toBeVisible();
  const order = () => page.locator('section[data-tile]:has(button.grip)').evaluateAll((els) =>
    els.map((e) => ({ e, r: e.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left).map(({ e }) => (e as HTMLElement).dataset.tile));
  const shown = (await order()) as string[];
  expect(shown.length).toBeGreaterThan(1);
  // Only the two tiles moved are compared, as in the drag test below: a test of another worker can make a tile appear
  // meanwhile in the shared vault (a task parked: the tile "parked", CI run 49242901777), which changes the whole order
  // and the count of the tiles, but not the order of these two.
  const [first, second] = shown as [string, string];
  const two = async () => ((await order()) as string[]).filter((tile) => tile === first || tile === second);
  const before = [first, second];
  const after = [second, first];

  // The first block goes one place down: the grip takes the arrow key and a screen reader hears where it is now.
  const grip = page.locator(`section[data-tile="${first}"] button.grip`);
  await grip.focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(two).toEqual(after);
  await expect(page.locator('p.sr-only[aria-live]')).toContainText(/is now number 2 of \d+/);
  await expect(grip).toBeFocused();

  // The order is remembered, and goes back to the standard on request.
  read = nextRead();
  await page.reload();
  await read;
  await expect.poll(two).toEqual(after);
  await page.getByRole('button', { name: 'Reset the order of the tiles' }).click();
  await expect.poll(two).toEqual(before);
  await expect(page.getByRole('button', { name: 'Reset the order of the tiles' })).toHaveCount(0);

  // A tap does the same as the arrow key (a touch screen cannot drag): the down button of the first block, then the
  // menu entry of the View menu puts the standard order back.
  await page.locator(`section[data-tile="${first}"] button[data-nudge="down"]`).click();
  await expect.poll(two).toEqual(after);
  await page.locator(`section[data-tile="${first}"] button[data-nudge="up"]`).click();
  await expect.poll(two).toEqual(before);
  await page.locator(`section[data-tile="${first}"] button[data-nudge="down"]`).click();
  await expect.poll(two).toEqual(after);
  await page.getByRole('menuitem', { name: 'Options' }).click();
  await page.getByRole('menuitem', { name: 'Reset the order of the tiles' }).click();
  await expect.poll(two).toEqual(before);
  await page.getByRole('menuitem', { name: 'Options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Reset the order of the tiles' })).toBeDisabled();
});

test('a tile of the overview is dragged by its grip with the mouse onto another, and the order stays', async ({ page }) => {
  // The part of the hand check that was left (tasks-desktop/hand-pruefung-kacheln-der-uebersicht-und-filter-im-echten-ta):
  // the keys and the buttons are tested above, this is the drag with the mouse.
  const nextRead = () => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/tasks/next');
  let read = nextRead();
  await pair(page);
  await read;
  await expect(page.getByText('Next task')).toBeVisible();
  const order = () => page.locator('section[data-tile]:has(button.grip)').evaluateAll((els) =>
    els.map((e) => ({ e, r: e.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left).map(({ e }) => (e as HTMLElement).dataset.tile));
  const shown = (await order()) as string[];
  expect(shown.length).toBeGreaterThan(1);
  // Only the two tiles dragged are compared: a test of another worker can make a tile appear meanwhile in the shared
  // vault (a task parked: the tile "parked", CI run 48196761692), which changes the whole order but not theirs.
  const [first, second] = shown as [string, string];
  const two = async () => ((await order()) as string[]).filter((tile) => tile === first || tile === second);
  // Down: the first tile onto the second puts it after the second.
  await page.locator(`section[data-tile="${first}"] button.grip`).dragTo(page.locator(`section[data-tile="${second}"]`));
  await expect.poll(two).toEqual([second, first]);
  read = nextRead();
  await page.reload();
  await read;
  await expect.poll(two).toEqual([second, first]);
  // Up: it goes back before the one it was dropped on.
  await page.locator(`section[data-tile="${first}"] button.grip`).dragTo(page.locator(`section[data-tile="${second}"]`));
  await expect.poll(two).toEqual([first, second]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('Tasks, Next task opens the task that the tile Next task shows, not the pick of an agent', async ({ page }) => {
  await pair(page);
  const id = (await page.locator('section[data-tile="next"] p.id code').textContent())?.trim() ?? '';
  expect(id).not.toBe('');
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Next task', exact: true }).click();
  await expect(page.locator('aside.detail')).toContainText(id);
  await expect(page.locator('button.row[aria-current="true"], button.row.selected').first()).toBeVisible();
});

test('the explanations of the vault and of the graph are reachable with the keyboard: one info button each', async ({ page }) => {
  await pair(page);
  const tip = page.locator('#hint-tip');

  // The vaults dialog: the "read now" tag explained on hover now has an info button beside the title.
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Manage vaults ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vaults' });
  const vaultInfo = dialog.getByRole('button', { name: /Explanation/ });
  await vaultInfo.focus();
  await expect(tip).toHaveText(/The vault the hub reads now/);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // The graph of a task: one stop with the words of the directions, the count, a circle, the wait line.
  await showList(page);
  await page.locator('button.row').first().click();
  await page.getByRole('button', { name: 'What do I need for this?' }).click();
  const graph = page.locator('section.graph');
  await expect(graph).toBeVisible();
  const graphInfo = graph.getByRole('button', { name: /Explanation/ });
  await graphInfo.focus();
  await expect(tip).toContainText('has to wait for');
  await expect(graphInfo).toHaveAccessibleDescription(/longest chain/);
});

test('the start page has a small summary of today: tasks finished, made and changed', async ({ page }) => {
  await pair(page);
  const card = page.locator('section[data-tile="daily"]');
  await expect(card).toBeVisible();
  await expect(card.getByRole('heading', { name: /Today/ })).toBeVisible();
  const figure = async (name: string): Promise<number> => {
    const text = (await card.locator(`li[data-figure="${name}"] .num`).textContent())?.trim() ?? '';
    return Number(text);
  };
  await expect.poll(async () => Number.isNaN(await figure('finished'))).toBe(false);
  const before = { finished: await figure('finished'), created: await figure('created') };

  // A task that is made now is new today ...
  await page.keyboard.press('c');
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog).toBeVisible();
  const title = `Daily figures ${Date.now()}`;
  await dialog.getByLabel('Title').fill(title);
  await dialog.locator('select').first().selectOption('lib.nvim');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // Making a task shows it in the list, in its float: back to the start page.
  await closeFloat(page);
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Today', exact: true }).click();
  await expect.poll(() => figure('created')).toBe(before.created + 1);

  // ... and finished today when it is finished (the engine counts the Backlog).
  await showList(page);
  await page.locator('button.row', { hasText: title }).first().click();
  await page.locator('aside.detail').getByRole('button', { name: 'Done', exact: true }).click();
  const done = page.getByRole('dialog', { name: 'Finish this task?' });
  await done.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(done).toHaveCount(0);
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Today', exact: true }).click();
  await expect.poll(() => figure('finished')).toBe(before.finished + 1);

  // The tile can be hidden like the others, and comes back.
  await card.getByRole('button', { name: /Hide/ }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: /Hidden tiles/ }).click();
  await expect(card).toBeVisible();
});

test('the tile Today counts only the tasks the filter of the list keeps: finished, made and changed, and says it is filtered', async ({ page }) => {
  const { vault } = state();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // Two finished today and one made today, all found by one word of their titles (the tests share the vault).
  const files = [
    [join(vault, 'lib.nvim', 'Backlog', 'FEATURES', `${today}_e2e-dailyfilter-d001.md`), `---\ntitle: Dailyfilter d001\nstatus: done\nkind: task\neffort: XS\ncreated: ${today}\nupdated: ${today}\n---\n\nFinished today.\n`],
    [join(vault, 'nvim-config', 'Backlog', 'FEATURES', `${today}_e2e-dailyfilter-d002.md`), `---\ntitle: Dailyfilter d002\nstatus: done\nkind: bug\neffort: M\ncreated: ${today}\nupdated: ${today}\n---\n\nFinished today too.\n`],
    [join(vault, 'lib.nvim', 'ROADMAP', 'tasks', 'e2e-dailyfilter-o001.md'), `---\ntitle: Dailyfilter o001\nstatus: open\nkind: task\ncreated: ${today}\nupdated: ${today}\n---\n\nMade today.\n`],
  ] as const;
  try {
    for (const [path, text] of files) {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
    await pair(page);
    const card = page.locator('section[data-tile="daily"]');
    const figure = (name: string) => card.locator(`li[data-figure="${name}"] .num`);
    await expect(figure('finished')).toHaveText(/^\d+$/);
    await expect(card.locator('[data-filtered]')).toHaveCount(0);

    // The search box is the list's: the word is typed there, and the start page counts with it.
    const search = async (word: string) => {
      // The list may show no row (the word finds no open task): not `showList`, which waits for one.
      await chooseView(page, 'View', 'List');
      await page.getByRole('searchbox', { name: /search/i }).first().fill(word);
      await chooseView(page, 'View', 'Today');
    };

    // The word of the titles: two finished, one made, none changed - and the tile says that it is filtered.
    await search('Dailyfilter');
    await expect(card.locator('[data-filtered]')).toHaveText('Filtered');
    await expect(figure('finished')).toHaveText('2');
    // "Made" counts every task made in the period, the finished ones too (the engine's `finished_created`): the one open
    // and the two finished, all created today.
    await expect(figure('created')).toHaveText('3');
    await expect(figure('changed')).toHaveText('0');
    // A narrower word: the open one made today is out, the two finished stay, and they were made today as well.
    await search('Dailyfilter d00');
    await expect(figure('finished')).toHaveText('2');
    await expect(figure('created')).toHaveText('2');
    await expectAccessible(page, 'the tile Today, filtered');

    // The filter cleared: every task of the vault again, at least the two of the test.
    await search('');
    await expect(card.locator('[data-filtered]')).toHaveCount(0);
    await expect.poll(async () => Number((await figure('finished').textContent())?.trim())).toBeGreaterThanOrEqual(2);
  } finally {
    for (const [path] of files) removeFile(path);
  }
});

test('a number of the tile Today opens the tasks it counts in a float; the title opens all three, and the made ones open in the list', async ({ page }) => {
  const { vault } = state();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // One finished, one made and one changed today, all found by one word of their titles (the tests share the vault).
  const files = [
    [join(vault, 'lib.nvim', 'Backlog', 'FEATURES', `${today}_e2e-dailylist-d001.md`), `---\ntitle: Dailylist d001\nstatus: done\nkind: task\neffort: XS\ncreated: ${today}\nupdated: ${today}\n---\n\nFinished today.\n`],
    [join(vault, 'lib.nvim', 'ROADMAP', 'tasks', 'e2e-dailylist-o001.md'), `---\ntitle: Dailylist o001\nstatus: open\nkind: task\ncreated: ${today}\nupdated: ${today}\n---\n\nMade today.\n`],
    [join(vault, 'lib.nvim', 'ROADMAP', 'tasks', 'e2e-dailylist-c001.md'), `---\ntitle: Dailylist c001\nstatus: open\nkind: task\ncreated: 2020-01-01\nupdated: ${today}\n---\n\nChanged today.\n`],
  ] as const;
  try {
    for (const [path, text] of files) {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
    await pair(page);
    await chooseView(page, 'View', 'List');
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Dailylist');
    await chooseView(page, 'View', 'Today');
    const card = page.locator('section[data-tile="daily"]');
    // The figure counts the open one made today and the finished one made today (`finished_created`); the float lists only
    // the open ones: the finished one is counted there, and listed in the group "finished".
    await expect(card.locator('li[data-figure="created"] .num')).toHaveText('2');
    const float = page.locator('dialog.daily-list');
    const rows = (group: string) => float.locator(`section[data-group="${group}"] li[data-task]`);

    // "new": the one made today, not the one changed today. Esc closes.
    await card.getByRole('button', { name: /^Show the 2 new,/ }).click();
    await expect(float).toBeVisible();
    await expect(rows('created')).toHaveText([/Dailylist o001/]);
    await expect(float.locator('section[data-group]')).toHaveCount(1);
    await expectAccessible(page, 'the float of the tile Today');
    await page.keyboard.press('Escape');
    await expect(float).toBeHidden();

    // "changed": the older one changed today, without the one made today.
    await card.getByRole('button', { name: /^Show the 1 changed,/ }).click();
    await expect(rows('changed')).toHaveText([/Dailylist c001/]);
    await page.keyboard.press('Escape');

    // "finished": the one of the Backlog.
    await card.getByRole('button', { name: /^Show the 1 finished,/ }).click();
    await expect(rows('finished')).toHaveText([/Dailylist d001/]);
    await page.keyboard.press('Escape');

    // The title: the three groups of the period together.
    // The title keeps its name as a heading ("Today" and the day): the button is named by its text.
    await card.getByRole('heading', { name: /Today/ }).getByRole('button').click();
    await expect(float.locator('section[data-group]')).toHaveCount(3);
    await expect(rows('finished')).toHaveText([/Dailylist d001/]);
    await expect(rows('created')).toHaveText([/Dailylist o001/]);
    await expect(rows('changed')).toHaveText([/Dailylist c001/]);

    // "Open in the list" of the made ones: the list with the filter and the made day, the made one alone.
    await float.locator('section[data-group="created"] button[data-list]').click();
    await expect(float).toBeHidden();
    await expect(page.locator('button.row')).toHaveText([/Dailylist o001/]);
  } finally {
    for (const [path] of files) removeFile(path);
  }
});

test('the float of the tile Today lists a task finished twice once per file, and the page keeps working', async ({ page }) => {
  const { vault } = state();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // The same task in two files of the Backlog (finished, opened again, finished again): one id, two files.
  const files = [
    [join(vault, 'lib.nvim', 'Backlog', 'FEATURES', `${today}_e2e-dailytwice-t001.md`), `---\ntitle: Dailytwice t001\nstatus: done\nkind: task\ncreated: ${today}\nupdated: ${today}\n---\n\nFinished first.\n`],
    [join(vault, 'lib.nvim', 'Backlog', 'TASKS', `${today}_e2e-dailytwice-t001.md`), `---\ntitle: Dailytwice t001\nstatus: done\nkind: task\ncreated: ${today}\nupdated: ${today}\n---\n\nFinished again.\n`],
  ] as const;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    for (const [path, text] of files) {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
    await pair(page);
    await chooseView(page, 'View', 'List');
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Dailytwice');
    await chooseView(page, 'View', 'Today');
    const card = page.locator('section[data-tile="daily"]');
    await expect(card.locator('li[data-figure="finished"] .num')).toHaveText('2');
    await card.getByRole('button', { name: /^Show the 2 finished,/ }).click();
    const float = page.locator('dialog.daily-list');
    await expect(float.locator('section[data-group="finished"] li[data-task]')).toHaveText([/Dailytwice t001/, /Dailytwice t001/]);
    await page.keyboard.press('Escape');
    await expect(float).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    for (const [path] of files) removeFile(path);
  }
});

test('the capture dialog writes after, plan, phase, due and start into the file', async ({ page }) => {
  await pair(page);
  await closeFloat(page);
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press('c');
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  const title = `Capture relations ${Date.now()}`;
  await dialog.getByLabel('Title').fill(title);
  await dialog.locator('select').first().selectOption('lib.nvim');
  await dialog.getByLabel('Due').fill('2026-09-01');
  await dialog.getByLabel('Start').fill('2026-08-01');
  await dialog.getByText('More fields', { exact: true }).click();
  await dialog.getByLabel('After').fill('lib.nvim/alpha');
  // The plan and its phase are chosen from the engine's lists (`PickField`): searched by the id, chosen with Enter.
  await dialog.locator('button[data-field="plan"]').click();
  await dialog.getByRole('combobox', { name: 'Search plans' }).fill('lib.nvim/the-plan');
  await dialog.getByRole('combobox', { name: 'Search plans' }).press('Enter');
  await expect(dialog.locator('button[data-field="plan"]')).not.toHaveText(/No plan/);
  await dialog.locator('button[data-field="phase"]').click();
  await dialog.getByRole('combobox', { name: 'Search phases' }).fill('build');
  await dialog.getByRole('combobox', { name: 'Search phases' }).press('Enter');
  await expect(dialog.locator('button[data-field="phase"]')).toHaveText(/build/);
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: WRITE_BUDGET });
  await expect(taskFloat(page).locator('aside.detail .task-title')).toHaveText(title, { timeout: WRITE_BUDGET });
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const file = readdirSync(dir).find((name) => readFileSync(join(dir, name), 'utf8').includes(`title: ${title}`));
  expect(file, 'the task file was written').toBeDefined();
  const text = readFileSync(join(dir, file!), 'utf8');
  expect(text).toContain('plan: lib.nvim/the-plan');
  expect(text).toContain('phase: build');
  expect(text).toContain('after: [lib.nvim/alpha]');
  expect(text).toContain('due: 2026-09-01');
  expect(text).toContain('start: 2026-08-01');

  // The dates the detail shows are the ones of the file.
  await expect(taskFloat(page).locator('input[data-field="due"]')).toHaveValue('2026-09-01');
  await closeFloat(page);

  // The task lies in the plan that connects two areas: left in the shared vault it adds a link and the counts of the
  // connections tests are off by one. Its file is taken away again (the hub reads the folder anew).
  removeFile(join(dir, file!));
});

test('a routine: the detail sets its interval and rhythm, finishing it names the next round, and Next task says it is later', async ({ page }) => {
  await prepare(page);
  await pair(page);
  await showList(page);
  const title = `Routine e2e ${Date.now()}`;
  await capture(page, title, { keep: true });
  const detail = taskFloat(page).locator('aside.detail');
  const day = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  const today = day(now);
  const nextDue = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const file = readdirSync(dir).find((name) => readFileSync(join(dir, name), 'utf8').includes(`title: ${title}`));
  expect(file, 'the task file was written').toBeDefined();
  const slug = file!.replace(/\.md$/, '');
  const round = join(dir, `${slug}-${nextDue}.md`);
  try {
    // No routine yet: the interval is offered, where it counts from is not.
    await expect(detail.locator('[data-field="repeat"]')).toHaveValue('');
    await expect(detail.locator('[data-field="repeat_from"]')).toHaveCount(0);
    await write(page, () => detail.locator('input[data-field="due"]').fill(today));
    await write(page, async () => {
      await detail.getByLabel('Repeats').fill('1w');
      await detail.getByLabel('Repeats').press('Tab');
    });
    await expect.poll(() => readFileSync(join(dir, file!), 'utf8')).toMatch(/^repeat: 1w$/m);
    await write(page, () => detail.getByLabel('Next round from').selectOption('due'));
    await expect.poll(() => readFileSync(join(dir, file!), 'utf8')).toMatch(/^repeat_from: due$/m);
    await expect(detail.locator('[data-field="repeat"]')).toHaveValue('1w');
    await expect(detail.locator('[data-field="repeat_from"]')).toHaveValue('due');

    // Finishing it says when the next round is due (a week after this round's due date: a fixed rhythm).
    await detail.getByRole('button', { name: 'Done', exact: true }).click();
    const done = page.getByRole('dialog', { name: 'Finish this task?' });
    await expect(done.getByText(`A routine: the next round starts, due ${nextDue}.`)).toBeVisible();
    // The float closes with the finished task: there is no detail left to wait for, only the answer.
    const finished = nextAnswer(page);
    await done.getByRole('button', { name: 'Finish', exact: true }).click();
    await finished;
    await expect(done).toHaveCount(0);
    await expect.poll(() => existsSync(round)).toBe(true);
    expect(readFileSync(round, 'utf8')).toMatch(new RegExp(`^start: ${nextDue}$`, 'm'));

    // The next round is ready but not before its start day: the tile Next task says the engine left it for later.
    await chooseView(page, 'View', 'Today');
    await expect(page.locator('section[data-tile="next"] .later')).toHaveText(
      /^Later: \d+ ready task\(s\) whose start day has not come yet\.$/,
    );
    expect(await violations(page)).toEqual([]);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    // The next round would be offered by Next task to the other tests a week from now; the finished round stays in
    // the backlog like any other finished task of the tests.
    removeFile(round);
    removeFile(join(dir, file!));
  }
});

test('a date typed into the detail digit by digit is written once, when the field is left', async ({ page }) => {
  await prepare(page);
  await pair(page);
  await showList(page);
  const title = `Typed date e2e ${Date.now()}`;
  await capture(page, title, { keep: true });
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const file = readdirSync(dir).find((name) => readFileSync(join(dir, name), 'utf8').includes(`title: ${title}`));
  expect(file, 'the task file was written').toBeDefined();
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops') writes.push(r.postData() ?? '');
  });
  const due = taskFloat(page).locator('aside.detail input[data-field="due"]');
  // Chrome orders the parts of the field by the language of the system, not of the page: the 11th of November is the
  // same in either order of day and month. On the way to 2027 it holds 0002, 0020 and 0202, each a valid date and a
  // `change`.
  await due.focus();
  await page.keyboard.type('11112027', { delay: 30 });
  await expect(due).toHaveValue('2027-11-11');
  // Give a write that should not be there the time to go out.
  await page.waitForTimeout(500);
  expect(writes, 'nothing is written while the date is typed').toEqual([]);
  // Tab first walks the parts of the field (where it lands after the year differs between the orders of the parts),
  // then leaves it: that is the one write.
  await write(page, () =>
    expect(async () => {
      await page.keyboard.press('Tab');
      await expect(due).not.toBeFocused({ timeout: 300 });
    }).toPass({ timeout: 5000 }),
  );
  expect(writes).toHaveLength(1);
  expect(writes[0]).toContain('"due":"2027-11-11"');
  await expect.poll(() => readFileSync(join(dir, file!), 'utf8')).toMatch(/^due: 2027-11-11$/m);
  await expect(due).toHaveValue('2027-11-11');
  expect(consoleProblems.get(page)).toEqual([]);
  await closeFloat(page);
});

test('a routine: its detail lists the finished rounds, and discarding it asks first that it ends the routine', async ({ page }) => {
  await prepare(page);
  await pair(page);
  await showList(page);
  const day = (offset: number): string => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const today = day(0);
  const stem = `routine-rounds-e2e-${Date.now()}`;
  const id = `lib.nvim/${stem}-${today}`;
  const current = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${stem}-${today}.md`);
  const backlog = join(state().vault, 'lib.nvim', 'Backlog', 'TASKS');
  const finished = join(backlog, `${day(-6)}_${stem}.md`);
  const front = (status: string, due: string, more = ''): string =>
    `---\ntitle: Routine rounds e2e\nstatus: ${status}\nrepeat: 1w\ndue: ${due}\n${more}created: ${day(-7)}\nupdated: ${day(-7)}\n---\n\nA routine of the tests.\n`;
  mkdirSync(backlog, { recursive: true });
  // The round finished six days ago (as `done` leaves it in the Backlog), and the round that is open now.
  writeFileSync(finished, front('done', day(-7), 'done_in: repo@abc1234\ncommits: [repo@abc1234, other@def5678]\n'));
  writeFileSync(current, front('open', today));
  try {
    await expect(page.locator('button.row', { hasText: id })).toHaveCount(1, { timeout: WRITE_BUDGET });
    await open(page, id);
    const detail = taskFloat(page).locator('aside.detail');
    // The history: the engine found the earlier round by the routine's stem, with its day, due date, end and commits.
    await expect(detail.getByRole('heading', { name: 'Earlier rounds' })).toBeVisible();
    await expect(detail.locator('li[data-round]')).toHaveCount(1);
    await expect(detail.locator(`li[data-round="lib.nvim/${stem}"]`)).toHaveText(
      `finished ${day(-6)} · due ${day(-7)} · done · repo@abc1234, other@def5678`,
    );
    await expect(detail.getByText('a routine: discarding it ends it, no further round comes')).toBeVisible();

    // Discarding asks first: it ends the routine. Keeping it writes nothing.
    await detail.locator('[data-field="reason"]').fill('no longer needed');
    await detail.getByRole('button', { name: 'Discard', exact: true }).click();
    const ask = detail.getByRole('group', { name: /Discarding it ends the routine/ });
    await expect(ask).toContainText('This task repeats (1w). Discarding it ends the routine: no further round comes.');
    expect(await violations(page)).toEqual([]);
    await ask.getByRole('button', { name: 'Keep it' }).click();
    await expect(ask).toHaveCount(0);
    expect(readFileSync(current, 'utf8')).toMatch(/^status: open$/m);
    await expect(detail.locator('[data-field="reason"]')).toHaveValue('no longer needed');

    // Enter in the box asks too, and a second Enter does not answer the question for the person.
    await detail.locator('[data-field="reason"]').press('Enter');
    await expect(ask).toBeVisible();
    await detail.locator('[data-field="reason"]').press('Enter');
    await expect(ask).toBeVisible();
    expect(readFileSync(current, 'utf8')).toMatch(/^status: open$/m);

    // Answered: the task is parked with the reason in its notes.
    await write(page, () => ask.getByRole('button', { name: 'Discard and end the routine' }).click());
    await expect.poll(() => readFileSync(current, 'utf8')).toMatch(/^status: parked$/m);
    await expect.poll(() => readFileSync(current, 'utf8')).toContain('Discarded: no longer needed');
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    removeFile(current);
    removeFile(finished);
  }
});

test('a ladder that waits for a finish: the detail names it and its round, the finish starts it, its last round ends it', async ({ page }) => {
  await prepare(page);
  await pair(page);
  await showList(page);
  const day = (offset: number): string => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const stem = `ladder-e2e-${Date.now()}`;
  const tasks = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const cause = join(tasks, `${stem}-cause.md`);
  const ladder = join(tasks, `${stem}-ladder.md`);
  const causeId = `lib.nvim/${stem}-cause`;
  const ladderId = `lib.nvim/${stem}-ladder`;
  const finishedCause = join(state().vault, 'lib.nvim', 'Backlog', 'TASKS', `${day(0)}_${stem}-cause.md`);
  const front = (title: string, more: string): string =>
    `---\ntitle: ${title}\nstatus: open\n${more}created: ${day(-1)}\nupdated: ${day(-1)}\n---\n\nA task of the tests.\n`;
  writeFileSync(cause, front('Ladder cause e2e', ''));
  writeFileSync(ladder, front('Ladder e2e', `repeat: 1w,4w,12w\nrepeat_after: ${causeId}\n`));
  try {
    await expect(page.locator('button.row', { hasText: ladderId })).toHaveCount(1, { timeout: WRITE_BUDGET });
    await open(page, ladderId);
    const detail = taskFloat(page).locator('aside.detail');
    // The ladder in the field Repeats, at its first round; it waits for the other task, which is a link to it.
    await expect(detail.locator('[data-field="repeat"]')).toHaveValue('1w,4w,12w');
    await expect(detail.locator('[data-repeat-round]')).toHaveText('(round 1 of 3)');
    await expect(detail.getByRole('heading', { name: 'Starts once this is finished' })).toBeVisible();
    await expect(detail.locator('[data-repeat-after]')).toContainText('once this is finished, its first round is due 1w later.');
    await expect(detail.locator('[data-repeat-after] button', { hasText: causeId })).toBeVisible();
    // Discarding names the ladder and its round; keeping it writes nothing.
    await detail.locator('[data-field="reason"]').fill('no longer needed');
    await detail.getByRole('button', { name: 'Discard', exact: true }).click();
    const ask = detail.getByRole('group', { name: /This task repeats as a ladder/ });
    await expect(ask).toContainText('This task repeats as a ladder (1w, 4w, 12w; round 1 of 3).');
    expect(await violations(page)).toEqual([]);
    await ask.getByRole('button', { name: 'Keep it' }).click();
    await detail.locator('[data-field="reason"]').fill('');

    // Finishing what it waits for starts it: the toast says when its first round is due, the file has that due date.
    await detail.locator('[data-repeat-after] button', { hasText: causeId }).click();
    const causeDetail = taskFloat(page).locator('aside.detail');
    await expect(causeDetail.locator('p.id code')).toHaveText(causeId);
    await causeDetail.getByRole('button', { name: 'Done', exact: true }).click();
    const done = page.getByRole('dialog', { name: 'Finish this task?' });
    const finished = nextAnswer(page);
    await done.getByRole('button', { name: 'Finish', exact: true }).click();
    await finished;
    await expect(page.getByRole('status').getByText(`Saved. A routine starts: ${ladderId}, due ${day(7)}.`)).toBeVisible();
    await expect.poll(() => readFileSync(ladder, 'utf8')).toMatch(new RegExp(`^due: ${day(7)}$`, 'm'));

    // Its last round: the finish dialog says the routine ends, and names no next round.
    writeFileSync(ladder, readFileSync(ladder, 'utf8').replace(/^repeat: .*$/m, 'repeat: 1w,4w,12w\nrepeat_step: 3'));
    await open(page, ladderId);
    const last = taskFloat(page).locator('aside.detail');
    await expect(last.locator('[data-repeat-round]')).toHaveText('(round 3 of 3)');
    await expect(last.locator('[data-repeat-after]')).toHaveCount(0);
    await last.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(done.locator('[data-ends-routine]')).toHaveText(
      'The last round of the routine (1w, 4w, 12w): it ends, no further round comes.',
    );
    await expect(done.getByText('the next round starts')).toHaveCount(0);
    expect(await violations(page)).toEqual([]);
    await done.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(done).toHaveCount(0);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    removeFile(cause);
    removeFile(ladder);
    removeFile(finishedCause);
  }
});

test('the capture dialog offers the acceptance lines of the choice and writes the ticked ones', async ({ page }) => {
  await pair(page);
  await closeFloat(page);
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press('c');
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  const title = `Capture scaffold ${Date.now()}`;
  await dialog.getByLabel('Title').fill(title);
  await dialog.locator('select').first().selectOption('lib.nvim');
  // A plain choice offers no lines, and a severity does not fit
  await expect(dialog.getByText('Acceptance lines for this choice')).toHaveCount(0);
  await dialog.getByText('More fields', { exact: true }).click();
  await expect(dialog.getByText('only for bug and security')).toBeVisible();
  // A feature with bindings: the lines of usercmd, keymap, config, docs and tests
  await dialog.getByLabel('Kind').selectOption('feature');
  await dialog.getByRole('checkbox', { name: 'bindings' }).check();
  const lines = dialog.locator('fieldset', { hasText: 'Acceptance lines for this choice' });
  await expect(lines.getByRole('checkbox')).toHaveCount(5);
  await lines.getByRole('checkbox', { name: 'README and docs updated' }).uncheck();
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: WRITE_BUDGET });
  await expect(taskFloat(page).locator('aside.detail .task-title')).toHaveText(title, { timeout: WRITE_BUDGET });
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const file = readdirSync(dir).find((name) => readFileSync(join(dir, name), 'utf8').includes(`title: ${title}`));
  expect(file, 'the task file was written').toBeDefined();
  const text = readFileSync(join(dir, file!), 'utf8');
  expect(text).toContain('- [ ] Mapping only through the config, no default');
  expect(text).toContain('- [ ] Spec added');
  expect(text).not.toContain('README and docs updated');
  await closeFloat(page);
});

test('the tile Today turns to a week, a month and days that are named, counts what was chosen, and leaves as an image and as a page to print', async ({ page }) => {
  await pair(page);
  const card = page.locator('section[data-tile="daily"]');
  await expect(card).toBeVisible();
  const range = card.locator('[data-range]');
  const today = (await range.textContent())?.trim() ?? '';
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // Today is the last period: there is no page after it, and no way back is needed.
  await expect(card.locator('button[data-turn="next"]')).toBeDisabled();
  const back = card.getByRole('button', { name: 'Back to today' });
  await expect(back).toHaveCount(0);

  // The week: Monday to Sunday around today, and back one week.
  await card.locator('button[data-popup="period"]').click();
  await card.getByRole('radio', { name: 'Week' }).check();
  await expect(card.getByRole('heading', { level: 2 })).toContainText('Week');
  await expect(range).toHaveText(/^\d{4}-\d{2}-\d{2} – \d{4}-\d{2}-\d{2}$/);
  const thisWeek = (await range.textContent()) ?? '';
  await card.locator('button[data-turn="prev"]').click();
  const lastWeek = (await range.textContent()) ?? '';
  expect(lastWeek).not.toBe(thisWeek);
  // The way back to today stands before the arrows and moves them nowhere; the focus stays in the row when it is gone.
  await expect(back).toBeVisible();
  const prev = card.locator('button[data-turn="prev"]');
  const away = await prev.boundingBox();
  expect((await back.boundingBox())!.x).toBeLessThan(away!.x);
  await expectAccessible(page, 'the tile Today turned to another week');
  await back.click();
  await expect(range).toHaveText(thisWeek);
  await expect(back).toHaveCount(0);
  await expect(prev).toBeFocused();
  // An open popup stays open, as with the arrows.
  await expect(card.getByRole('radio', { name: 'Week' })).toBeChecked();
  expect((await prev.boundingBox())!.x).toBeCloseTo(away!.x, 0);
  await prev.click();
  await expect(card.locator('button[data-turn="next"]')).toBeEnabled();
  await card.locator('button[data-turn="next"]').click();
  await expect(range).toHaveText(thisWeek);

  // The month, and days that are named.
  await card.getByRole('radio', { name: 'Month' }).check();
  await expect(range).toHaveText(/^\d{4}-\d{2}-01 – /);
  await card.getByRole('radio', { name: 'Period' }).check();
  await card.locator('input[data-date="from"]').fill('2026-01-01');
  await card.locator('input[data-date="to"]').fill('2026-01-31');
  await expect(range).toHaveText('2026-01-01 – 2026-01-31');
  await card.locator('button[data-turn="prev"]').click();
  await expect(range).toHaveText('2025-12-01 – 2025-12-31');

  // The choice stays when the page is read again.
  await page.reload();
  await expect(page.locator('section[data-tile="daily"] [data-range]')).toHaveText('2025-12-01 – 2025-12-31');
  const again = page.locator('section[data-tile="daily"]');

  // What is counted: four at first (the open balance among them), nine to choose from, each one ticked or unticked.
  await expect(again.locator('li[data-figure]')).toHaveCount(4);
  await expect(again.locator('li[data-figure="balance"] .num')).toHaveText(/^(≥ )?[+-]?\d+$/);
  // They fit on the narrowest phone: nothing sticks out of the tile or of the page.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 700 });
  const sticksOut = () =>
    again.evaluate((tile) => {
      const right = tile.getBoundingClientRect().right;
      const figures = [...tile.querySelectorAll('li[data-figure]')];
      return figures.filter((f) => f.getBoundingClientRect().right > Math.min(right, document.documentElement.clientWidth) + 0.5).length;
    });
  await expect.poll(sticksOut).toBe(0);
  if (size) await page.setViewportSize(size);
  await again.locator('button[data-popup="metrics"]').click();
  await expect(again.locator('input[data-metric]')).toHaveCount(9);
  await again.locator('input[data-metric="quick"]').check();
  await again.locator('input[data-metric="commits"]').check();
  await again.locator('input[data-metric="changed"]').uncheck();
  await again.locator('input[data-metric="balance"]').uncheck();
  await expect(again.locator('li[data-figure]')).toHaveCount(4);
  // The balance that was ticked off stays off when the page is read again.
  await page.reload();
  await expect(again.locator('li[data-figure]')).toHaveCount(4);
  await expect(again.locator('li[data-figure="balance"]')).toHaveCount(0);
  await again.locator('button[data-popup="metrics"]').click();
  await expect(again.locator('li[data-figure="changed"]')).toHaveCount(0);
  await expect(again.locator('li[data-figure="quick"] .num')).toHaveText(/^(≥ )?\d+$/);
  for (const metric of await again.locator('input[data-metric]').all()) await metric.uncheck();
  await expect(again.getByText('Nothing is chosen to be counted.')).toBeVisible();
  for (const name of ['finished', 'created']) await again.locator(`input[data-metric="${name}"]`).check();

  // Out as an image: a PNG that the browser saves.
  await again.locator('button[data-popup="print"]').click();
  const download = page.waitForEvent('download');
  await again.locator('button[data-action="png"]').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('tasks-2025-12-01_2025-12-31.png');

  // Out as a page for the printer: the dialog is replaced by a stub that reads what is on the page at that moment.
  await page.evaluate(() => {
    (window as unknown as { __printed?: string }).__printed = undefined;
    window.print = () => {
      const el = document.getElementById('daily-print');
      (window as unknown as { __printed?: string }).__printed = `${document.documentElement.classList.contains('print-daily')}|${el?.innerText ?? ''}`;
      window.dispatchEvent(new Event('afterprint'));
    };
  });
  await again.locator('button[data-popup="print"]').click();
  await again.locator('button[data-action="print"]').click();
  const printed = await page.evaluate(() => (window as unknown as { __printed?: string }).__printed ?? '');
  expect(printed).toContain('true|');
  expect(printed).toContain('2025-12-01 – 2025-12-31');
  expect(printed).toMatch(/finished\s*(\d+|–)/);
  // The page for the printer is gone when the dialog is: nothing is left of it, and the page is as it was.
  await expect(page.locator('#daily-print')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.classList.contains('print-daily'))).toBe(false);

  // Escape closes the open popup and not the page behind it.
  await again.locator('button[data-popup="metrics"]').click();
  await expect(again.locator('input[data-metric]').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(again.locator('input[data-metric]')).toHaveCount(0);
});

test('the tile does not show the finished figure of one period under the days of the next while that one is on its way', async ({ page }) => {
  let today = '';
  const doc = (total: number) =>
    JSON.stringify({ kind: 'tasks.finished', total, offset: 0, limit: 100, items: [], undated: 0, incomplete: [], stats: { effort_days: 0, without_effort: 0, by_area: [], by_kind: [], by_prio: [] } });
  await page.route('**/api/tasks/finished*', async (route) => {
    const since = new URL(route.request().url()).searchParams.get('since');
    // Today answers at once with 7; every other day answers 0, but late.
    if (since === today) return route.fulfill({ status: 200, contentType: 'application/json', body: doc(7) });
    await new Promise((r) => setTimeout(r, 1500));
    return route.fulfill({ status: 200, contentType: 'application/json', body: doc(0) });
  });
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/');
  const card = page.locator('section[data-tile="daily"]');
  await expect(card).toBeVisible();
  today = ((await card.locator('[data-range]').textContent()) ?? '').trim();
  // The first answer for today may have gone before the day was known: ask again by turning back and forth.
  await card.locator('button[data-turn="prev"]').click();
  await card.locator('button[data-turn="next"]').click();
  const finished = card.locator('li[data-figure="finished"] .num');
  await expect(finished).toHaveText('7');
  await card.locator('button[data-turn="prev"]').click();
  // The day before is on its way: a dash, not the 7 of today.
  await expect(finished).toHaveText('–', { timeout: 1000 });
  await expect(finished).toHaveText('0');
});

test('every entry of the header explains itself on hover: every menu and the connection', async ({ page }) => {
  await pair(page);
  const tip = page.locator('#hint-tip');
  const entries = [
    [page.getByRole('menuitem', { name: 'Work', exact: true }), /Create, find and edit tasks/],
    [page.getByRole('menuitem', { name: 'Project', exact: true }), /vault, the plan and the export/],
    [page.getByRole('menuitem', { name: /^View(,|$)/ }), /Switch the view/],
    [page.getByRole('menuitem', { name: 'Plan', exact: true }), /Projects, plans and what goes with them/],
    [page.getByRole('menuitem', { name: 'Review', exact: true }), /Look back and judge/],
    [page.getByRole('menuitem', { name: /^Office(,|$)/ }), /Appointments, reminders and people/],
    [page.getByRole('menuitem', { name: 'Lists', exact: true }), /Quick lists of short entries/],
    [page.getByRole('menuitem', { name: 'Documents', exact: true }), /reports and the reference works of the vault/],
    [page.getByRole('menuitem', { name: 'Learning plans', exact: true }), /views of the learning plans/],
    [page.getByRole('menuitem', { name: 'Options', exact: true }), /the look and how the page behaves/],
    [page.getByRole('menuitem', { name: 'Help', exact: true }), /About this app/],
    [page.locator('header .conn'), /gets every change of the vault at once/],
  ] as const;
  for (const [entry, words] of entries) {
    await entry.hover();
    await expect(tip).toBeVisible();
    await expect(tip).toHaveText(words);
    await page.mouse.move(0, 400);
    await expect(tip).toBeHidden();
  }
  // Every entry of the bar is on the list above: a menu added without a hint fails here.
  await expect(page.getByRole('menubar').getByRole('menuitem')).toHaveCount(11);
});

test('the controls of the list and the headings of the tiles explain themselves on hover', async ({ page }) => {
  await pair(page);
  const tip = page.locator('#hint-tip');
  await page.getByRole('heading', { name: 'Next task', exact: true }).hover();
  await expect(tip).toHaveText(/the engine would take next/);
  await showList(page);
  // A control that sits in the kit (the area filter) is explained by the span around it.
  const areas = page.getByRole('button', { name: /^Areas/ });
  await areas.hover();
  await expect(tip).toHaveText(/folders of the vault/);
  // A screen reader hears it with the button itself, and the keyboard gets the same popup.
  await expect(areas).toHaveAccessibleDescription(/folders of the vault/);
  await areas.focus();
  await expect(tip).toHaveText(/folders of the vault/);
  const pairs = [
    [page.locator('input[type="search"]').first(), /words of their title or id/],
    [page.locator('.count [role="status"]'), /How many tasks the filters leave/],
    [page.locator('label.sort'), /order of the list/],
    [page.locator('summary', { hasText: 'More filters' }), /narrow the list/],
    [page.getByRole('button', { name: 'Mark all shown' }), /Mark every task shown/],
  ] as const;
  for (const [element, words] of pairs) {
    await page.mouse.move(0, 400);
    await element.hover();
    await expect(tip).toHaveText(words);
  }
});

test('the menus are Tasks, Project, View, Options and Help, with sections and the shortcuts of the keys', async ({ page }) => {
  await pair(page);
  await showList(page);
  const bar = page.getByRole('menubar').getByRole('menuitem');
  await expect(bar).toHaveText(['Work', 'Project', /^\W*View$/, 'Plan', 'Review', 'Office', 'Lists', 'Documents', 'Learning plans', 'Options', 'Help']);
  // The name of the app is no name of a menu too: one word must not stand twice in the bar.
  const brandName = (await page.locator('.kit-brand').getAttribute('aria-label')) ?? '';
  expect(await bar.allTextContents()).not.toContain(brandName);

  // Work: sections, shortcuts as the keys have them, and the actions work.
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  const menu = page.getByRole('menu');
  for (const heading of ['Create', 'Find', 'Edit']) await expect(menu.getByText(heading, { exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /New task/ })).toHaveAttribute('aria-keyshortcuts', 'C');
  await expect(menu.getByRole('menuitem', { name: /Find a task/ })).toHaveAttribute('aria-keyshortcuts', '/');
  await expect(menu.getByRole('menuitem', { name: /Command palette/ })).toHaveAttribute('aria-keyshortcuts', 'Control+K');
  // Nothing is selected yet: there is no ID to copy.
  await expect(menu.getByRole('menuitem', { name: /Copy the ID/ })).toBeDisabled();
  await menu.getByRole('menuitem', { name: /Find a task/ }).click();
  await expect(page.locator('input[type="search"], input[role="searchbox"]').first()).toBeFocused();

  // A task that is selected (its float closed again) can have its ID copied.
  await page.locator('button.row').first().click();
  await closeFloat(page);
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /Copy the ID/ })).toBeEnabled();
  await page.getByRole('menuitem', { name: /Copy the ID/ }).click();
  await expect(page.getByRole('status').getByText(/Task ID copied|clipboard is not available/)).toBeVisible();

  // Project: the vault section tells which vault and how big it is, and the old Vaults menu is gone.
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  const project = page.getByRole('menu');
  // The hint of the menu does not lie over its first items while it is open.
  await page.waitForTimeout(600);
  await expect(page.locator('#hint-tip')).toBeHidden();
  await expect(project.getByText('Vault', { exact: true })).toBeVisible();
  await expect(project.getByText(/\d+ areas, \d+ tasks/)).toBeVisible();
  await expect(project.getByRole('menuitem', { name: 'Read the vault again' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Options holds the theme and the language, each kind on a tab of its dialog; View holds none of them.
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Dark' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const options = await openOptions(page, 'lang');
  await expect(options.getByRole('radio', { name: 'Deutsch' })).toBeVisible();
  await options.getByRole('tab', { name: 'Appearance' }).click();
  await expect(options.getByRole('radio', { name: 'Dark' })).toBeVisible();
  await closeOptions(page);
});

test('the menu bar opens with the keyboard, switches views, language and theme', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await expect(page.getByText('Next task')).toBeVisible();

  // Down opens a menu and focuses its first item; Escape gives the focus back.
  const view = page.getByRole('menuitem', { name: /^View(,|$)/ });
  await view.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'Today' })).toBeFocused();
  await expect(page.getByRole('menuitemradio', { name: 'Today' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('section.list')).toBeVisible();
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(view).toBeFocused();

  // A menu that was opened with the mouse closes when the focus leaves the bar.
  await page.getByRole('menuitem', { name: 'Project' }).click();
  await expect(page.getByRole('menu')).toHaveCount(1);
  await page.locator('main button').first().focus();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).focus();

  // Left and Right walk the menus.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: /^Plan(,|$)/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: /^Review(,|$)/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Office' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Lists' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Documents' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Learning plans' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Options' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Help' })).toBeFocused();

  expect(await violations(page)).toEqual([]);
  await toggleOption(page, 'Dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // Keys can be switched off in Options > Behaviour.
  await toggleOption(page, 'Keys');
  await expect(await optionSwitch(page, 'Keys')).not.toBeChecked();
  expect(await violations(page)).toEqual([]);
  await closeOptions(page);
  expect(await violations(page)).toEqual([]);
});

test('a task is created, changed, taken back and finished through the engine', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  // Capture: the key opens the dialog, a title and an area are enough.
  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await expect(capture).toBeVisible();
  await capture.getByLabel('Title').fill('Written by the browser test');
  await capture.locator('select').first().selectOption('lib.nvim');
  expect(await violations(page)).toEqual([]);
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(capture).toHaveCount(0);
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  await expect(page.locator('aside.detail .task-title')).toHaveText('Written by the browser test');
  const id = (await page.locator('aside.detail .id').innerText()).trim();
  expect(id).toMatch(/^lib\.nvim\//);

  // A change with the version that was shown, and the way back.
  await page.locator('aside.detail').getByLabel('Status').selectOption('doing');
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  await expect(page.locator('aside.detail').getByLabel('Status')).toHaveValue('doing');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').getByText('Undone.')).toBeVisible();
  await expect(page.locator('aside.detail').getByLabel('Status')).toHaveValue('open');

  // Kind, effort, value and tags: the engine takes them, and a reload reads them back from the files.
  const detail = page.locator('aside.detail');
  await detail.getByLabel('Effort').selectOption('M');
  await detail.getByLabel('Value').selectOption('4');
  await detail.getByLabel('Kind').selectOption('bug');
  await detail.getByLabel('Tags').fill(' ui, e2e ,, ui');
  await detail.getByLabel('Tags').blur();
  await expect(detail.getByLabel('Tags')).toHaveValue('ui, e2e');
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await showList(page);
  await open(page, id);
  await expect(detail.getByLabel('Effort')).toHaveValue('M');
  await expect(detail.getByLabel('Value')).toHaveValue('4');
  await expect(detail.getByLabel('Kind')).toHaveValue('bug');
  await expect(detail.getByLabel('Tags')).toHaveValue('ui, e2e');

  // A tag the engine would refuse is told before anything is sent, and the text stays in the field.
  await detail.getByLabel('Tags').fill('ui, bad#tag');
  await detail.getByLabel('Tags').blur();
  await expect(page.getByRole('alert').getByText(/bad#tag/)).toBeVisible();
  await expect(detail.getByLabel('Tags')).toHaveValue('ui, bad#tag');

  // Emptying a field takes the key out of the file.
  await detail.getByLabel('Tags').fill('');
  await detail.getByLabel('Tags').blur();
  await detail.getByLabel('Effort').selectOption('');
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await showList(page);
  await open(page, id);
  await expect(detail.getByLabel('Tags')).toHaveValue('');
  await expect(detail.getByLabel('Effort')).toHaveValue('');
  await expect(detail.getByLabel('Value')).toHaveValue('4');

  // Finishing shows what it does and asks.
  await page.locator('aside.detail').getByRole('button', { name: 'Done', exact: true }).click();
  const done = page.getByRole('dialog', { name: 'Finish this task?' });
  await expect(done).toBeVisible();
  await expect(done.getByText(id)).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await done.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(done).toHaveCount(0);
  await expect(page.locator('button.row', { hasText: id })).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('without the question before finishing, Done finishes at once and the message takes it back', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await toggleOption(page, 'Ask before finishing a task');
  expect(await page.evaluate(() => localStorage.getItem('tasks-desktop.confirm-done'))).toBe('off');

  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Finished at once e2e f01');
  await capture.locator('select').first().selectOption('lib.nvim');
  await write(page, () => capture.getByRole('button', { name: 'Create' }).click());
  const id = (await page.locator('aside.detail .id').innerText()).trim();

  // The detail goes with the task: nothing is left for `write` to wait on; the row and the message say it.
  await page.locator('aside.detail').getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Finish this task?' })).toHaveCount(0);
  await expect(page.locator('button.row', { hasText: id })).toHaveCount(0);
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').getByText('Undone.')).toBeVisible();
  await expect(page.locator('button.row', { hasText: id })).toHaveCount(1);
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('marked tasks are changed in one batch, with the keys and the button', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  for (const n of [1, 2, 3]) {
    await page.keyboard.press('c');
    const capture = page.getByRole('dialog', { name: 'New task' });
    await capture.getByLabel('Title').fill(`Bulk e2e ${n}`);
    await capture.locator('select').first().selectOption('lib.nvim');
    await capture.getByRole('button', { name: 'Create' }).click();
    await expect(capture).toHaveCount(0);
    // The new task opens in its float over the list.
    await expect(taskFloat(page)).toBeVisible();
    await closeFloat(page);
  }

  // Narrow the list to the three, mark them all, change the status once.
  const search = page.getByRole('searchbox', { name: /search/i }).first();
  await search.fill('Bulk e2e');
  const rows = page.locator('.rows .line');
  await expect(rows).toHaveCount(3);
  await page.getByRole('button', { name: 'Mark all shown' }).click();
  await expect(page.getByText('3 marked')).toBeVisible();
  const bar = page.getByRole('group', { name: 'Change the marked tasks' });
  const apply = bar.getByRole('button', { name: 'Apply to the marked' });
  await expect(apply).toBeDisabled();
  // The bar is on the screen: the page still passes the checks of the policy and of axe.
  expect(await violations(page)).toEqual([]);

  // Choosing writes nothing, not even with the arrow keys; only the button does. The requests are counted.
  let writes = 0;
  await page.route('**/api/tasks/ops', async (route) => {
    writes += 1;
    await route.continue();
  });
  await bar.getByLabel('Status').selectOption('doing');
  await bar.getByLabel('Priority').selectOption('1');
  await bar.getByLabel('Priority').press('ArrowDown');
  await page.waitForTimeout(400);
  expect(writes).toBe(0);
  await expect(page.locator('.rows .line', { hasText: 'doing' })).toHaveCount(0);
  await apply.click();
  await expect(page.getByRole('status').getByText('Saved: 3.')).toBeVisible();
  expect(writes).toBe(1);
  await expect(page.getByText('3 marked')).toHaveCount(0);
  await expect(page.locator('.rows .line', { hasText: 'doing' })).toHaveCount(3);
  await expect(page.locator('.rows .line', { hasText: 'P2' })).toHaveCount(3);

  // The choice belongs to the bar: after "Clear marks" a new mark starts with nothing chosen.
  await page.getByRole('button', { name: 'Mark all shown' }).click();
  await bar.getByLabel('Status').selectOption('parked');
  await expect(apply).toBeEnabled();
  await page.getByRole('button', { name: 'Clear marks' }).click();
  await rows.nth(0).getByRole('checkbox').check();
  await expect(bar.getByLabel('Status')).toHaveValue('');
  await expect(apply).toBeDisabled();
  await page.getByRole('button', { name: 'Clear marks' }).click();

  // A filter that hides a mark takes the mark with it.
  await page.getByRole('button', { name: 'Mark all shown' }).click();
  await expect(page.getByText('3 marked')).toBeVisible();
  await search.fill('Bulk e2e 1');
  await expect(page.getByText('1 marked')).toBeVisible();
  await page.getByRole('button', { name: 'Clear marks' }).click();
  await search.fill('Bulk e2e');
  await expect(rows).toHaveCount(3);

  // A click on the box leaves the keys of the page alive; the key marks the selected row;
  // Escape takes the marks away and leaves the selection where it is.
  await rows.nth(0).getByRole('checkbox').check();
  await expect(page.getByText('1 marked')).toBeVisible();
  await page.keyboard.press('j');
  await page.keyboard.press('x');
  await expect(page.getByText('2 marked')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('2 marked')).toHaveCount(0);
  await expect(page.locator('.rows [aria-current="true"]')).toHaveCount(1);

  // Holding the key does not flip the mark back and forth (the second press of a held key is a repeat).
  await page.keyboard.down('x');
  await page.keyboard.down('x');
  await page.keyboard.up('x');
  await expect(page.getByText('1 marked')).toBeVisible();

  // Escape on another page does not take marks the person cannot see.
  await page.keyboard.press('g');
  await page.keyboard.press('h');
  await page.keyboard.press('Escape');
  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(page.getByText('1 marked')).toBeVisible();
  await page.getByRole('button', { name: 'Clear marks' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.rows [aria-current="true"]')).toHaveCount(0);

  // The boxes of the filter are not the marks: the keys of the page do nothing while one has the focus.
  await page.getByRole('button', { name: /^Status/ }).first().click();
  await page.getByRole('group', { name: 'Status' }).getByRole('checkbox').first().check();
  await page.keyboard.press('c');
  await expect(page.getByRole('dialog', { name: 'New task' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a task that changed meanwhile fails alone in a batch; the others are saved and can be taken back', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  for (const n of [1, 2, 3]) {
    await page.keyboard.press('c');
    const capture = page.getByRole('dialog', { name: 'New task' });
    await capture.getByLabel('Title').fill(`Partial e2e ${n}`);
    await capture.locator('select').first().selectOption('lib.nvim');
    await capture.getByRole('button', { name: 'Create' }).click();
    await expect(capture).toHaveCount(0);
    // The new task opens in its float over the list.
    await closeFloat(page);
  }
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Partial e2e');
  const rows = page.locator('.rows .line');
  await expect(rows).toHaveCount(3);
  await page.getByRole('button', { name: 'Mark all shown' }).click();

  // The file of the second task changes after the page showed it and before the request arrives.
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'partial-e2e-2.md');
  await page.route('**/api/tasks/ops', async (route) => {
    writeFileSync(file, readFileSync(file, 'utf8') + '\nChanged by someone else.\n');
    await route.continue();
  });
  const bar = page.getByRole('group', { name: 'Change the marked tasks' });
  await bar.getByLabel('Priority').selectOption('1');
  await bar.getByRole('button', { name: 'Apply to the marked' }).click();

  const toast = page.getByRole('alert');
  await expect(toast.getByText(/2 saved, 1 not/)).toBeVisible();
  // Only the task that failed stays marked; the other two are P1.
  await expect(page.getByText('1 marked')).toBeVisible();
  await expect(rows.filter({ hasText: 'Partial e2e 2' }).getByRole('checkbox')).toBeChecked();
  await expect(page.locator('.rows .line', { hasText: 'P1' })).toHaveCount(2);

  // The way back takes the two that went through back, as one batch.
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').getByText('Undone.')).toBeVisible();
  await expect(page.locator('.rows .line', { hasText: 'P1' })).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a list that typing it back would clean up is not edited as one line', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Dup tags e2e');
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(capture).toHaveCount(0);
  // The new task opens in its float over the list.
  await closeFloat(page);
  // Someone wrote the same tag twice in the file: the line would be cleaned up if it were typed back.
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'dup-tags-e2e.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, (line) => `${line}
tags: [dup, dup]`));
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Dup tags e2e');
  await open(page, 'lib.nvim/dup-tags-e2e');
  const tags = page.locator('aside.detail').getByLabel('Tags');
  await expect(tags).toBeDisabled();
  await expect(tags).toHaveAttribute('title', /change it in the file/);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the inbox sorts tasks with single keys and nothing else', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  // A name of its own for each repeat (--repeat-each with the one worker shares the vault), of a fixed width: no
  // repeat's id is a part of another's.
  const tag = `r${String(test.info().repeatEachIndex).padStart(3, '0')}t${test.info().retry}`;
  const slug = `inbox-e2e-${tag}`;
  for (const n of [1, 2, 3]) await capture(page, `Inbox e2e ${tag} ${n}`);
  // g i opens the inbox: the new tasks lack everything.
  await page.keyboard.press('g');
  await page.keyboard.press('i');
  const inbox = page.locator('section.inbox');
  await expect(inbox).toBeVisible();
  for (const n of [1, 2, 3]) {
    await expect(inbox.locator('.row', { hasText: `${slug}-${n}` })).toContainText(/no priority.*no effort.*no who/);
  }
  await expectAccessible(page, 'inbox');
  const toast = page.getByRole('status');
  for (const n of [1, 2, 3]) {
    const row = inbox.locator('.row', { hasText: `lib.nvim/${slug}-${n}` });
    await row.click();
    await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/${slug}-${n}`);
    // Priority, effort and who, each with one key; the row loses a chip after each, and leaves with the last. The hub's
    // event can show a change before the answer of its write is there: the next key waits until no write is on its way
    // (a key pressed meanwhile is refused with "Still saving", and the "Saved" of the step before would still be seen).
    await page.keyboard.press('2');
    await expect(toast.getByText('Saved')).toBeVisible();
    await expect(row).not.toContainText('no priority');
    await settled(page);
    await page.keyboard.press(n === 3 ? 'Shift+f' : 's');
    await expect(row).not.toContainText('no effort');
    await settled(page);
    await page.keyboard.press(n === 2 ? 'p' : 'm');
    await expect(row).toHaveCount(0);
    await settled(page);
  }
  // What the keys wrote is in the files.
  const text = (n: number) => readFileSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}-${n}.md`), 'utf8');
  expect(text(1)).toMatch(/prio: 2[\s\S]*effort: S[\s\S]*actor: me/);
  expect(text(2)).toMatch(/actor: pair/);
  expect(text(3)).toMatch(/effort: XL/);
  // u takes the last one back: the task is in the inbox again, without a who.
  await page.keyboard.press('u');
  await expect(toast.getByText('Undone.')).toBeVisible();
  await expect(inbox.locator('.row', { hasText: `lib.nvim/${slug}-3` })).toContainText('no who');
  expect(consoleProblems.get(page)).toEqual([]);
});

test('ten tasks are sorted in the inbox with the keyboard alone, from the search to the last key', async ({ page }) => {
  // Acceptance of P5: ten tasks triaged with the keyboard only (the list is opened with the menu; from the search on
  // there is no click and no pointer).
  const slugs = Array.from({ length: 10 }, (_, i) => `kbd-triage-e2e-${String(i).padStart(2, '0')}`);
  const file = (slug: string) => join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  for (const slug of slugs) {
    writeFileSync(file(slug), `---\ntitle: Keyboard triage ${slug}\nstatus: open\nkind: task\n---\n\nUnsorted.\n`);
  }
  await watchViolations(page);
  await pair(page);
  await showList(page);
  // The search narrows the inbox too: '/' goes to the box, Tab leaves it, g i opens the inbox.
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: /search/i }).first()).toBeFocused();
  await page.keyboard.type('kbd-triage-e2e');
  await page.keyboard.press('Tab');
  await page.keyboard.press('g');
  await page.keyboard.press('i');
  const inbox = page.locator('section.inbox');
  await expect(inbox.locator('.row')).toHaveCount(10, { timeout: WRITE_BUDGET });
  await expectAccessible(page, 'the inbox narrowed by the search');
  // The inbox selects its first row; j and k move. Its first read of a task may wait behind the engine on a busy
  // machine (seen locally under load: more than the 5 s of an expect).
  await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/${slugs[0]}`, { timeout: WRITE_BUDGET });
  await page.keyboard.press('j');
  await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/${slugs[1]}`);
  await page.keyboard.press('k');
  await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/${slugs[0]}`);
  // Each task: a priority, an effort and a who, one key each; with the last it leaves and the next takes its place.
  const prio = ['1', '2', '3'];
  const effort = ['a', 's', 'd', 'f'];
  const who = ['m', 'p', 'i'];
  for (const [n, slug] of slugs.entries()) {
    await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/${slug}`);
    const keys = [prio[n % 3], effort[n % 4], who[n % 3]] as string[];
    for (const [k, key] of keys.entries()) {
      if (n === slugs.length - 1 && k === keys.length - 1) {
        // The last key empties the inbox: no detail is left to tell that the page settled, the answer does.
        const answer = nextAnswer(page);
        await page.keyboard.press(key);
        await answer;
      } else {
        await write(page, () => page.keyboard.press(key));
      }
    }
    await expect(inbox.locator('.row', { hasText: slug })).toHaveCount(0);
  }
  await expect(inbox.locator('.row')).toHaveCount(0);
  for (const [n, slug] of slugs.entries()) {
    const text = readFileSync(file(slug), 'utf8');
    expect(text, slug).toMatch(new RegExp(`^prio: ${n % 3 + 1}$`, 'm'));
    expect(text, slug).toMatch(new RegExp(`^effort: ${['XS', 'S', 'M', 'L'][n % 4]}$`, 'm'));
    expect(text, slug).toMatch(new RegExp(`^actor: ${['me', 'pair', 'cdx'][n % 3]}$`, 'm'));
  }
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the estimate matrix sets effort and value of several tasks, with the figures of the engine, in one batch', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  for (const n of [1, 2]) {
    await page.keyboard.press('c');
    const capture = page.getByRole('dialog', { name: 'New task' });
    await capture.getByLabel('Title').fill(`Matrix e2e ${n}`);
    await capture.locator('select').first().selectOption('lib.nvim');
    await capture.getByRole('button', { name: 'Create' }).click();
    await expect(capture).toHaveCount(0);
    // The new task opens in its float over the list.
    await closeFloat(page);
  }
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Matrix e2e');
  await expect(page.locator('.rows .line')).toHaveCount(2);
  await page.getByRole('button', { name: 'Mark all shown' }).click();
  // The key e opens the matrix on the marked tasks.
  await page.locator('body').press('e');
  const matrix = page.getByRole('dialog', { name: 'Estimate' });
  await expect(matrix).toBeVisible();
  await expect(matrix.getByRole('row')).toHaveCount(3);
  const figures = matrix.getByRole('status');
  await expect(figures).toContainText('0 of 2 have an effort, 0 of 2 a value');
  await expectAccessible(page, 'estimate matrix');
  // Nothing is written by choosing: the engine only reckons.
  const file = (n: number) => join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `matrix-e2e-${n}.md`);
  await matrix.getByLabel('Effort: lib.nvim/matrix-e2e-1').selectOption('M');
  await matrix.getByLabel('Value: lib.nvim/matrix-e2e-1').selectOption('4');
  await matrix.getByLabel('Effort: lib.nvim/matrix-e2e-2').selectOption('XL');
  // M and XL: the engine reckons the sum and the range of the sizes, the page shows them.
  await expect(figures).toContainText('2 tasks - 6 days (between 3.7 and 9.5) - value 4');
  await expect(figures).toContainText('2 of 2 have an effort, 1 of 2 a value');
  expect(readFileSync(file(1), 'utf8')).not.toMatch(/effort:/);
  await expect(matrix.getByRole('button', { name: 'Apply' })).toBeEnabled();
  await matrix.getByRole('button', { name: 'Apply' }).click();
  await expect(matrix).toHaveCount(0);
  expect(readFileSync(file(1), 'utf8')).toMatch(/effort: M[\s\S]*value: 4|value: 4[\s\S]*effort: M/);
  expect(readFileSync(file(2), 'utf8')).toMatch(/effort: XL/);
  expect(readFileSync(file(2), 'utf8')).not.toMatch(/value:/);
  // The way back takes both back, as one batch.
  const toast = page.getByRole('status').filter({ hasText: 'Undo' });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').getByText('Undone.')).toBeVisible();
  expect(readFileSync(file(2), 'utf8')).not.toMatch(/effort:/);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the graph of a task lists what it needs and what waits for it, as a list', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await open(page, 'cascade.nvim/iota');
  // How often the graph is asked for: once when it opens, once more when the vault changed, never in between.
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/tasks/plan_for')) asked.push(r.url());
  });
  await page.locator('aside.detail').getByRole('button', { name: 'What do I need for this?' }).click();
  const graph = page.locator('section.graph');
  await expect(graph).toBeVisible();
  // The panel takes the focus when it opens (the button that opened it is gone from the page).
  await expect(graph.getByRole('heading', { name: 'What cascade.nvim/iota needs' })).toBeFocused();
  await expect(graph.getByRole('status')).toContainText('2 tasks');
  // The task itself first, then what it needs, one step in; the edge is the engine's.
  const nodes = graph.locator('ol.nodes > li');
  await expect(nodes).toHaveCount(2);
  await expect(nodes.nth(0)).toContainText('cascade.nvim/iota');
  await expect(nodes.nth(1)).toContainText('lib.nvim/alpha');
  await expect(nodes.nth(0)).toContainText('waits for: lib.nvim/alpha');
  await expect(nodes.nth(1)).toHaveAttribute('aria-level', '2');
  // The parts of the graph explain themselves (hover): the direction, the count, the status tag and the waits line.
  const tip = page.locator('#hint-tip');
  await graph.getByRole('button', { name: 'Unlocks' }).hover();
  await expect(tip).toContainText('The tasks that wait for this one');
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();
  await graph.getByRole('status').locator('.count').hover();
  await expect(tip).toContainText('How many tasks are in this chain');
  // The popup may lie over the next element: the pointer leaves first (Escape would close the panel).
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();
  await nodes.nth(0).locator('.waits').hover();
  await expect(tip).toContainText('The tasks of this list that this line waits for');
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();
  await nodes.nth(1).locator('.tag').first().hover();
  await expect(tip).not.toBeEmpty();
  await expectAccessible(page, 'graph');
  // The arrow keys move between the nodes.
  await nodes.nth(0).getByRole('button').focus();
  await page.keyboard.press('ArrowDown');
  await expect(nodes.nth(1).getByRole('button')).toBeFocused();
  // Nothing asks again by itself (an effect that listened to its own answer asked for ever) ...
  await page.waitForTimeout(900);
  expect(asked).toHaveLength(1);
  // ... and a change of the vault asks once more.
  writeFileSync(
    join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'graph-reload-e2e.md'),
    '---\ntitle: Graph reload e2e\nstatus: open\n---\n\n## Kontext\n',
  );
  await expect.poll(() => asked.length, { timeout: 15_000 }).toBe(2);
  await page.waitForTimeout(900);
  expect(asked).toHaveLength(2);
  // The other way: nothing waits for this task.
  await graph.getByRole('button', { name: 'Unlocks' }).click();
  await expect(graph.getByRole('heading', { name: 'What waits for cascade.nvim/iota' })).toBeVisible();
  await expect(nodes).toHaveCount(1);
  await graph.getByRole('button', { name: 'Close' }).click();
  await expect(graph).toHaveCount(0);
  await expect(page.locator('section.stages')).toBeFocused();
  // The palette opens it again (the task is still selected); Escape closes it from inside and gives the focus back.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('What do I need');
  await page.keyboard.press('Enter');
  await expect(graph).toBeVisible();
  await expect(graph.getByRole('heading', { name: 'What cascade.nvim/iota needs' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(graph).toHaveCount(0);
  await expect(page.locator('section.stages')).toBeFocused();
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the check runs as a job in the background and its findings reach the list and the detail', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await page.getByRole('button', { name: 'Check ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Check the vault' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('status')).toContainText('No check has run yet.');
  await expectAccessible(page, 'check dialog');
  await dialog.getByRole('button', { name: 'Check now' }).click();
  // The engine's findings, with the task each is about; the fixture has broken tasks.
  await expect(dialog.getByRole('status')).toContainText(/Errors: \d+, warnings: \d+, task files: \d+/, { timeout: 30_000 });
  const findings = dialog.locator('ul.findings li');
  await expect(findings.first()).toBeVisible();
  await expect(findings.filter({ hasText: 'lib.nvim/broken' }).first()).toContainText('bad-');
  await expectAccessible(page, 'check findings');
  // The codes are explained with the keyboard too: one info button names every code that is listed, each with its rule.
  const codesInfo = dialog.getByRole('button', { name: /Explanation/ });
  await codesInfo.focus();
  await expect(page.locator('#hint-tip')).toContainText(/bad-[a-z-]+: /);
  await expect(codesInfo).toHaveAccessibleDescription(/bad-[a-z-]+: /);
  // The popup of a focused control stays until the focus leaves: it would lie over the findings.
  await codesInfo.blur();
  // The jump goes to the task in the list, and the detail names the findings.
  await findings.filter({ hasText: 'lib.nvim/broken' }).first().getByRole('button', { name: 'lib.nvim/broken' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('aside.detail .id')).toHaveText('lib.nvim/broken');
  await expect(page.locator('aside.detail').getByRole('heading', { name: 'Findings of the check' })).toBeVisible();
  await expect(page.locator('aside.detail ul.findings')).toContainText('bad-');
  // The row carries a flag with the number of findings.
  await expect(page.locator('button.row', { hasText: 'lib.nvim/broken' }).locator('.tag.bad', { hasText: '⚑' })).toBeVisible();
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the keys of the inbox stay out of fields and dialogs, ignore a held key and read the letter without its case', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  // A name of its own for each repeat, of a fixed width (as in the test of the single keys).
  const tag = `r${String(test.info().repeatEachIndex).padStart(3, '0')}t${test.info().retry}`;
  for (const n of [1, 2]) await capture(page, `Inbox keys ${tag} ${n}`);
  await page.keyboard.press('g');
  await page.keyboard.press('i');
  const inbox = page.locator('section.inbox');
  await expect(inbox).toBeVisible();
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/tasks/ops') && r.method() === 'POST') writes.push(r.url());
  });
  const row = inbox.locator('.row', { hasText: `lib.nvim/inbox-keys-${tag}-1` });
  await row.click();
  await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/inbox-keys-${tag}-1`);
  // Typing in a field of the detail writes nothing to the task: m, s and 1 are letters there.
  const tags = page.locator('aside.detail').getByLabel('Tags');
  await tags.focus();
  await page.keyboard.type('ms1');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  // A dialog takes the keys too.
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog');
  await expect(palette).toBeVisible();
  await page.keyboard.type('ms1');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await row.click();
  expect(writes).toHaveLength(0);
  // A held key is not written again: the repeat is ignored.
  await page.evaluate(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: '2', repeat: true, bubbles: true }));
  });
  await page.waitForTimeout(300);
  expect(writes).toHaveLength(0);
  // With CapsLock on, j arrives as J without Shift: it still moves the selection.
  const current = inbox.locator('.row[aria-current="true"] .id');
  const before = await current.innerText();
  await page.keyboard.press('J');
  await expect(current).not.toHaveText(before);
  await page.keyboard.press('K');
  await expect(current).toHaveText(before);
  // And the real key writes once.
  await page.keyboard.press('2');
  await expect(page.getByRole('status').getByText('Saved')).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the inbox keeps the selection at the place of a task that was sorted, and a selection of none stays', async ({ page }) => {
  // Every read of the list is slow on purpose from the second key on (1.5 s each), and each write may take a few
  // seconds on a busy runner: the 30 s of a test are not enough for that (test.slow gives three times as much).
  test.slow();
  await watchViolations(page);
  await pair(page);
  await showList(page);
  // A name of its own for each repeat (--repeat-each with the one worker shares the vault).
  const repeat = test.info().repeatEachIndex;
  const name = `Inbox mid${repeat === 0 ? '' : repeat}`;
  const slug = `inbox-mid${repeat === 0 ? '' : repeat}`;
  for (const n of [1, 2, 3]) await capture(page, `${name} ${n}`);
  await page.keyboard.press('g');
  await page.keyboard.press('i');
  const inbox = page.locator('section.inbox');
  await expect(inbox).toBeVisible();
  const middle = inbox.locator('.row', { hasText: `lib.nvim/${slug}-2` });
  await middle.click();
  // Sorted from the middle of the list: the selection stays where the task was, on the one that took its place.
  // The answer of the first key is held until the row shows the priority, as the hub's event of the changed file may
  // show it before the answer is there: the next key waits for the answer, not for the picture (a key while a write
  // is on its way is not sent; CI, a098dff). Every read of the list is slow from then on, and the write is on its way
  // until the read after its answer is done: only the title of the detail tells that here (the inbox has no card), so
  // a settled() that did not wait for the title would let 's' go while the write is on its way, and 's' would be lost.
  const release = await holdNextWrite(page);
  const answer = nextAnswer(page);
  await page.keyboard.press('2');
  await expect(middle).not.toContainText('no priority', { timeout: WRITE_BUDGET });
  await slow(page, '/api/tasks/snapshot', 1_500);
  release();
  await answer;
  await expect(detailTitle(page)).not.toBeEditable();
  await settled(page);
  await write(page, () => page.keyboard.press('s'));
  await expect(middle).not.toContainText('no effort');
  // (the engine's order moves a task when its priority is set: the neighbour is looked at before the last key)
  const ids = await inbox.locator('.row .id').allInnerTexts();
  const at = ids.indexOf(`lib.nvim/${slug}-2`);
  expect(at).toBeGreaterThanOrEqual(0);
  const next = ids[at + 1];
  expect(next).toBeDefined();
  await write(page, () => page.keyboard.press('m'));
  await expect(middle).toHaveCount(0);
  await expect(inbox.locator('.row[aria-current="true"] .id')).toHaveText(next as string);
  // Escape selects none; a change of the vault does not put the selection back.
  await page.keyboard.press('Escape');
  await expect(inbox.locator('.row[aria-current="true"]')).toHaveCount(0);
  writeFileSync(
    join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}-later-e2e.md`),
    `---\ntitle: ${name} later\nstatus: open\n---\n\n## Kontext\n`,
  );
  await expect(inbox.locator('.row', { hasText: `${slug}-later-e2e` })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
  await expect(inbox.locator('.row[aria-current="true"]')).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a tag that was refused does not travel to the next task', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  // Two tasks without tags: the field reads '' for both, which is the case a stale value would survive.
  for (const n of [1, 2]) {
    await page.keyboard.press('c');
    const capture = page.getByRole('dialog', { name: 'New task' });
    await capture.getByLabel('Title').fill(`Travel e2e ${n}`);
    await capture.locator('select').first().selectOption('lib.nvim');
    await capture.getByRole('button', { name: 'Create' }).click();
    await expect(capture).toHaveCount(0);
    // The new task opens in its float over the list.
    await closeFloat(page);
  }
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Travel e2e');
  await open(page, 'lib.nvim/travel-e2e-1');
  const tags = page.locator('aside.detail').getByLabel('Tags');
  await tags.fill('keep, bad#tag');
  await tags.blur();
  await expect(page.getByRole('alert').getByText(/bad#tag/)).toBeVisible();
  await expect(tags).toHaveValue('keep, bad#tag');
  await open(page, 'lib.nvim/travel-e2e-2');
  await expect(tags).toHaveValue('');
});

test('the board: cards move by key and by drag, the engine keeps the order, a priority border is not crossed', async ({
  page,
}) => {
  // Two writes are made slow on purpose (SLOW_WRITE each), and each of the others may take a few seconds on a busy
  // runner, up to WRITE_BUDGET: the 30 s of a test are not enough for that (test.slow gives three times as much).
  test.slow();
  await watchViolations(page);
  await pair(page);
  await showList(page);

  // The first write reaches the engine late, as on a busy runner: more than the 5 s an expect waits by default.
  await slow(page, '/api/tasks/ops', SLOW_WRITE, 1);
  // A title of its own for each repeat (--repeat-each with the one worker shares the vault). The search finds a word
  // anywhere in a title ('Board' finds 'Board1'), so the word of a repeat has a fixed width: no repeat's word is a part
  // of another's, whatever is in the vault already.
  const prefix = `Board e2e r${String(test.info().repeatEachIndex).padStart(3, '0')}`;
  for (const n of [1, 2, 3]) await capture(page, `${prefix} ${n}`);
  // The filter of the list is the filter of the board.
  await page.getByRole('searchbox', { name: /search/i }).first().fill(prefix);
  await expect(page.locator('.rows .line')).toHaveCount(3);
  await chooseView(page, 'View', 'Board');

  const column = (name: string) => page.getByRole('region', { name, exact: true });
  const titles = (name: string) => column(name).locator('.card .title').allInnerTexts();
  await expect(column('open').locator('.card')).toHaveCount(3);
  const first = await titles('open');
  expect(first).toHaveLength(3);

  // J moves the selected card one place down inside its group, and the engine's order says so after a reload. Each
  // write below is awaited by write(): its answer gets WRITE_BUDGET, and this one is slow on purpose to hold that.
  await selectCard(page, column('open').locator('.card').first());
  await slow(page, '/api/tasks/ops', SLOW_WRITE, 1);
  await write(page, () => page.keyboard.press('Shift+J'));
  // (a reorder may renumber the neighbours: "Saved (n files written ...)"; the "Saved." of the last create is gone)
  await expect(page.getByRole('status').getByText(/^(Saved|Moved ".*" down\.)/)).toBeVisible();
  const moved = [first[1], first[0], first[2]];
  await expect.poll(() => titles('open')).toEqual(moved);
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  // The filter is not kept over a reload: narrow to the three again through the list.
  await chooseView(page, 'View', 'List');
  await page.getByRole('searchbox', { name: /search/i }).first().fill(prefix);
  await chooseView(page, 'View', 'Board');
  await expect(column('open').locator('.card')).toHaveCount(3);
  expect(await titles('open')).toEqual(moved);

  // K takes it back; at the edge of the group there is nowhere to go, and that is told.
  await selectCard(page, column('open').locator('.card').nth(1));
  // (the order can stand before the write is answered: its "Saved." would replace what the next key tells)
  await write(page, () => page.keyboard.press('Shift+K'));
  await expect.poll(() => titles('open')).toEqual(first);
  await page.keyboard.press('Shift+K');
  await expect(page.getByRole('alert').getByText(/end of its priority group/)).toBeVisible();

  // Drag one card onto the lower half of another: the order changes by a reorder.
  const cards = column('open').locator('.card');
  await write(page, () => drag(page, cards.nth(0), cards.nth(2), 'lower'));
  await expect.poll(() => titles('open')).toEqual([first[1], first[2], first[0]]);

  // Drag a card into another column: the status changes.
  const name = (await titles('open'))[0] as string;
  await write(page, () => drag(page, column('open').locator('.card', { hasText: name }), column('doing')));
  await expect(column('doing').locator('.card', { hasText: name })).toHaveCount(1);
  await expect(column('open').locator('.card')).toHaveCount(2);

  // H and L change the status of the selected card with the keys. The answer of L is held: the hub's event of the
  // changed file moves the card while the write is still on its way, and H is pressed when the write is done.
  await selectCard(page, column('doing').locator('.card', { hasText: name }));
  const release = await holdNextWrite(page);
  const answer = nextAnswer(page);
  await page.keyboard.press('Shift+L');
  await expect(column('decision').locator('.card', { hasText: name })).toHaveCount(1, { timeout: WRITE_BUDGET });
  // A key while the write is on its way is refused aloud (not kept for later): the card stays where it is.
  await page.keyboard.press('Shift+H');
  await expect(page.getByRole('alert').getByText('Still saving - try again in a moment.')).toBeVisible();
  release();
  await answer;
  await settled(page);
  await expect(column('decision').locator('.card', { hasText: name })).toHaveCount(1);
  await write(page, () => page.keyboard.press('Shift+H'));
  await expect(column('doing').locator('.card', { hasText: name })).toHaveCount(1);

  // A card of another priority is another group: the engine orders inside a group only, so the move is refused.
  const other = (await titles('open'))[0] as string;
  await column('open').locator('.card', { hasText: other }).click();
  await write(page, () => taskFloat(page).getByLabel('Priority').selectOption('1'));
  await expect(taskFloat(page).getByRole('status').getByText('Saved.')).toBeVisible();
  await closeFloat(page);
  const rest = column('open').locator('.card').filter({ hasNotText: other });
  await expect(rest).toHaveCount(1);
  let writes = 0;
  await page.route('**/api/tasks/ops', async (route) => {
    writes += 1;
    await route.continue();
  });
  // A card can be dragged when no write is under way.
  await expect(column('open').locator('.card', { hasText: other })).toHaveAttribute('draggable', 'true');
  await drag(page, column('open').locator('.card', { hasText: other }), rest.first(), 'lower');
  expect(writes).toBe(0);
  await expect(page.getByRole('alert').getByText(/holds inside one priority/)).toBeVisible();

  // The other way - a card without a priority dropped under the card of priority 1 - asks whether the priority
  // goes with it. No is nothing sent; yes is one batch (the priority, then the place), read back after a reload.
  const mover = (await rest.first().locator('.title').innerText()) as string;
  const target = column('open').locator('.card', { hasText: other });
  await drag(page, column('open').locator('.card', { hasText: mover }), target, 'lower');
  const ask = page.getByRole('dialog', { name: 'Priority 1?' });
  await expect(ask).toBeVisible();
  await expectAccessible(page, 'the priority dialog');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toBeHidden();
  expect(writes).toBe(0);
  await drag(page, column('open').locator('.card', { hasText: mover }), target, 'lower');
  await write(page, () => ask.getByRole('button', { name: /Set priority 1/ }).click());
  await expect(page.getByRole('status').getByText(/Saved/)).toBeVisible();
  expect(writes).toBe(1);
  await expect.poll(() => titles('open')).toEqual([other, mover]);
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await chooseView(page, 'View', 'List');
  await page.getByRole('searchbox', { name: /search/i }).first().fill(prefix);
  await chooseView(page, 'View', 'Board');
  await expect.poll(() => titles('open')).toEqual([other, mover]);
  await column('open').locator('.card', { hasText: mover }).click();
  await expect(taskFloat(page).getByLabel('Priority')).toHaveValue('1');
  await closeFloat(page);

  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('explanations: a chip says what it means on hover, the info button on focus, Escape closes, and the days are written out', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  const tip = page.locator('#hint-tip');
  await expect(tip).toBeHidden();

  // The pointer: the first counter is "ready", and its popup says what that is.
  const chip = page.locator('.chips .chip').first();
  await chip.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('No open blocker');
  // The popup can be reached: the pointer may move onto it, and it stays.
  const box = await tip.boundingBox();
  if (!box) throw new Error('popup not drawn');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(400);
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();

  // The keyboard: the info button after the counters shows all six meanings, and the page keeps them for a screen reader.
  const info = page.locator('.chips .info');
  await info.focus();
  await expect(tip).toBeVisible();
  // The region of the popup carries the page's word (the kit has none): here the English one.
  await expect(page.getByRole('region', { name: 'Explanation', exact: true })).toBeAttached();
  await expect(tip).toContainText('freed');
  await expect(tip).toContainText('Its status says blocked');
  await expect(info).toHaveAttribute('aria-describedby', /\S+/);
  await expectAccessible(page, 'the plan view with an explanation open');
  await info.blur();
  await expect(tip).toBeHidden();

  // The unit is written out, and the critical path has its explanation.
  await expect(page.getByRole('heading', { name: /Critical path: [\d.,]+ days?$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Explanation: Critical path' }).focus();
  await expect(tip).toContainText('longest chain of tasks');
  expect(await violations(page)).toEqual([]);
});

test('connections: the links between areas, narrowed to the chosen areas, and the tasks that connect them in the list', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Connections');
  // The fixture has one task of cascade.nvim that waits for one of lib.nvim.
  const row = page.locator('.pairs > li', { hasText: 'cascade.nvim ↔ lib.nvim' });
  await expect(row).toBeVisible();
  await row.getByText('cascade.nvim ↔ lib.nvim').click();
  // The edges are in the page closed or open: it is the click that makes them visible.
  await expect(row.getByText('waits for')).toBeVisible();
  await expectAccessible(page, 'the connections');

  // The engine finds more than the list does: the ref `lib.nvim@abc1234` of cascade.nvim/theta names the repo (the
  // plain path next to it says nothing), and the pair has two links now.
  await expect(row.getByText('names the repo in the ref')).toBeVisible();
  await expect(row.getByText('lib.nvim@abc1234')).toBeVisible();
  await expect(row.getByText('lua/x.lua')).toHaveCount(0);
  // The matrix has the number of the pair as a button that opens the pair.
  const cell = page.getByRole('button', { name: 'cascade.nvim and lib.nvim: 2 links, open the list' });
  await expect(cell).toBeVisible();
  await row.getByText('cascade.nvim ↔ lib.nvim').click();
  await expect(row.getByText('waits for')).toBeHidden();
  await cell.click();
  await expect(row.getByText('waits for')).toBeVisible();
  // The matrix is symmetric: the pair is one button, not two; the click moves the focus to the pair it opened.
  await expect(page.getByRole('button', { name: /^cascade\.nvim and lib\.nvim:|^lib\.nvim and cascade\.nvim:/ })).toHaveCount(1);
  await expect(row.locator('summary')).toBeFocused();

  // Only lib.nvim chosen: no link between two chosen areas. Both chosen: the link is back.
  await page.getByRole('region', { name: 'Links between areas' }).getByRole('button', { name: 'Areas' }).click();
  await page.getByRole('checkbox', { name: 'lib.nvim' }).check();
  await expect(page.getByText('No open task links two of the chosen areas.')).toBeVisible();
  await page.getByRole('checkbox', { name: 'cascade.nvim' }).check();
  await page.keyboard.press('Escape');
  await expect(row).toBeVisible();

  // The list, narrowed to the tasks on the two ends of a link.
  await page.getByRole('button', { name: 'Show the connecting tasks in the list' }).click();
  await expect(page.getByRole('list', { name: 'Filters that are on' })).toContainText('only tasks that connect areas');
  const rows = page.locator('button.row');
  await expect(rows.filter({ hasText: 'cascade.nvim/iota' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'lib.nvim/alpha' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'lib.nvim/beta' })).toHaveCount(0);
  // The tasks that touch two areas carry a mark with the areas in its title (also the one that is only named in a ref).
  await expect(rows.filter({ hasText: 'cascade.nvim/theta' }).locator('[data-hint^="Touches 2 areas"]')).toHaveCount(1);
  expect(await violations(page)).toEqual([]);
});

test('connections: the net of the areas beside the matrix, its lines by key, the number on each line', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Connections');
  const net = page.getByRole('group', { name: 'The net of the areas: a line per pair, its number of links on it' });
  await expect(net).toBeVisible();
  // The line of the pair says what the cell of the matrix says, and carries the number (not colour alone).
  const line = net.getByRole('button', { name: 'Line cascade.nvim to lib.nvim: 2 links, open the list' });
  await expect(line).toBeVisible();
  await expect(line.locator('text')).toHaveText('2');
  // The net is a tile of its own, apart from the matrix; the names of the areas stand inside the drawing.
  const tile = page.getByRole('region', { name: 'Net of the areas' });
  await expect(tile).toBeVisible();
  await expect(tile.getByRole('group', { name: /^The net of the areas/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Net of the areas' }).locator('table')).toHaveCount(0);
  await expect
    .poll(async () => {
      const svg = (await net.boundingBox())!;
      const names = await net.locator('.node text').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
      return names.every((n) => n.left >= svg.x - 0.5 && n.right <= svg.x + svg.width + 0.5);
    })
    .toBe(true);
  await expectAccessible(page, 'the net of the areas');
  // By key: the line takes the focus, Enter opens the pair and the focus goes to it.
  const row = page.locator('.pairs > li', { hasText: 'cascade.nvim ↔ lib.nvim' });
  await line.focus();
  await page.keyboard.press('Enter');
  await expect(row.getByText('waits for')).toBeVisible();
  await expect(row.locator('summary')).toBeFocused();
  expect(await violations(page)).toEqual([]);
});

test('a view grouped by whether a task connects areas: the engine takes it, the tasks the links name are in their group', async ({ page }) => {
  await pair(page);
  const make = page.getByRole('button', { name: 'New view' });
  await openViewsByKey(page, make);
  await make.click();
  const form = page.getByRole('form', { name: 'New view' });
  await form.getByLabel('Name').fill('E2e cross v001');
  await form.getByLabel('Kept in area').selectOption('lib.nvim');
  await form.getByLabel('Group by').selectOption({ label: 'Connects areas' });
  await form.getByLabel('Take the filter of the list').uncheck();
  await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
  const file = viewFile('lib.nvim', 'E2e cross v001')!;
  expect(readFileSync(file, 'utf8')).toContain('group_by: cross');
  const open = page.getByRole('region', { name: 'E2e cross v001', exact: true });
  // cascade.nvim/theta names lib.nvim in a ref: it touches two areas; lib.nvim/beta touches only its own.
  await expect(open.locator('section[data-group="several"] [data-view-item="cascade.nvim/theta"]')).toBeVisible();
  await expect(open.locator('section[data-group="one"] [data-view-item="lib.nvim/beta"]')).toBeVisible();
  await expect(open.locator('section[data-group="several"] h3')).toContainText('touches several areas');
  // Read only: no grip, no keys that write.
  await expect(open.locator('section[data-group="one"] .grip')).toHaveCount(0);
  await expectAccessible(page, 'a view grouped by connection');
  // Leave the vault as the other tests know it.
  const gone = nextAnswer(page);
  await page.getByRole('button', { name: 'Delete view' }).click();
  await gone;
});

test('a view file that comes from outside (a pull) is in the views without a reload, changed and gone again', async ({ page }) => {
  await pair(page);
  const make = page.getByRole('button', { name: 'New view' });
  await openViewsByKey(page, make);
  const choose = page.getByRole('combobox', { name: /^Saved view/ });
  await expect(choose).toBeVisible();
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'views');
  const file = join(dir, 'e2e-pulled-v001.md');
  const text = (title: string) => `---\ntitle: ${title}\ndisplay: columns\ngroup_by: status\n---\n`;
  mkdirSync(dir, { recursive: true });
  try {
    // The hub reads the vault by itself only every 45 s: what comes sooner came by the watcher and the event.
    writeFileSync(file, text('E2e pulled v001'));
    await expect(choose.locator('option', { hasText: 'E2e pulled v001' })).toHaveCount(1, { timeout: WRITE_BUDGET });
    writeFileSync(file, text('E2e pulled v001 renamed'));
    await expect(choose.locator('option', { hasText: 'E2e pulled v001 renamed' })).toHaveCount(1, { timeout: WRITE_BUDGET });
    removeFile(file);
    await expect(choose.locator('option', { hasText: 'E2e pulled v001' })).toHaveCount(0, { timeout: WRITE_BUDGET });
  } finally {
    removeFile(file);
  }
});

test('finished: the figures of a period come from the engine, a click on an area or a month narrows them', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Finished');
  // The fixture finished four tasks between 2025-12-30 and 2026-01-02 (other tests finish more, today).
  await page.getByRole('combobox', { name: /^Period/ }).selectOption('custom');
  await page.getByLabel('From', { exact: true }).fill('2025-12-01');
  await page.getByLabel('To', { exact: true }).fill('2026-01-31');
  const status = page.locator('.done p[role=status]');
  await expect(status).toContainText('4 tasks finished. Effort in days: 3.');
  await expect(status).toContainText('2 of them have no effort');
  const byArea = page.getByRole('region', { name: 'By area' });
  await expect(byArea.getByRole('row', { name: /lib\.nvim 2/ })).toBeVisible();
  await expect(byArea.getByRole('row', { name: /cascade\.nvim 2/ })).toBeVisible();
  await expectAccessible(page, 'the finished tasks');

  // An area narrows the figures to it: cascade.nvim has the feature (a medium task, one day) and one without a size.
  await byArea.getByRole('button', { name: 'cascade.nvim' }).click();
  await expect(status).toContainText('2 tasks finished. Effort in days: 1.');
  await expect(page.getByText('Showing: cascade.nvim')).toBeVisible();
  await page.getByRole('button', { name: 'Show everything' }).click();
  await expect(status).toContainText('4 tasks finished.');

  // A month: December 2025 has the bug and the feature.
  await page.getByRole('region', { name: 'Over time' }).getByRole('button', { name: '2025-12' }).click();
  await expect(status).toContainText('2 tasks finished. Effort in days: 3.');
  await expect(page.getByText('Showing: 2025-12')).toBeVisible();
  const list = page.getByRole('region', { name: 'Finished tasks, newest first' });
  await expect(list).toContainText('Shipped feature');
  await expect(list).toContainText('Shipped bug');
  await expect(list).not.toContainText('Done without an effort');
  expect(await violations(page)).toEqual([]);

  // A window that cuts the month: only the part inside it counts, and the page agrees with the row (the bug of the
  // 30th is out of it, the feature of the 31st is in).
  await page.getByRole('button', { name: 'Show everything' }).click();
  await page.getByLabel('From', { exact: true }).fill('2025-12-31');
  const cut = page.getByRole('region', { name: 'Over time' });
  await expect(cut.getByRole('row', { name: /2025-12 1/ })).toBeVisible();
  await cut.getByRole('button', { name: '2025-12' }).click();
  await expect(status).toContainText('1 task finished.');
  await expect(list).toContainText('Shipped feature');
  await expect(list).not.toContainText('Shipped bug');

  // A period without a finished task says so.
  await page.getByRole('button', { name: 'Show everything' }).click();
  await page.getByLabel('From', { exact: true }).fill('2020-01-01');
  await page.getByLabel('To', { exact: true }).fill('2020-01-31');
  await expect(page.getByText('No task was finished in this period.')).toBeVisible();
});

test('finished: the list shows them under the open ones, narrowed by the area and the text, and the period is remembered', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const finished = page.getByRole('region', { name: 'Finished' });
  await expect(finished).toHaveCount(0);
  // The switch is among the further filters, not under the count.
  await page.getByText('More filters', { exact: false }).first().click();
  await page.getByLabel('Show finished tasks under the list').check();
  await expect(finished).toBeVisible();
  // All time, so that the dates of the fixture (2025-12-30 ... 2026-01-02) are in.
  await finished.getByLabel('Period').selectOption('all');
  await expect(finished).toContainText('Shipped bug');
  await expect(finished).toContainText('Shipped feature');
  // A finished task opens, read only: a click shows what the Backlog list knows of it.
  await finished.getByRole('button', { name: /Shipped bug/ }).click();
  const shipped = page.getByRole('dialog', { name: 'Finished task' });
  await expect(shipped).toBeVisible();
  await expect(shipped).toContainText('Shipped bug');
  await expect(shipped).toContainText('Read only');
  await page.keyboard.press('Escape');
  await expect(shipped).toBeHidden();
  // The text of the list narrows them, the same text that narrows the open tasks.
  await page.getByRole('searchbox').fill('feature');
  await expect(finished).toContainText('Shipped feature');
  await expect(finished).not.toContainText('Shipped bug');
  expect(await violations(page)).toEqual([]);

  // The period of the view of the finished tasks is kept over a reload.
  await page.getByRole('searchbox').fill('');
  await chooseView(page, 'View', 'Finished');
  const period = page.getByRole('combobox', { name: /^Period/ });
  await period.selectOption('30');
  // The view that was left open asks as soon as it is drawn from the cache, before the hub has answered hello: that
  // question must carry the session of the tab (an unsigned one is refused and the page then believes the session
  // lost). The hello is held back until that question was seen, so the order is the test's, not the timing's; if the
  // page does not draw from the cache and ask first, the wait for the question runs out and the test is red.
  let releaseHello: () => void = () => undefined;
  const helloHeld = new Promise<void>((r) => (releaseHello = r));
  await page.route('**/api/tasks/hello', async (route) => {
    await helloHeld;
    await route.continue();
  });
  const asked = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/tasks/finished');
  await page.reload();
  const first = await asked;
  expect(first.headers()['authorization'] ?? '').toMatch(/^Bearer \S+/);
  releaseHello();
  await expect(page.getByRole('combobox', { name: /^Period/ })).toHaveValue('30');
});

test('finished: a plan shows its finished tasks ticked when asked, and only those of the chosen plan', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  // The whole vault is no plan: there is nothing to ask for.
  await expect(page.getByLabel('Show the finished tasks of this plan')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Plan' }).selectOption('lib.nvim/the-plan');
  const box = page.getByLabel('Show the finished tasks of this plan');
  await expect(box).not.toBeChecked();
  await expect(page.getByText('Shipped bug')).toHaveCount(0);
  await box.check();
  const group = page.getByRole('region', { name: /^Finished/ });
  await expect(group).toContainText('Shipped bug');
  await expect(group).toContainText('2025-12-30');
  // A finished task of another plan (or none) is not in it.
  await expect(group).not.toContainText('Shipped feature');
  expect(await violations(page)).toEqual([]);
  await box.uncheck();
  await expect(page.getByText('Shipped bug')).toHaveCount(0);
});

test('explanations: the board, the inbox and the matrix say what their labels mean, also inside the modal dialog of the matrix', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  const tip = page.locator('#hint-tip');

  await chooseView(page, 'View', 'Board');
  await page.locator('.column h2 > span[data-hint]').first().hover();
  await expect(tip).toContainText('Somebody works on it');
  await page.locator('.column h2 .n').first().hover();
  await expect(tip).toContainText('How many cards this column holds');
  await page.locator('.donezone').hover();
  await expect(tip).toContainText('Drop a card on this strip');
  await page.locator('button.card .tag', { hasText: /^P\d$/ }).first().hover();
  await expect(tip).toContainText('Priority: 1 is the most urgent');
  await page.keyboard.press('Escape');
  // The headings of the board are hover only; the keyboard has the explanation button.
  await page.getByRole('button', { name: 'Explanation: Board' }).focus();
  await expect(tip).toContainText('Drop a card on the strip above the columns');
  await page.keyboard.press('Escape');

  await chooseView(page, 'View', 'Inbox');
  await page.getByRole('button', { name: 'Explanation: Inbox' }).focus();
  await expect(tip).toContainText('lack a priority, an effort or a who');
  await page.locator('.inbox .row .tag').first().hover();
  await expect(tip).toContainText(/is written/);
  await page.keyboard.press('Escape');

  // The matrix is a modal dialog: the popup has to be in front of it and inside it, not behind its backdrop.
  await showList(page);
  await page.getByRole('button', { name: 'Estimate ...' }).click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Explanation: Effort' }).focus();
  await expect(dialog.locator('#hint-tip')).toBeVisible();
  // The column header keeps its own name; the explanation button is not part of it.
  await expect(dialog.getByRole('columnheader', { name: 'Effort', exact: true })).toBeVisible();
  await expect(tip).toContainText('XS is a quarter of a day');
  const covered = await tip.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !(top && (el === top || el.contains(top)));
  });
  expect(covered).toBe(false);
  expect(await violations(page)).toEqual([]);
  // The first Escape closes only the explanation, with the draft of the dialog still open; the popup goes home to the
  // page; the second Escape closes the dialog.
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(page.locator('body > .hint-host')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('more filters: any field, switched on in a row of chips that can be taken off one by one, and reset', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const count = page.locator('p.count').first();
  const total = async (): Promise<number> => {
    const m = /(\d+) of (\d+)/.exec((await count.textContent()) ?? '');
    if (!m) throw new Error('no count');
    return Number(m[1]);
  };
  const all = await total();

  await page.getByText('More filters', { exact: false }).first().click();
  // Priority: the values the tasks have, with how many.
  await page.getByRole('button', { name: 'Priority', exact: true }).click();
  const group = page.getByRole('group', { name: 'Priority' });
  await expect(group.getByRole('checkbox').first()).toBeVisible();
  const first = group.getByRole('checkbox').first();
  const label = (await first.evaluate((el) => el.closest('label')?.textContent ?? '')).trim();
  await first.check();
  await page.keyboard.press('Escape');

  // The chip says what is on; the list got shorter (or stayed when every task has it).
  const chips = page.getByRole('list', { name: 'Filters that are on' });
  await expect(chips).toContainText('Priority');
  const narrowed = await total();
  // The option said how many tasks have it: that many are left.
  const said = Number(/\((\d+)\)/.exec(label)?.[1]);
  expect(said).toBeGreaterThan(0);
  expect(narrowed).toBe(said);
  expect(narrowed).toBeLessThan(all);
  await expectAccessible(page, 'the list with more filters on');

  // A second field combines with it; taking its chip off leaves the first.
  const alpha = page.locator('button.row').filter({ has: page.locator('.id', { hasText: /^lib\.nvim\/alpha$/ }) });
  await page.getByRole('combobox', { name: 'Changed' }).selectOption('7');
  await expect(chips).toContainText('Changed');
  // The tasks of the fixture were changed on 2026-01-01: not within 7 days, but more than 90 days ago.
  await expect(alpha).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Changed' }).selectOption('older');
  await expect(alpha).toHaveCount(1);
  // Taking a chip off keeps the focus in the row of chips (here on the next control), not on the page.
  const off = page.getByRole('button', { name: /^Switch off: Changed/ });
  await off.focus();
  await off.click();
  await expect(chips).not.toContainText('Changed');
  expect(await total()).toBe(narrowed);
  await expect(page.locator('.active :focus')).toHaveCount(1);

  // Reset takes every chip away and the whole list is back.
  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(chips).toHaveCount(0);
  expect(await total()).toBe(all);
  expect(await violations(page)).toEqual([]);
});

test('explanations: the popup stays while the pointer crosses to it, follows from chip to chip, and survives the scroll of a focused element', async ({
  page,
}) => {
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  const tip = page.locator('#hint-tip');
  const chips = page.locator('.chips .chip');

  // The pointer goes from the chip to its popup in small steps, over the elements in between: it stays.
  await chips.nth(0).hover();
  await expect(tip).toBeVisible();
  const box = await tip.boundingBox();
  if (!box) throw new Error('popup not drawn');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 30 });
  await page.waitForTimeout(500);
  await expect(tip).toBeVisible();

  // From one chip to the next one over the gap: the next chip gets its popup (a pending show is not lost).
  await chips.nth(0).hover();
  await expect(tip).toContainText('No open blocker');
  const next = await chips.nth(1).boundingBox();
  if (!next) throw new Error('chip not drawn');
  await page.mouse.move(next.x + next.width / 2, next.y + next.height / 2, { steps: 30 });
  await expect(tip).toContainText('Waits for a decision');

  // An element below the fold: the browser scrolls it into view when it gets the focus, and the popup follows.
  await page.setViewportSize({ width: 1000, height: 300 });
  await page.keyboard.press('Escape');
  // The info buttons of the closed dialogs are in the page too: only the ones of the view count here.
  const info = page.locator('main .info').last();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(info).not.toBeInViewport();
  await info.focus();
  await expect(tip).toBeVisible();
  await expect(tip).toBeInViewport();
});

test('explanations: every info button has a name of its own, and its text is not read twice', async ({ page }) => {
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  await expect(page.getByRole('button', { name: 'Explanation: Counters' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Explanation: Estimate' })).toHaveCount(1);
  const info = page.getByRole('button', { name: 'Explanation: Counters' });
  await info.focus();
  // The button already points at its own copy of the text: the popup adds no second pointer to the same words.
  const described = (await info.getAttribute('aria-describedby')) ?? '';
  expect(described.split(/\s+/).filter(Boolean)).toHaveLength(1);
  expect(described).not.toContain('hint-tip');
});

test('the plan header: the label belongs to the choice, the button comes after it and stays inside the window', async ({
  page,
}) => {
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  const label = page.locator('.plan-select > span');
  const select = page.locator('.plan-select select');
  const button = page.getByRole('button', { name: 'Create a plan' });
  await expect(select).toBeVisible();
  await expect(button).toBeVisible();

  const box = async (l: Locator): Promise<{ x: number; y: number; width: number; height: number }> => {
    const b = await l.boundingBox();
    if (!b) throw new Error('not drawn');
    return b;
  };
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const [l, c, b] = [await box(label), await box(select), await box(button)];
    // The label is in the line of the choice (its middle lies between the top and the bottom of it), before it.
    expect(l.y + l.height / 2).toBeGreaterThan(c.y);
    expect(l.y + l.height / 2).toBeLessThan(c.y + c.height);
    expect(l.x).toBeLessThan(c.x);
    // The button is not between the label and the choice: it is after the choice (right of it, or in the line below).
    expect(b.y >= c.y + c.height - 1 || b.x >= c.x + c.width - 1).toBe(true);
    // Nothing leaves the window.
    expect(c.x + c.width).toBeLessThanOrEqual(width + 1);
    expect(b.x + b.width).toBeLessThanOrEqual(width + 1);
  }
});

test('the plan wizard names the plan with a dry run, refuses what the engine refuses and makes the file', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  const dialog = page.getByRole('dialog', { name: 'Create a plan' });
  const open = async (): Promise<void> => {
    await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Create a plan' }).click();
    await expect(dialog).toBeVisible();
  };
  await open();
  const create = dialog.getByRole('button', { name: 'Create', exact: true });
  // An empty form can be sent: it says what is missing at the title and puts the focus there.
  await expect(create).toBeEnabled();
  await create.click();
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('Title', { exact: true })).toBeFocused();
  expect(await violations(page)).toEqual([]);

  // The engine names the plan while the person types; nothing is written yet.
  await dialog.getByLabel('Title', { exact: true }).fill('Wizard e2e plan');
  await dialog.getByLabel('Area of the plan file').selectOption('lib.nvim');
  await expect(dialog.getByRole('status')).toHaveText('The plan will be lib.nvim/wizard-e2e-plan');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'plans', 'wizard-e2e-plan.md');
  expect(existsSync(file)).toBe(false);

  // What the engine refuses is shown as it says it, and the plan cannot be made.
  await dialog.getByLabel(/Phases in order/).fill('design, Not Kebab');
  await expect(dialog.getByRole('status')).toContainText("phase 'Not Kebab': 'N' is not allowed");
  await expect(create).toBeDisabled();
  // The chip of the refused word is marked (the others not), and the engine's suggestion is one click away.
  const chips = dialog.getByRole('group', { name: 'The order of the phases' });
  await expect(chips.locator('.bad-chip')).toHaveText(/Not Kebab/);
  await expect(chips.locator('.bad-chip')).toHaveCount(1);
  await dialog.getByRole('button', { name: "Use 'not-kebab' instead of 'Not Kebab'" }).click();
  await expect(dialog.getByLabel(/Phases in order/)).toHaveValue('design, not-kebab');
  await expect(chips.locator('.bad-chip')).toHaveCount(0);
  await expect(dialog.getByRole('status')).toHaveText('The plan will be lib.nvim/wizard-e2e-plan');
  await dialog.getByLabel(/Phases in order/).fill('design, build');
  await expect(dialog.getByRole('status')).toHaveText('The plan will be lib.nvim/wizard-e2e-plan');
  await expect(create).toBeEnabled();

  await dialog.getByLabel('Target task (the last task)').fill('lib.nvim/alpha');
  await dialog.getByLabel('Status of the plan').selectOption('doing');
  await dialog.getByLabel(/Each phase waits/).check();
  await dialog.getByLabel('Short description (one sentence)').fill('Made by the browser test.');
  await expect(create).toBeEnabled();
  await create.click();
  await expect(dialog).toHaveCount(0);

  // The plan view opens on the new plan, and the file is what the engine makes.
  await expect(page.getByRole('heading', { name: 'Plan', level: 1 })).toBeAttached();
  await expect(page.getByRole('combobox', { name: 'Plan', exact: true }).or(page.locator('.plan-select select'))).toHaveValue(
    'lib.nvim/wizard-e2e-plan',
  );
  const text = readFileSync(file, 'utf8');
  expect(text).toContain('title: Wizard e2e plan');
  expect(text).toContain('gate: hard');
  expect(text).toContain('Made by the browser test.');
  expect(text).toMatch(/phase_order: \[design, build\]/);

  // The same title again: the name is taken, and the dry run says so before anything is made.
  await open();
  await dialog.getByLabel('Title', { exact: true }).fill('Wizard e2e plan');
  await dialog.getByLabel('Area of the plan file').selectOption('lib.nvim');
  await expect(dialog.getByRole('status')).toHaveText(
    'The name was taken: the plan will be lib.nvim/wizard-e2e-plan-2',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(existsSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'plans', 'wizard-e2e-plan-2.md'))).toBe(false);

  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the plan wizard makes the target task with the plan, in its last phase, in one go', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  const dialog = page.getByRole('dialog', { name: 'Create a plan' });
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Create a plan' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Title', { exact: true }).fill('Target e2e plan');
  await dialog.getByLabel('Area of the plan file').selectOption('lib.nvim');
  await dialog.getByLabel(/Phases in order/).fill('build, ship');

  // The target task does not exist yet: the wizard makes it, and the dry run names it before anything is written.
  await dialog.getByRole('button', { name: 'Create target task' }).click();
  const title = dialog.getByLabel('Title of the new target task');
  await expect(title).toHaveAttribute('placeholder', 'Done: Target e2e plan');
  await expect(dialog.getByText('The target task will be lib.nvim/done-target-e2e-plan')).toBeVisible();
  await expect(dialog.getByRole('status')).toHaveText('The plan will be lib.nvim/target-e2e-plan');
  const plan = join(state().vault, 'lib.nvim', 'ROADMAP', 'plans', 'target-e2e-plan.md');
  const task = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'done-target-e2e-plan.md');
  expect(existsSync(plan)).toBe(false);
  expect(existsSync(task)).toBe(false);
  expect(await violations(page)).toEqual([]);

  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Both files in one request: the plan aims at the task, the task is in the plan and its last phase.
  expect(readFileSync(plan, 'utf8')).toContain('target: lib.nvim/done-target-e2e-plan');
  const taskText = readFileSync(task, 'utf8');
  expect(taskText).toContain('plan: lib.nvim/target-e2e-plan');
  expect(taskText).toContain('phase: ship');

  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a plan is made with a link and a file: the plan view draws the link, lists the file and changes the links', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  const dialog = page.getByRole('dialog', { name: 'Create a plan' });
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Create a plan' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Title', { exact: true }).fill('Links e2e plan');
  await dialog.getByLabel('Area of the plan file').selectOption('lib.nvim');

  // A link that is no web address is named, and the plan cannot be made with it.
  const links = dialog.getByLabel(/^Links/);
  await links.fill('https://github.com/WKDSteve/tasks.nvim/issues/1, ftp://old');
  await expect(dialog.getByRole('alert')).toContainText('ftp://old');
  const create = dialog.getByRole('button', { name: 'Create', exact: true });
  await expect(create).toBeDisabled();
  await links.fill('https://github.com/WKDSteve/tasks.nvim/issues/1');
  await expect(dialog.getByRole('status')).toHaveText('The plan will be lib.nvim/links-e2e-plan');

  // A file to attach once the plan is made.
  await dialog.getByLabel('Files from this computer').setInputFiles({
    name: 'brief.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('the brief'),
  });
  await expect(dialog.getByRole('list', { name: 'Files to attach' })).toContainText('brief.txt');
  expect(await violations(page)).toEqual([]);
  await create.click();
  await expect(dialog).toHaveCount(0);

  // The first asset made the plan a folder; the link is in its frontmatter.
  const folder = join(state().vault, 'lib.nvim', 'ROADMAP', 'plans', 'links-e2e-plan');
  await expect.poll(() => existsSync(join(folder, 'assets', 'brief.txt')), { timeout: WRITE_BUDGET }).toBe(true);
  expect(readFileSync(join(folder, 'links-e2e-plan.md'), 'utf8')).toContain('https://github.com/WKDSteve/tasks.nvim/issues/1');

  // The plan view: the link opens in a new window, the attachment is listed.
  const files = page.getByRole('region', { name: 'Links and attachments' });
  await expect(files.getByRole('link', { name: 'https://github.com/WKDSteve/tasks.nvim/issues/1' })).toHaveAttribute(
    'target',
    '_blank',
  );
  await files.getByText('Edit links, attachments (1)').click({ timeout: WRITE_BUDGET });
  await expect(files.getByRole('listitem').filter({ hasText: 'assets/brief.txt' })).toBeVisible();

  // The links are changed afterwards (plan_set): a second one joins.
  const edit = files.getByRole('textbox', { name: /^Links/ });
  await edit.fill('https://github.com/WKDSteve/tasks.nvim/issues/1, https://docs.example/brief');
  await edit.press('Enter');
  await expect(files.getByRole('link', { name: 'https://docs.example/brief' })).toBeVisible({ timeout: WRITE_BUDGET });
  expect(readFileSync(join(folder, 'links-e2e-plan.md'), 'utf8')).toContain('https://docs.example/brief');

  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

/** Put a line into the frontmatter of a task file the page made (the way another tool would change it). */
function addFrontmatter(slug: string, lines: string): void {
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace(/^(status: .*)$/m, `$1\n${lines}`));
}

test('the board does not place a card beside one of its priority in another stage, which the engine would refuse', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  for (const n of ['a', 'b', 'c']) await capture(page, `Stage e2e ${n}`);
  // a: P1, b: P1 and waits for a (the next stage), c: P2 - listed a, c, b: the two P1 cards are not neighbours.
  addFrontmatter('stage-e2e-a', 'prio: 1');
  addFrontmatter('stage-e2e-b', 'prio: 1\nblocked_by: [lib.nvim/stage-e2e-a]');
  addFrontmatter('stage-e2e-c', 'prio: 2');
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Stage e2e');
  await chooseView(page, 'View', 'Board');
  const open = page.getByRole('region', { name: 'open', exact: true });
  await expect(open.locator('.card .title')).toHaveText(['Stage e2e a', 'Stage e2e c', 'Stage e2e b']);
  await expect(open.locator('.group')).toHaveCount(3);

  let writes = 0;
  await page.route('**/api/tasks/ops', async (route) => {
    writes += 1;
    await route.continue();
  });
  // Down from a would be "after b": another stage. The board says it is at the edge and asks the engine nothing.
  await selectCard(page, open.locator('.card', { hasText: 'Stage e2e a' }));
  await page.keyboard.press('Shift+J');
  await expect(page.getByRole('alert').getByText(/end of its priority group/)).toBeVisible();
  expect(writes).toBe(0);
  await drag(page, open.locator('.card', { hasText: 'Stage e2e a' }), open.locator('.card', { hasText: 'Stage e2e b' }), 'lower');
  await expect(page.getByRole('alert').getByText(/holds inside one priority/)).toBeVisible();
  expect(writes).toBe(0);
  expect(await violations(page)).toEqual([]);
});

test('the board: a held key writes once, a card the filter hides is not moved, a drop on a card of another column sets the status', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  for (const n of ['uno', 'dos', 'tres']) await capture(page, `Keys e2e ${n}`);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Keys e2e');
  await expect(page.locator('.rows .line')).toHaveCount(3);
  await chooseView(page, 'View', 'Board');
  const column = (name: string) => page.getByRole('region', { name, exact: true });
  const first = column('open').locator('.card').first();
  const firstTitle = (await first.locator('.title').innerText()).trim();
  const second = column('open').locator('.card').nth(1);
  const secondTitle = (await second.locator('.title').innerText()).trim();
  const thirdTitle = (await column('open').locator('.card').nth(2).locator('.title').innerText()).trim();

  let writes = 0;
  await page.route('**/api/tasks/ops', async (route) => {
    writes += 1;
    await route.continue();
  });

  // A held Shift+J is a repeat after the first press: one write, not a shuffle. The repeat comes after the first write
  // is over, so it is the key's own guard that stops it and not the page being busy.
  await selectCard(page, first);
  await page.keyboard.down('Shift');
  await page.keyboard.down('J');
  // Where the card went; a reorder that renumbered its neighbours says that after it.
  await expect(page.getByRole('status').getByText(/^Moved ".*" down\./)).toBeVisible();
  await expect(column('open').locator('.card').first()).toHaveAttribute('draggable', 'true');
  await page.keyboard.down('J');
  await page.keyboard.down('J');
  await page.keyboard.up('J');
  await page.keyboard.up('Shift');
  await page.waitForTimeout(300);
  expect(writes).toBe(1);
  await expect.poll(() => column('open').locator('.card .title').allInnerTexts()).toEqual([secondTitle, firstTitle, thirdTitle]);

  // A plain K (CapsLock gives 'K' without Shift) never writes, although the card could go up.
  await page.keyboard.press('K');
  await page.waitForTimeout(300);
  expect(writes).toBe(1);

  // Drop a card on a card of another column: its status is set; the order is the engine's.
  await expect(column('open').locator('.card').first()).toHaveAttribute('draggable', 'true');
  await drag(page, column('open').locator('.card', { hasText: firstTitle }), column('doing'));
  await expect(column('doing').locator('.card', { hasText: firstTitle })).toHaveCount(1);
  await expect(column('open').locator('.card', { hasText: secondTitle })).toHaveCount(1);
  await expect(column('open').locator('.card', { hasText: secondTitle })).toHaveAttribute('draggable', 'true');
  await drag(
    page,
    column('open').locator('.card', { hasText: secondTitle }),
    column('doing').locator('.card', { hasText: firstTitle }),
  );
  await expect(column('doing').locator('.card', { hasText: secondTitle })).toHaveCount(1);
  await expect(column('open').locator('.card')).toHaveCount(1);

  // The filter hides the selected card: the keys do not move it behind the person's back.
  await selectCard(page, column('doing').locator('.card', { hasText: firstTitle }));
  await chooseView(page, 'View', 'List');
  await page.getByRole('searchbox', { name: /search/i }).first().fill(secondTitle);
  await chooseView(page, 'View', 'Board');
  await expect(column('doing').locator('.card')).toHaveCount(1);
  const before = writes;
  // The focus is on the page, not in the menu that was just used.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Shift+L');
  await page.keyboard.press('Shift+K');
  await page.waitForTimeout(300);
  expect(writes).toBe(before);
});

test('the plan wizard does not make a plan from a name the engine has not confirmed', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const dialog = page.getByRole('dialog', { name: 'Create a plan' });
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Create a plan' }).click();
  await dialog.getByLabel('Title', { exact: true }).fill('Stale one');
  await dialog.getByLabel('Area of the plan file').selectOption('lib.nvim');
  await expect(dialog.getByRole('status')).toHaveText('The plan will be lib.nvim/stale-one');
  const create = dialog.getByRole('button', { name: 'Create', exact: true });
  await expect(create).toBeEnabled();
  // The title changes: the answer on the screen is for the old one, and Create waits for the new one.
  await dialog.getByLabel('Title', { exact: true }).pressSequentially(' two');
  await expect(create).toBeDisabled();
  await expect(dialog.getByRole('status')).toHaveText('The plan will be lib.nvim/stale-one-two');
  await expect(create).toBeEnabled();
  // The areas the plan covers follow the file's area until they are chosen.
  await dialog.getByLabel('Area of the plan file').selectOption('cascade.nvim');
  await expect(dialog.getByRole('button', { name: /^Areas the plan covers/ })).toContainText('cascade.nvim');
  // The x of the choice is drawn inside its button, also where the choice is as wide as the dialog (a grid cell).
  const areasBox = await dialog.getByRole('button', { name: /^Areas the plan covers/ }).boundingBox();
  const xBox = await dialog.getByRole('button', { name: 'Remove the selection Areas the plan covers' }).boundingBox();
  expect(xBox!.x).toBeGreaterThanOrEqual(areasBox!.x);
  expect(xBox!.x + xBox!.width).toBeLessThanOrEqual(areasBox!.x + areasBox!.width + 1);
  // Escape closes the popup of the areas and leaves the dialog and what was typed in it.
  await dialog.getByRole('button', { name: /^Areas the plan covers/ }).click();
  await expect(dialog.getByRole('group', { name: 'Areas the plan covers' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('group', { name: 'Areas the plan covers' })).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue('Stale one two');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('the project wizard makes a learning project from the learning template, and a plain project without it', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  // its name follows the kind ("Create a plan", "Create a project"): found by what it is labelled by
  const dialog = page.locator('dialog[aria-labelledby="plan-title"]');
  const files = join(state().vault, 'lib.nvim', 'ROADMAP', 'projects');
  const learning = join(files, 'wizard-e2e-curriculum.md');
  const plain = join(files, 'wizard-e2e-plain-project.md');
  try {
    await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Create a plan' }).click();
    // the template is offered for a project only
    await expect(dialog.getByRole('checkbox', { name: /Learning template/ })).toHaveCount(0);
    await dialog.getByRole('radio', { name: 'Project' }).check();
    const template = dialog.getByRole('checkbox', { name: /Learning template/ });
    await expect(template).not.toBeChecked();
    await dialog.getByLabel('Title', { exact: true }).fill('Wizard e2e plain project');
    await dialog.getByLabel('Area of the plan file').selectOption('lib.nvim');
    await expect(dialog.getByRole('status')).toHaveText('The project will be lib.nvim/wizard-e2e-plain-project');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect.poll(() => existsSync(plain), { timeout: 15_000 }).toBe(true);
    expect(readFileSync(plain, 'utf8')).not.toContain('## Lernpfade');
    await expect(dialog).toBeHidden();

    await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Create a plan' }).click();
    await dialog.getByRole('radio', { name: 'Project' }).check();
    await dialog.getByLabel('Title', { exact: true }).fill('Wizard e2e curriculum');
    await dialog.getByLabel('Area of the plan file').selectOption('lib.nvim');
    await dialog.getByRole('checkbox', { name: /Learning template/ }).check();
    await expect(dialog.getByRole('status')).toHaveText('The project will be lib.nvim/wizard-e2e-curriculum');
    await expectAccessible(page, 'the wizard of a learning project');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect.poll(() => existsSync(learning), { timeout: 15_000 }).toBe(true);
    const written = readFileSync(learning, 'utf8');
    expect(written).toContain('## Lernpfade');
    expect(written).toContain('## Takt');
    expect(written).toContain('## Definition of done');
  } finally {
    removeFile(learning);
    removeFile(plain);
  }
});

test('a reminder set on a task comes back on the Today page when it is due', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await open(page, 'lib.nvim/alpha');

  // "Today" is a reminder that is due at once: the card lists the task.
  await page.locator('aside.detail').getByLabel('Remind me').selectOption('+0d');
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  await expect(page.locator('button.row', { hasText: 'lib.nvim/alpha' }).locator('.tag.due')).toBeVisible();

  await chooseView(page, 'View', 'Today');
  const card = page.getByRole('region', { name: 'To look at again' });
  await expect(card).toBeVisible();
  await expect(card.getByText('lib.nvim/alpha')).toBeVisible();
  expect(await violations(page)).toEqual([]);

  // Taken away again: the card is gone.
  await card.getByRole('button').first().click();
  await showList(page);
  await open(page, 'lib.nvim/alpha');
  await page.locator('aside.detail').getByLabel('Remind me').selectOption('');
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  await chooseView(page, 'View', 'Today');
  await expect(page.getByRole('region', { name: 'To look at again' })).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a reminder takes a time of day in the detail, and taking the day away takes the time with it', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await capture(page, 'Remind at e2e');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'remind-at-e2e.md');
  await page.locator('button.row', { hasText: 'Remind at e2e' }).click();
  const detail = page.locator('aside.detail');
  const time = detail.getByLabel('Remind at');

  // No day, no time: the engine refuses a time alone.
  await expect(time).toBeDisabled();
  await write(page, () => detail.getByLabel('Remind me').selectOption('+3d'));
  await expect(time).toBeEnabled();
  await write(page, () => time.fill('14:15'));
  await expect.poll(() => readFileSync(file, 'utf8')).toMatch(/^remind_at: "?14:15"?$/m);
  await expect(time).toHaveValue('14:15');
  await expectAccessible(page, 'the detail with a reminder at a time');

  // The day taken away: the engine takes the time with it, the field is shut again.
  await write(page, () => detail.getByLabel('Remind me').selectOption(''));
  await expect.poll(() => readFileSync(file, 'utf8')).not.toMatch(/^remind/m);
  await expect(time).toBeDisabled();
  await expect(time).toHaveValue('');
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a finished task with a reminder comes back on Today and the reminder can be removed', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Shipped, look at the result');
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  const id = (await page.locator('aside.detail .id').innerText()).trim();

  // Finish it and ask to be reminded: the task leaves the list, the reminder does not.
  await page.locator('aside.detail').getByRole('button', { name: 'Done', exact: true }).click();
  const done = page.getByRole('dialog', { name: 'Finish this task?' });
  await done.getByLabel('Remind me about the result').selectOption('+0d');
  await done.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(done).toHaveCount(0);
  await expect(page.locator('button.row', { hasText: id })).toHaveCount(0);

  await chooseView(page, 'View', 'Today');
  const card = page.getByRole('region', { name: 'To look at again' });
  await expect(card.getByText(id)).toBeVisible();
  await expect(card.getByText('finished')).toBeVisible();
  expect(await violations(page)).toEqual([]);

  // Removing it takes the line away and leaves the finished task alone.
  await card.getByRole('button', { name: new RegExp(`Remove the reminder: ${id}`) }).click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'To look at again' })).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

/** The stages of `tasks plan` of the engine on the vault of the tests: per stage (`-`: none) its ids in plan order. */
function enginePlan(): { stage: string; ids: string[] }[] {
  const engine = process.env.TASKS_ENGINE_DIR;
  if (!engine) throw new Error('TASKS_ENGINE_DIR is not set');
  const tsv = execFileSync(
    'nvim',
    ['--headless', '-u', 'NONE', '-l', join(engine, 'scripts', 'tasks.lua'), 'plan', '--format=tsv', `--vault=${state().vault}`],
    { encoding: 'utf8' },
  );
  const out: { stage: string; ids: string[] }[] = [];
  for (const line of tsv.split(/\r?\n/)) {
    const [stage, id] = line.split('\t');
    if (!stage || !id) continue;
    const last = out[out.length - 1];
    if (last?.stage === stage) last.ids.push(id);
    else out.push({ stage, ids: [id] });
  }
  return out;
}

test('the plan view lists the stages as `tasks plan` of the engine does, in its order, and the stages add up to the counters', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  const stages = page.getByRole('region', { name: 'Stages' });
  await expect(stages.locator('.stage').first()).toBeVisible();
  /** Per stage of the page: its number (`-`: none), the ids drawn, the total its heading names. */
  const shown = () =>
    stages.locator('.stage').evaluateAll((cards) =>
      cards.map((card) => {
        const heading = card.querySelector('h2')?.textContent ?? '';
        return {
          stage: /(\d+)/.exec(heading.replace(/\(\d+\)\s*$/, ''))?.[1] ?? '-',
          ids: [...card.querySelectorAll('li[data-id]')].map((li) => li.getAttribute('data-id') ?? ''),
          total: Number(/\((\d+)\)\s*$/.exec(heading.trim())?.[1] ?? -1),
        };
      }),
    );
  // The page draws long stages in portions and reads the vault the earlier tests changed: asked until it holds still.
  const expected = enginePlan();
  await expect
    .poll(async () => (await shown()).map(({ stage, ids }) => ({ stage, ids })), { timeout: WRITE_BUDGET })
    .toEqual(expected);
  const page_ = await shown();
  for (const s of page_) expect(s.total, `stage ${s.stage}`).toBe(s.ids.length);
  // The relative criterion that holds on any vault: the stages add up to the tasks the counters of the plan count.
  const counters = await page
    .getByRole('region', { name: 'The plan in numbers' })
    .locator('.chips > .chip strong')
    .allInnerTexts();
  const counted = counters.reduce((sum, n) => sum + Number(n), 0);
  expect(page_.reduce((sum, s) => sum + s.total, 0)).toBe(counted);
  expect(counted).toBe(expected.reduce((sum, s) => sum + s.ids.length, 0));
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the plan view shows the stages and the critical path, and opens a task', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  await expect(page.getByRole('region', { name: 'Stages' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Stage 0/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Critical path' })).toBeVisible();
  // The explanation of this view starts with the stages, and its button says so (it is not the one of the list).
  await page.getByRole('button', { name: 'Explanation: the stages and the marks of a task' }).focus();
  await expect(page.locator('#hint-tip')).toContainText('every task stands in the earliest stage it can be in');
  await page.keyboard.press('Escape');
  expect(await violations(page)).toEqual([]);

  // A task of a stage opens in a popup over the plan, not in the list: the plan stays where it is.
  const first = page.getByRole('region', { name: 'Stages' }).locator('.stage li').getByRole('button').first();
  const title = (await first.innerText()).trim();
  await first.click();
  const popup = page.getByRole('dialog', { name: 'Task' });
  await expect(popup).toBeVisible();
  await expect(popup.locator('aside.detail .task-title')).toHaveText(title);
  await expectAccessible(page, 'the plan with a task in a popup');
  await expect(page.getByRole('region', { name: 'Stages' })).toBeAttached();
  // Escape closes it and the plan is still there; "Show in the list" is the way to the list.
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Stages' })).toBeVisible();
  await first.click();
  await popup.getByRole('button', { name: 'Show in the list' }).click();
  // The list behind, with the row of the task chosen, and the task still in its float over it (as the entry of the
  // context menu of that name does): the list has no detail beside it. The focus stays in the float.
  await expect(page.locator('section.list')).toBeAttached();
  await expect(page.locator('button.row[aria-current="true"] .title')).toHaveText(title);
  await expect(popup.locator('aside.detail .task-title')).toHaveText(title);
  await expect(popup.getByRole('button', { name: 'Show in the list' })).toHaveCount(0);
  await expect(popup.locator('button[data-close]')).toBeFocused();
  // Closed, the row stays chosen.
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(page.locator('button.row[aria-current="true"] .title')).toHaveText(title);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the plan view has a search for title and id that narrows the stages', async ({ page }) => {
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  const stages = page.getByRole('region', { name: 'Stages' });
  await expect(stages.getByRole('button', { name: 'Cycle A' })).toBeVisible();
  const search = page.getByRole('searchbox', { name: 'Search id and title' });
  await search.fill('Zeta builds');
  await expect(stages.getByRole('button', { name: 'Zeta builds' })).toBeVisible();
  await expect(stages.getByRole('button', { name: 'Cycle A' })).toHaveCount(0);
  // Escape empties the words, and the stages are whole again. The hint of the field, open on its focus, takes the
  // first one alone.
  await search.press('Escape');
  if ((await search.inputValue()) !== '') await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(stages.getByRole('button', { name: 'Cycle A' })).toBeVisible();
});

test('the plan view narrows to the chosen plan and keeps the choice', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  const stages = page.getByRole('region', { name: 'Stages' });
  const cycle = page.getByText('lib.nvim/cyc-a', { exact: false });
  const hint = page.getByText(/the phase counts are those of the chosen plan/);
  const select = page.getByRole('combobox', { name: 'Plan' });

  // Every task: the cycle of two tasks outside any plan is warned of, and no hint. The warnings are folded at first.
  await expect(select).toHaveValue('');
  await page.getByRole('group', { name: 'Warnings of the plan' }).locator('summary').click();
  await expect(cycle.first()).toBeVisible();
  await expect(stages.getByRole('button', { name: 'Cycle A' })).toBeVisible();
  await expect(hint).toHaveCount(0);

  // One plan: its tasks and phases only, the warnings of other tasks go, and the
  // hint says which numbers stay those of the whole vault.
  await select.selectOption('lib.nvim/the-plan');
  await expect(stages.getByRole('button', { name: 'Zeta builds' })).toBeVisible();
  await expect(stages.getByRole('button', { name: 'Cycle A' })).toHaveCount(0);
  await expect(cycle).toHaveCount(0);
  await expect(hint).toBeVisible();
  expect(await violations(page)).toEqual([]);

  // The choice is kept when the view is left and come back to.
  await chooseView(page, 'View', 'List');
  await chooseView(page, 'View', 'Plan');
  await expect(select).toHaveValue('lib.nvim/the-plan');
  await expect(stages.getByRole('button', { name: 'Cycle A' })).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});


test('the board: a card dropped on blocked asks for the blocker, a card dropped on the done zone asks to finish', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  for (const n of [1, 2]) await capture(page, `Block e2e ${n}`);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Block e2e');
  await expect(page.locator('.rows .line')).toHaveCount(2);
  await chooseView(page, 'View', 'Board');

  const column = (name: string) => page.getByRole('region', { name, exact: true });
  const card = (title: string) => column('open').locator('.card', { hasText: title });
  const idOf = async (title: string) => (await card(title).locator('.id').innerText()).trim();
  const blockerId = await idOf('Block e2e 2');

  let writes = 0;
  await page.route('**/api/tasks/ops', async (route) => {
    writes += 1;
    await route.continue();
  });

  // To the blocked column: asked first, and "cancel" sends nothing.
  const ask = page.getByRole('dialog', { name: 'Blocked by what?' });
  await drag(page, card('Block e2e 1'), column('blocked'));
  await expect(ask).toBeVisible();
  await expectAccessible(page, 'the blocker dialog');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toBeHidden();
  expect(writes).toBe(0);

  // A name that is no task is told and nothing is sent.
  await drag(page, card('Block e2e 1'), column('blocked'));
  await ask.getByLabel(/Blocked by/).fill('nowhere/nothing');
  await ask.getByRole('button', { name: 'Block', exact: true }).click();
  await expect(ask.getByRole('alert')).toContainText('nowhere/nothing');
  expect(writes).toBe(0);

  // The real blocker: the card is in the blocked column and the engine has it.
  await ask.getByLabel(/Blocked by/).fill(blockerId);
  await ask.getByRole('button', { name: 'Block', exact: true }).click();
  await expect(column('blocked').locator('.card', { hasText: 'Block e2e 1' })).toHaveCount(1);
  expect(writes).toBe(1);
  await column('blocked').locator('.card', { hasText: 'Block e2e 1' }).click();
  await expect(taskFloat(page)).toContainText(blockerId);
  await closeFloat(page);

  // To the done zone: the preview of finishing, as with the button.
  const zone = page.getByRole('group', { name: 'Drop a card here to finish it' });
  await drag(page, card('Block e2e 2'), zone);
  const finish = page.getByRole('dialog', { name: 'Finish this task?' });
  await expect(finish).toBeVisible();
  await finish.getByRole('button', { name: 'Cancel' }).click();
  await expect(finish).toBeHidden();
  await expect(card('Block e2e 2')).toHaveCount(1);

  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the board: taking back a move that numbered its neighbours gives every file its old order back', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  for (const n of [1, 2, 3]) await capture(page, `Restore e2e ${n}`);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Restore e2e');
  await expect(page.locator('.rows .line')).toHaveCount(3);
  await chooseView(page, 'View', 'Board');
  const open = page.getByRole('region', { name: 'open', exact: true });
  const titles = () => open.locator('.card .title').allInnerTexts();
  const first = await titles();
  expect(first).toHaveLength(3);
  const files = [1, 2, 3].map((n) => join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `restore-e2e-${n}.md`));
  const orders = () => files.map((f) => /^order:/m.test(readFileSync(f, 'utf8')));
  expect(orders()).toEqual([false, false, false]);

  // The last card one place up: the engine numbers the cards before the spot, and says how many files it wrote.
  await selectCard(page, open.locator('.card').nth(2));
  await page.keyboard.press('Shift+K');
  await expect.poll(() => titles()).toEqual([first[0], first[2], first[1]]);
  await expect(page.getByRole('status').getByText(/files written/)).toBeVisible();
  expect(orders().filter(Boolean).length).toBeGreaterThan(1);

  // Undo: the place and the numbers are as they were, in every file.
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').getByText('Undone.')).toBeVisible();
  await expect.poll(() => titles()).toEqual(first);
  expect(orders()).toEqual([false, false, false]);

  // The same for a move that wrote one file only: the card had no number, and has none after the undo.
  await selectCard(page, open.locator('.card').nth(0));
  await page.keyboard.press('Shift+J');
  await expect.poll(() => titles()).toEqual([first[1], first[0], first[2]]);
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => titles()).toEqual(first);
  await expect(page.getByRole('status').getByText('Undone.')).toBeVisible();
  expect(orders()).toEqual([false, false, false]);

  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('more than 100 tasks are marked at once, and a change of them goes out in packets the hub takes', async ({ page }) => {
  await watchViolations(page);
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const files: string[] = [];
  // More tasks than one request takes, made the way another tool would make them.
  for (let n = 1; n <= 101; n++) {
    const file = join(dir, `limit-e2e-${String(n).padStart(3, '0')}.md`);
    writeFileSync(file, `---\ntitle: Limit e2e ${String(n).padStart(3, '0')}\nstatus: open\n---\n`);
    files.push(file);
  }
  try {
    await pair(page);
    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Limit e2e');
    // The rows come in frames: all of them are there a moment later.
    await expect.poll(() => page.locator('.rows .line').count()).toBe(101);

    await page.getByRole('button', { name: 'Mark all shown' }).click();
    await expect(page.getByText('101 marked')).toBeVisible();
    await expect(page.locator('.rows .line input.mark:checked')).toHaveCount(101);
    const sent: number[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/api/tasks/ops')) sent.push((request.postDataJSON() as { ops: unknown[] }).ops.length);
    });
    await page.locator('.bulk').getByLabel('priority', { exact: false }).first().selectOption('1');
    await page.getByRole('button', { name: 'Apply to the marked' }).click();
    await expect(page.getByText('Saved: 101.')).toBeVisible({ timeout: WRITE_BUDGET });
    expect(sent).toEqual([100, 1]);
    for (const file of [files[0], files[100]]) expect(readFileSync(file as string, 'utf8')).toContain('prio: 1');
  } finally {
    for (const file of files) removeFile(file);
  }
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the bulk bar sets effort, a reminder and tags, takes a tag off, and the files say so', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  for (const n of [1, 2, 3]) await capture(page, `Bulk more e2e ${n}`);
  const file = (n: number) => join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `bulk-more-e2e-${n}.md`);
  const text = (n: number) => readFileSync(file(n), 'utf8');
  // The second task has a tag already: the others get it added, none is taken off a task that has not got it.
  addFrontmatter('bulk-more-e2e-2', 'tags: [old, shared]');
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Bulk more e2e');
  await expect(page.locator('.rows .line')).toHaveCount(3);
  // The page holds the new version of the file when its tags show in the form (the version is what is checked on writing).
  await page.locator('button.row', { hasText: 'Bulk more e2e 2' }).click();
  await expect(page.locator('aside.detail').getByLabel(/Tags/)).toHaveValue('old, shared');
  await closeFloat(page);
  await page.getByRole('button', { name: 'Mark all shown' }).click();
  const bar = page.getByRole('group', { name: 'Change the marked tasks' });
  await expectAccessible(page, 'the bulk bar');

  // A tag the engine would refuse is told and nothing is sent.
  let writes = 0;
  await page.route('**/api/tasks/ops', async (route) => {
    writes += 1;
    await route.continue();
  });
  await bar.getByPlaceholder('Add tags').fill('bad,tag, a#b');
  await bar.getByRole('button', { name: 'Apply to the marked' }).click();
  await expect(page.getByRole('alert').getByText(/a#b/)).toBeVisible();
  expect(writes).toBe(0);

  await bar.getByPlaceholder('Add tags').fill('batch, shared');
  await bar.getByLabel('Effort').selectOption('S');
  await bar.getByLabel('Remind me').selectOption('+7d');
  await bar.getByRole('button', { name: 'Apply to the marked' }).click();
  await expect(page.getByRole('status').getByText('Saved: 3.')).toBeVisible();
  expect(writes).toBe(1);
  for (const n of [1, 2, 3]) {
    expect(text(n)).toMatch(/^effort: S$/m);
    expect(text(n)).toMatch(/^remind: /m);
    expect(text(n)).toMatch(/batch/);
  }
  expect(text(2)).toMatch(/old/);

  // Taken back: every file as it was.
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').getByText('Undone.')).toBeVisible();
  for (const n of [1, 2, 3]) {
    expect(text(n)).not.toMatch(/^effort:/m);
    expect(text(n)).not.toMatch(/^remind:/m);
    expect(text(n)).not.toMatch(/batch/);
  }

  // A tag taken off the marked tasks; effort and the reminder taken away with the choice "remove".
  await page.getByRole('button', { name: 'Mark all shown' }).click();
  await bar.getByPlaceholder('Remove tags').fill('shared');
  await bar.getByRole('button', { name: 'Apply to the marked' }).click();
  await expect(page.getByRole('status').getByText('Saved: 1.')).toBeVisible();
  expect(text(2)).toMatch(/old/);
  expect(text(2)).not.toMatch(/shared/);

  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the command palette: Ctrl+K, an action by a few letters, a task by its words, a change of the selected task, what was chosen comes first', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  for (const n of [1, 2]) await capture(page, `Palette e2e ${n}`);
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const box = palette.getByRole('combobox');

  // Opens with Ctrl+K, has no violation, closes with Escape.
  await page.keyboard.press('Control+k');
  await expect(palette).toBeVisible();
  await expect(box).toBeFocused();
  await expectAccessible(page, 'the command palette');
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();

  // Opened again at once, without waiting for it to be gone: the end of the one before must not close the new one.
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Control+k');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    await expect(palette).toBeVisible();
    await page.waitForTimeout(100);
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  }

  // An action by letters in order: the board.
  await page.keyboard.press('Control+k');
  await box.fill('gbo');
  await expect(palette.getByRole('option').first()).toContainText('Go to Board');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByRole('group', { name: 'Board' })).toBeVisible();

  // A task by the words of its title: it is selected in the list.
  await page.keyboard.press('Control+k');
  await box.fill('palette e2e 2');
  await expect(palette.getByRole('option').first()).toContainText('Palette e2e 2');
  await page.keyboard.press('Enter');
  await expect(page.locator('aside.detail')).toContainText('Palette e2e 2');
  await expect(page.getByRole('searchbox', { name: /search/i }).first()).toBeVisible();

  // An action on the selected task: its status, written through the engine.
  await page.keyboard.press('Control+k');
  await box.fill('status doing');
  await expect(palette.getByRole('option').first()).toContainText('Selected task: status doing');
  await page.keyboard.press('Enter');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'palette-e2e-2.md');
  await expect.poll(() => readFileSync(file, 'utf8')).toMatch(/^status: doing$/m);

  // What was chosen comes first: the task is offered with an empty box, and the action that was used leads (the
  // status the task has now is not offered again).
  await page.keyboard.press('Control+k');
  await expect(palette.getByRole('option', { name: /Palette e2e 2/ })).toBeVisible();
  await expect(palette.getByRole('option').first()).toContainText('Go to Board');
  await expect(palette.getByRole('option', { name: /status doing/ })).toHaveCount(0);
  // Words that match nothing say so.
  await box.fill('qqqqzzzz');
  await expect(palette.getByText('Nothing matches')).toBeVisible();
  await page.keyboard.press('Escape');

  // Ctrl+K works from the menu, too (the float of the task that was chosen closed first), and the page is quiet.
  await closeFloat(page);
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Command palette ...' }).click();
  await expect(palette).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the conflict center keeps a refused change, shows wanted and now, and tries it again on the version that is there', async ({
  page,
}) => {
  // About 20 s alone, and it holds writes back on purpose: in a full run on a busy machine it hit the 30 s of a test.
  test.slow();
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await capture(page, 'Conflict e2e 1');
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Conflict e2e');
  await expect(page.locator('.rows .line')).toHaveCount(1);
  await page.locator('button.row', { hasText: 'Conflict e2e 1' }).click();
  const detail = page.locator('aside.detail');
  await expect(detail).toContainText('Conflict e2e 1');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'conflict-e2e-1.md');

  // The first write goes out with a version that is not the file's: the engine refuses it, as it would after a
  // change by another program. Nothing is written.
  let spoiled = false;
  await page.route('**/api/tasks/ops', async (route) => {
    const body = route.request().postData() ?? '';
    if (!spoiled && body.includes('"patch"')) {
      spoiled = true;
      await route.continue({ postData: body.replace(/"if_match":"[^"]*"/, '"if_match":"sha256:0000000000000000"') });
      return;
    }
    await route.continue();
  });
  await detail.getByLabel('Status').selectOption('parked');
  // The float of the task is modal: it has the button of the bar of the page too, which could not be reached from it.
  const button = taskFloat(page).getByRole('button', { name: /Refused changes: 1/ });
  const barButton = page.getByRole('banner').getByRole('button', { name: /Refused changes: 1/ });
  await expect(barButton).toBeAttached();
  await expect(barButton).toHaveText('Refused changes: 1');
  // After a few seconds only the number stays (the words stay as its name).
  await expect(barButton).toHaveText('1', { timeout: 10_000 });
  await expect(barButton).toHaveAccessibleName('Refused changes: 1');
  await expect(button).toBeVisible();
  expect(readFileSync(file, 'utf8')).not.toMatch(/^status: parked$/m);
  // The field shows what the file has, not the refused choice (the choice is kept in the conflict center).
  await expect(taskFloat(page).locator('[data-field="status"]')).toHaveValue('open');
  await expect(detail.locator('[data-field="status"]')).toHaveValue('open');

  // The center says what was wanted and what is there now.
  await button.click();
  const center = page.getByRole('dialog', { name: /Refused changes/ });
  await expect(center).toBeVisible();
  await expect(center).toContainText('Conflict e2e 1');
  const row = center.getByRole('row', { name: /Status/ });
  await expect(row).toContainText('parked');
  await expect(row).toContainText('open');
  await expectAccessible(page, 'the conflict center');
  expect(await violations(page)).toEqual([]);

  // Try again: it is written on the version that is there, and the list is empty.
  await center.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => readFileSync(file, 'utf8')).toMatch(/^status: parked$/m);
  await expect(center).toBeHidden();
  await expect(page.getByRole('button', { name: /Refused changes/ })).toHaveCount(0);

  // A second refusal, let go of: nothing is written and the button is gone.
  spoiled = false;
  await detail.getByLabel('Status').selectOption('doing');
  await expect(button).toBeVisible();
  // One more refused while only the number shows: the words come back for the new one, then the number again.
  await expect(barButton).toHaveText('1', { timeout: 10_000 });
  spoiled = false;
  await detail.locator('[data-field="prio"]').selectOption('1');
  const barButtonNow = page.getByRole('banner').getByRole('button', { name: /Refused changes/ });
  await expect(barButtonNow).toHaveText('Refused changes: 2');
  await expect(barButtonNow).toHaveText('2', { timeout: 10_000 });
  await taskFloat(page).getByRole('button', { name: /Refused changes: 2/ }).click();
  await center.getByRole('button', { name: 'Let go' }).first().click();
  await center.getByRole('button', { name: 'Let go' }).click();
  await expect(center).toBeHidden();
  await expect(page.getByRole('button', { name: /Refused changes/ })).toHaveCount(0);
  expect(readFileSync(file, 'utf8')).toMatch(/^status: parked$/m);

  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the detail sets scope, category and severity, and a severity only fits a bug or security task', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await open(page, 'lib.nvim/alpha');
  const detail = page.locator('aside.detail');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'alpha.md');
  const scope = detail.locator('fieldset[data-field="scope"]');
  const category = detail.locator('fieldset[data-field="category"]');
  const severity = detail.locator('select[data-field="severity"]');

  // a scope word: written as a list, taken away again
  await write(page, () => scope.getByRole('checkbox', { name: 'health' }).check());
  expect(readFileSync(file, 'utf8')).toMatch(/^scope: \[.*health.*\]$/m);
  await expect(scope.getByRole('checkbox', { name: 'health' })).toBeChecked();
  await write(page, () => scope.getByRole('checkbox', { name: 'health' }).uncheck());
  expect(readFileSync(file, 'utf8')).not.toMatch(/^scope:.*health/m);

  // a task that is no bug or security: the severity is greyed out
  await expect(severity).toBeDisabled();
  await expect(detail.getByText('only for bug and security')).toBeVisible();
  await write(page, () => category.getByRole('checkbox', { name: 'security' }).check());
  expect(readFileSync(file, 'utf8')).toMatch(/^category: \[.*security.*\]$/m);
  await expect(severity).toBeEnabled();
  await write(page, () => severity.selectOption('high'));
  expect(readFileSync(file, 'utf8')).toMatch(/^severity: high$/m);

  // put it back
  await write(page, () => severity.selectOption(''));
  await write(page, () => category.getByRole('checkbox', { name: 'security' }).uncheck());
  expect(readFileSync(file, 'utf8')).not.toMatch(/^severity:/m);
  expect(await violations(page)).toEqual([]);
});

test('a step is added to the plan of a task, and a step or a note becomes a task of its own', async ({ page }) => {
  const slug = `steps-e2e-${Date.now().toString(36)}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Steps here\nstatus: open\n---\n\nbody\n`);
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await open(page, `lib.nvim/${slug}`);
  const detail = page.locator('aside.detail');
  const box = detail.getByRole('textbox', { name: /Add a step/ });
  const add = detail.getByRole('button', { name: 'Add step' });
  // Not locked for an empty field: that is said at the field (form-errors-rest.spec.ts).
  await expect(add).toBeEnabled();
  await box.fill('the first step');
  await write(page, () => add.click());
  await expect(box).toHaveValue('');
  expect(readFileSync(file, 'utf8')).toMatch(/\[ \] 1\. the first step/);
  await expect(detail.getByRole('checkbox', { name: /the first step/ })).toBeVisible();
  await box.fill('the second step');
  await write(page, () => box.press('Enter'));
  expect(readFileSync(file, 'utf8')).toMatch(/\[ \] 2\. the second step/);

  // The line goes into New task as its title; the task it came from stays.
  await detail.getByRole('button', { name: /Make a task of the step: .*the second step/ }).click();
  const capture = page.getByRole('dialog', { name: 'New task' });
  await expect(capture.getByLabel('Title')).toHaveValue('the second step');
  await expect(capture.getByLabel('Area')).toHaveValue('lib.nvim');
  await capture.getByRole('button', { name: /Cancel|Close/ }).first().click();
  await expect(capture).toHaveCount(0);
  await detail.getByRole('textbox', { name: /Add a note/ }).fill('a note that is a task');
  await detail.getByRole('button', { name: 'Make a task of it' }).click();
  await expect(capture.getByLabel('Title')).toHaveValue('a note that is a task');
  await page.keyboard.press('Escape');
  expect(readFileSync(file, 'utf8')).toMatch(/\[ \] 2\. the second step/);
  expect(await violations(page)).toEqual([]);
});

test('with the save button a category stays what it is: taken away with no crash, and one from a tag stays ticked', async ({ page }) => {
  const slug = `draft-cat-e2e-${Date.now().toString(36)}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Draft category\nstatus: open\nkind: bug\ntags: [docs]\n---\n\nbody\n`);
  await page.addInitScript(() => localStorage.setItem('tasks-desktop.save-mode', 'manual'));
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await open(page, `lib.nvim/${slug}`);
  const category = page.locator('aside.detail fieldset[data-field="category"]');
  const security = category.getByRole('checkbox', { name: 'security' });
  await security.check();
  await expect(category.getByRole('checkbox', { name: 'docs' })).toBeChecked();
  await security.uncheck();
  await expect(security).not.toBeChecked();
  await expect(category.getByRole('checkbox', { name: 'docs' })).toBeChecked();
  await expect(category.getByRole('checkbox', { name: 'bug' })).toBeChecked();
  expect(await violations(page)).toEqual([]);
});

test('a category that comes from a tag is locked, and ticking another does not write it into the file', async ({ page }) => {
  const slug = `derived-cat-e2e-${Date.now().toString(36)}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Derived category\nstatus: open\ntags: [docs]\n---\n\nbody\n`);
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await open(page, `lib.nvim/${slug}`);
  const category = page.locator('aside.detail fieldset[data-field="category"]');
  const docs = category.getByRole('checkbox', { name: 'docs' });
  await expect(docs).toBeChecked();
  await expect(docs).toBeDisabled();
  await write(page, () => category.getByRole('checkbox', { name: 'security' }).check());
  expect(readFileSync(file, 'utf8')).toMatch(/^category: \[?security\]?$/m);
  await expect(docs).toBeChecked();
  expect(await violations(page)).toEqual([]);
});

test('the list sorts by the due date, in the order the engine gives', async ({ page }) => {
  const stamp = Date.now().toString(36);
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  for (const [name, due] of [['later', '2030-02-01'], ['sooner', '2030-01-01']]) {
    writeFileSync(join(dir, `duesort-${name}-${stamp}.md`), `---
title: Duesort ${stamp} ${name}
status: open
due: ${due}
---

body
`);
  }
  await pair(page);
  await showList(page);
  const box = page.getByRole('searchbox').first();
  await box.fill(`Duesort ${stamp}`);
  const rows = page.locator('button.row .title');
  await expect(rows).toHaveCount(2);
  await page.locator('select[data-sort]').selectOption('due');
  await expect(page.locator('select[data-sort]')).toHaveValue('due');
  await expect(rows.first()).toContainText('sooner');
  await page.locator('select[data-sort]').selectOption('default');
  await box.fill('');
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the list sorts by the creation date from a group of dates, shows the date and keeps the choice after a reload', async ({ page }) => {
  const stamp = Date.now().toString(36);
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  // The plan order (ties end by name) puts the older one first; the order by creation date the newer one.
  for (const [slug, name, created] of [['a', 'older', '2020-01-01'], ['b', 'newer', '2020-06-01']]) {
    writeFileSync(join(dir, `datesort-${stamp}-${slug}.md`), `---
title: Datesort ${stamp} ${name}
status: open
prio: 2
created: ${created}
updated: ${created}
---

body
`);
  }
  await pair(page);
  await showList(page);
  const box = page.getByRole('searchbox').first();
  await box.fill(`Datesort ${stamp}`);
  const rows = page.locator('button.row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator('.title')).toContainText('older');
  await expect(rows.first().locator('[data-stamp]')).toHaveCount(0);

  const sort = page.locator('select[data-sort]');
  await expect(sort.locator('optgroup[label="Date"] option')).toHaveText([
    'Due date',
    'Newest created first',
    'Oldest created first',
    'Last changed',
    'Longest unchanged',
    'Next reminder',
  ]);
  await sort.selectOption({ label: 'Newest created first' });
  await expect(sort).toHaveValue('created-desc');
  await expect(rows.first().locator('.title')).toContainText('newer');
  await expect(rows.first().locator('[data-stamp="created"]')).toHaveText('Created 2020-06-01');

  await page.reload();
  await expect(sort).toHaveValue('created-desc');
  await box.fill(`Datesort ${stamp}`);
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator('.title')).toContainText('newer');

  await sort.selectOption('default');
  await box.fill('');
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the calendar shows a task on its due day; dragging sets the date, dragging to the list takes it away', async ({ page }) => {
  // The month and the list of the tasks without a date whole in the window: a drag that has to scroll between the
  // chip (low in a long list) and today (in the last row) moves the page under the pressed mouse, and another chip
  // is dragged (red on 2026-11-23, the Monday of the last row).
  await page.setViewportSize({ width: 1280, height: 1600 });
  await watchViolations(page);
  await pair(page);
  const title = `Calendar drag ${Date.now()}`;
  await capture(page, title);
  await chooseView(page, 'Office', 'Calendar');
  const heading = page.locator('[data-calendar-heading]');
  await expect(heading).toBeVisible();
  const today = page.locator('td.today');
  await expect(today).toHaveCount(1);
  const day = (await today.getAttribute('data-day')) ?? '';
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const fileOf = () => readdirSync(dir).find((name) => readFileSync(join(dir, name), 'utf8').includes(`title: ${title}`));

  // A new task has no date: it is in the list on the right. Dragged onto today it gets that due date.
  // The calendar has no card or title that tells a write is over: the answer of the write is waited for.
  const answered = async (p: Page, step: () => Promise<unknown>) => {
    const answer = nextAnswer(p);
    await step();
    await answer;
  };
  const loose = page.locator('aside.loose');
  const chip = loose.locator('.chip', { hasText: title });
  await expect(chip).toBeVisible();
  await closeToast(page);
  await answered(page, () => chip.dragTo(today));
  expect(fileOf(), 'the task file').toBeDefined();
  await expect.poll(() => readFileSync(join(dir, fileOf()!), 'utf8')).toContain(`due: ${day}`);
  await expect(today.locator('.chip.due', { hasText: title })).toBeVisible();
  await expect(loose.locator('.chip', { hasText: title })).toHaveCount(0);

  // The week is the hour grid: the task stands in its bar above the hours, and a click on it opens the task.
  await page.locator('label.mode select').first().selectOption('week');
  const barChip = page.locator('[data-timegrid="week"] [data-allday] .chip.task', { hasText: title });
  await expect(barChip).toBeVisible();
  await barChip.click();
  await expect(taskFloat(page)).toBeVisible();
  await closeFloat(page);
  await page.locator('label.mode select').first().selectOption('month');

  // Dragged back to the list the date is gone.
  await closeToast(page);
  await answered(page, () => page.locator('td.today .chip.due', { hasText: title }).dragTo(loose));
  await expect.poll(() => readFileSync(join(dir, fileOf()!), 'utf8')).not.toContain('due:');
  await expect(loose.locator('.chip', { hasText: title })).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test('the calendar is worked with the keys: m and Enter put a task on a day, Shift with an arrow moves it, Delete takes the date away', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  const title = `Calendar keys ${Date.now()}`;
  await capture(page, title);
  await chooseView(page, 'Office', 'Calendar');
  // The month has the day cells the keys walk over (the week is the hour grid).
  await page.locator('label.mode select').first().selectOption('month');
  const today = page.locator('td.today');
  await expect(today).toHaveCount(1);
  const day = (await today.getAttribute('data-day')) ?? '';
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const fileOf = () => readdirSync(dir).find((name) => readFileSync(join(dir, name), 'utf8').includes(`title: ${title}`));
  const answered = async (step: () => Promise<unknown>) => {
    const answer = nextAnswer(page);
    await step();
    await answer;
  };

  // One day takes Tab: today. The task without a date is picked up, and the day the keys are on takes the focus.
  await expect(page.locator('td[data-day][tabindex="0"]')).toHaveCount(1);
  const loose = page.locator('aside.loose').locator('.chip', { hasText: title });
  await loose.focus();
  await page.keyboard.press('m');
  await expect(today).toBeFocused();
  await expect(page.locator('[data-calendar-carry]')).toContainText(title);
  expect(await violations(page)).toEqual([]);

  // The arrow goes to tomorrow (into the next week, on a Sunday), Enter puts the task there.
  await page.keyboard.press('ArrowRight');
  const tomorrow = page.locator(`td[data-day="${next}"]`);
  await expect(tomorrow).toBeFocused();
  await answered(() => page.keyboard.press('Enter'));
  expect(fileOf(), 'the task file').toBeDefined();
  await expect.poll(() => readFileSync(join(dir, fileOf()!), 'utf8'), { timeout: WRITE_BUDGET }).toContain(`due: ${next}`);
  await expect(tomorrow.locator('.chip.due', { hasText: title })).toBeFocused();
  await expect(page.locator('[data-calendar-carry]')).toBeEmpty();

  // Shift with the arrow moves the due date a day back, and the focus goes with the task.
  await answered(() => page.keyboard.press('Shift+ArrowLeft'));
  await expect.poll(() => readFileSync(join(dir, fileOf()!), 'utf8'), { timeout: WRITE_BUDGET }).toContain(`due: ${day}`);
  await expect(page.locator(`td[data-day="${day}"] .chip.due`, { hasText: title })).toBeFocused();

  // Delete takes the date away: the task is in the list without a date again.
  await answered(() => page.keyboard.press('Delete'));
  await expect.poll(() => readFileSync(join(dir, fileOf()!), 'utf8'), { timeout: WRITE_BUDGET }).not.toContain('due:');
  await expect(loose).toBeFocused();
  expect(await violations(page)).toEqual([]);

  // The chord of the page still works from a day of the grid: g l is the list, not a step to the next day.
  await today.focus();
  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(page.getByRole('heading', { level: 1, name: 'List' })).toBeVisible();
  expect(consoleProblems.get(page)).toEqual([]);
});

/** The day `n` days from today as the page counts it (the local day of this machine), `YYYY-MM-DD`. */
function localDay(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('the timeline shows a task as a bar from start to due; the keys, a drag and the table move its dates through the engine', async ({ page }) => {
  const tasks = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const file = join(tasks, 'timeline-bar-e2e.md');
  const next = join(tasks, 'timeline-bar-e2e-next.md');
  writeFileSync(file, `---\ntitle: Timeline bar e2e\nstatus: open\nkind: task\nstart: ${localDay(0)}\ndue: ${localDay(3)}\n---\n\nA bar.\n`);
  // It waits for the bar and begins before the bar ends: the arrow points back.
  writeFileSync(next, `---\ntitle: Timeline bar e2e next\nstatus: open\nkind: task\ndue: ${localDay(1)}\nafter: [lib.nvim/timeline-bar-e2e]\n---\n\nA mark.\n`);
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Timeline bar e2e');
  await chooseView(page, 'Office', 'Timeline');
  const id = 'lib.nvim/timeline-bar-e2e';
  const bar = page.locator(`[data-bar="${id}"]`);
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('data-from', localDay(0));
  await expect(bar).toHaveAttribute('data-to', localDay(3));
  await expect(page.locator('[data-timeline-today]')).toBeVisible();
  await expect(page.locator(`[data-arrow="${id}>${id}-next"]`)).toHaveClass(/back/);
  expect(await violations(page)).toEqual([]);

  // The timeline has no card that tells a write is over: its answer is waited for, and the grip of the row is back.
  const grip = page.locator('.row', { has: bar }).locator('.grip');
  const answered = async (step: () => Promise<unknown>) => {
    const answer = nextAnswer(page);
    await step();
    await answer;
    await expect(grip).toBeVisible({ timeout: WRITE_BUDGET });
  };

  // The keys: on the end of the bar, Shift with the arrow twice shows where it would land; letting go writes once.
  await page.locator(`[data-column="name"][data-task="${id}"]`).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator(`[data-column="end"][data-task="${id}"]`)).toBeFocused();
  await page.keyboard.down('Shift');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(bar).toHaveAttribute('data-to', localDay(5));
  expect(readFileSync(file, 'utf8')).toContain(`due: ${localDay(3)}`);
  await answered(() => page.keyboard.up('Shift'));
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`due: ${localDay(5)}`);
  expect(readFileSync(file, 'utf8')).toContain(`start: ${localDay(0)}`);

  // The mouse drags the bar two days on (a month zoom: 14 pixels a day): both dates move, and no task opens.
  const box = (await bar.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 28, box.y + box.height / 2, { steps: 4 });
  await expect(bar).toHaveAttribute('data-from', localDay(2));
  await answered(() => page.mouse.up());
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`start: ${localDay(2)}`);
  expect(readFileSync(file, 'utf8')).toContain(`due: ${localDay(7)}`);
  await expect(taskFloat(page)).toHaveCount(0);

  // The table sets a date in a field, when the field is left or on Enter (typing a date passes through others); a
  // start after the due date is refused by the engine and not kept in the field.
  await page.getByText('As a list, with the dates in fields').click();
  const start = page.getByLabel('Start of Timeline bar e2e', { exact: true });
  await start.fill(localDay(1));
  expect(readFileSync(file, 'utf8'), 'nothing is written before the field is left').toContain(`start: ${localDay(2)}`);
  await answered(() => start.press('Enter'));
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`start: ${localDay(1)}`);
  const refused = nextAnswer(page);
  await start.fill(localDay(9));
  await page.getByLabel('Due date of Timeline bar e2e', { exact: true }).focus();
  await refused;
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(start).toHaveValue(localDay(1));
  expect(readFileSync(file, 'utf8')).toContain(`start: ${localDay(1)}`);

  // Another zoom and the rows by area: the bar is still there, under the head of its area.
  await page.locator('select[data-timeline-zoom]').selectOption('week');
  await page.locator('select[data-timeline-group]').selectOption('area');
  await expect(page.locator('[data-group="area:lib.nvim"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(bar).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
  removeFile(file);
  removeFile(next);
});

test('a reminder at a time of day is told by a system notice while the page is open, once, and a click opens the reminders', async ({ page }) => {
  const title = 'Desk notice e2e';
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'desk-notice-e2e.md');
  // The time of the day is the first minute: the notice is due whenever the test runs (a time that has passed is told late).
  writeFileSync(file, `---\ntitle: ${title}\nstatus: open\nkind: task\nremind: ${localDay(0)}\nremind_at: "00:00"\n---\n\nNot for a notice.\n`);
  // A browser here would show a real notice: the page gets a recorder in its place, with the permission given.
  await page.addInitScript(() => {
    const told: { title: string; body: string; tag: string }[] = [];
    (window as unknown as { __told: typeof told }).__told = told;
    class Recorder {
      static permission = 'granted';
      static async requestPermission(): Promise<string> {
        return 'granted';
      }
      onclick: (() => void) | null = null;
      constructor(
        public title: string,
        options: { body: string; tag: string },
      ) {
        told.push({ title, body: options.body, tag: options.tag });
        (window as unknown as { __last: Recorder }).__last = this;
      }
      close(): void {}
    }
    (window as unknown as { Notification: typeof Recorder }).Notification = Recorder;
  });
  await watchViolations(page);
  await pair(page);
  const told = () => page.evaluate(() => (window as unknown as { __told: { title: string; tag: string }[] }).__told);
  expect(await told()).toEqual([]);

  // Off until it is switched on in Options; then the due reminder is told, once.
  await toggleOption(page, 'Notice on this PC for due reminders');
  await expect.poll(async () => (await told()).filter((n) => n.title === title)).toHaveLength(1);
  expect((await told()).find((n) => n.title === title)?.tag).toBe('at|lib.nvim/desk-notice-e2e');

  // Not again: a reload of the page remembers that it was told today.
  await page.reload();
  await showList(page);
  await page.waitForTimeout(500);
  expect((await told()).filter((n) => n.title === title)).toHaveLength(0);

  // A click on the notice brings the reminders to the front (told again: the record of the day is taken away first).
  await page.evaluate(() => localStorage.removeItem('tasks-desktop.desk-notice-told'));
  await toggleOption(page, 'Notice on this PC for due reminders');
  await toggleOption(page, 'Notice on this PC for due reminders');
  await expect.poll(async () => (await told()).filter((n) => n.title === title)).toHaveLength(1);
  await page.evaluate(() => (window as unknown as { __last: { onclick: () => void } }).__last.onclick());
  await expect(page.locator('[data-reminder="lib.nvim/desk-notice-e2e"]')).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the reminders view lists a reminder by its day and shows the mail of the hub; a hub without a mail account sends nothing', async ({ page }) => {
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'reminder-mail-e2e.md');
  writeFileSync(file, `---\ntitle: Reminder mail e2e\nstatus: open\nkind: task\nremind: ${localDay(-1)}\n---\n\nThe text of the task is not for a mail.\n`);
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'Office', 'Reminders');
  const id = 'lib.nvim/reminder-mail-e2e';
  const row = page.locator(`[data-reminder="${id}"]`);
  await expect(row).toBeVisible();
  await expect(row.locator('[data-due]')).toBeVisible();
  expect(await violations(page)).toEqual([]);

  // Nothing is asked of the hub before a reminder is chosen and the address is one.
  const preview = page.getByRole('button', { name: 'Show the mail' });
  await expect(preview).toBeDisabled();
  await row.getByRole('checkbox').check();
  await page.getByLabel('To', { exact: true }).fill('me@example');
  await expect(preview).toBeDisabled();
  await page.getByLabel('To', { exact: true }).fill('me@example.org');
  await preview.click();

  // The mail is the hub's: the day, the title and the id, nothing of the text of the task.
  const mail = page.getByRole('region', { name: 'The mail' });
  await expect(mail).toBeVisible();
  await expect(mail).toContainText('Reminder: 1 task');
  await expect(mail.locator('pre')).toContainText(`${localDay(-1)}  Reminder mail e2e  (${id})`);
  await expect(mail.locator('pre')).not.toContainText('not for a mail');
  // This hub has no mail account: it says so, and the mail cannot be sent.
  await expect(mail.locator('[data-no-account]')).toBeVisible();
  await expect(mail.getByRole('button', { name: /Send 1 reminders/ })).toBeDisabled();
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
  removeFile(file);
});

test('the reminders view lists what is due without a reminder, and what is finished in a part that is folded', async ({ page }) => {
  const area = join(state().vault, 'lib.nvim');
  const open = join(area, 'ROADMAP', 'tasks', 'due-only-e2e.md');
  const finished = join(area, 'Backlog', 'TASKS', `${localDay(-1)}_was-due-e2e.md`);
  writeFileSync(open, `---\ntitle: Due only e2e\nstatus: open\nkind: task\ndue: ${localDay(-1)}\n---\n\nText.\n`);
  writeFileSync(finished, `---\ntitle: Was due e2e\nstatus: done\nkind: task\ndue: ${localDay(-2)}\n---\n\nText.\n`);
  try {
    await watchViolations(page);
    await pair(page);
    await chooseView(page, 'Office', 'Reminders');
    const due = page.locator('[data-due-task="lib.nvim/due-only-e2e"]');
    await expect(due).toBeVisible();
    await expect(due.locator('[data-due]')).toHaveText('overdue');
    const part = page.locator('[data-finished-part]');
    const row = part.locator('[data-finished-task="lib.nvim/was-due-e2e"]');
    await expect(part).not.toHaveAttribute('open');
    await expect(row).toHaveCount(0);
    // On a phone's width too: opened by the keyboard, nothing pushes the page aside, and it reads well in both themes.
    await page.setViewportSize({ width: 390, height: 800 });
    await part.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(row).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('main')!.scrollWidth - document.querySelector('main')!.clientWidth)).toBeLessThanOrEqual(1);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      if (process.env['REM_SHOTS']) await page.screenshot({ path: `${process.env['REM_SHOTS']}/rem-${colorScheme}.png` });
      expect(await violations(page)).toEqual([]);
    }
    await row.getByRole('button', { name: 'Was due e2e' }).click();
    await expect(page.getByRole('dialog')).toContainText('Was due e2e');
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    removeFile(open);
    removeFile(finished);
  }
});

test('a task past its due date is marked on its board card and found by the overdue filter', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  const title = `Overdue card ${Date.now()}`;
  await capture(page, title, { keep: true });
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const fileOf = () => readdirSync(dir).find((name) => readFileSync(join(dir, name), 'utf8').includes(`title: ${title}`));
  // a day long gone
  const due = taskFloat(page).locator('input[data-field="due"]');
  await write(page, () => due.fill('2020-01-02'));
  await expect.poll(() => readFileSync(join(dir, fileOf()!), 'utf8')).toContain('due: 2020-01-02');
  await closeFloat(page);

  // the card of the board carries the mark
  await chooseView(page, 'View', 'Board');
  const card = page.locator('button.card', { hasText: title });
  await expect(card).toBeVisible();
  await expect(card.locator('.tag.overdue')).toContainText('2020-01-02');

  // the list: the filter keeps only the late tasks, with a chip that takes it off again
  await showList(page);
  const row = page.locator('button.row', { hasText: title });
  await expect(row).toBeVisible();
  await page.getByText('More filters', { exact: false }).first().click();
  const pick = page.getByLabel('Overdue only');
  await pick.check();
  await expect(row).toBeVisible();
  await expect(page.locator('button.row', { hasText: 'alpha' })).toHaveCount(0);
  await pick.uncheck();
  await expect(page.locator('button.row').nth(1)).toBeVisible();
  expect(await violations(page)).toEqual([]);

  // the task lies in the shared vault: taken away again
  removeFile(join(dir, fileOf()!));
});

test('a step is ticked in the detail, the file changes when the engine wrote it, and undo takes it back', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await open(page, 'lib.nvim/alpha');
  const detail = page.locator('aside.detail');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'alpha.md');

  // Steps 1 and 2 have a box; step 3 is dropped and has none.
  await expect(detail.getByRole('checkbox', { name: /^\d+\. / })).toHaveCount(2);
  const box = detail.getByRole('checkbox', { name: /2\. second/ });
  await expect(box).not.toBeChecked();
  expect(readFileSync(file, 'utf8')).toContain('- [ ] 2. second');

  await box.click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  await expect(box).toBeChecked();
  expect(readFileSync(file, 'utf8')).toContain('- [x] 2. second');
  await expectAccessible(page, 'the detail with its steps and the note box');

  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(box).not.toBeChecked();
  expect(readFileSync(file, 'utf8')).toContain('- [ ] 2. second');
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a note is added to a task, dated, below its notes; the box empties only when it was written', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Task that gets a note');
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  const id = (await page.locator('aside.detail .id').innerText()).trim();
  const detail = page.locator('aside.detail');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${id.split('/')[1]}.md`);

  const box = detail.getByRole('textbox', { name: /Add a note/ });
  const add = detail.getByRole('button', { name: 'Add note' });
  // Not locked for an empty field: that is said at the field (form-errors-rest.spec.ts).
  await expect(add).toBeEnabled();
  await box.fill('looked at it, nothing found');
  await add.click();
  await expect(page.getByRole('status').getByText('Saved.').last()).toBeVisible();
  await expect(box).toHaveValue('');
  // The text of the task is read again and shows the line.
  await expect(detail.locator('.prose, pre.body')).toContainText('looked at it, nothing found');
  expect(readFileSync(file, 'utf8')).toMatch(/\n- \d{4}-\d{2}-\d{2}: looked at it, nothing found\n/);
  // A line cannot be taken back from the page: the toast offers no undo for it.
  await expect(page.getByRole('status').getByRole('button', { name: 'Undo' })).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a task is discarded with a reason: it is parked and the reason is noted, not counted as done', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Task that is discarded');
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  const id = (await page.locator('aside.detail .id').innerText()).trim();
  const detail = page.locator('aside.detail');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${id.split('/')[1]}.md`);

  const box = detail.getByRole('textbox', { name: /Discard this task/ });
  const button = detail.getByRole('button', { name: 'Discard', exact: true });
  // Not locked for an empty reason: that is said at the field (form-errors-rest.spec.ts).
  await expect(button).toBeEnabled();
  await box.fill('superseded by the other plan');
  await button.click();
  await expect(page.getByRole('status').getByText('Saved.').last()).toBeVisible();
  await expect(detail.locator('.prose, pre.body')).toContainText('Discarded: superseded by the other plan');
  const text = readFileSync(file, 'utf8');
  expect(text).toMatch(/\nstatus: parked\n/);
  expect(text).toMatch(/\n- \d{4}-\d{2}-\d{2}: Discarded: superseded by the other plan\n/);
  // A parked task offers no second discard.
  await expect(box).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a task is moved to another area: the id changes, the file follows, the selection too, and undo brings it back', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Task that changes its area');
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  const id = (await page.locator('aside.detail .id').innerText()).trim();
  const slug = id.split('/')[1];
  const detail = page.locator('aside.detail');
  const from = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  const to = join(state().vault, 'cascade.nvim', 'ROADMAP', 'tasks', `${slug}.md`);

  const target = detail.getByRole('combobox', { name: 'Move to another area' });
  await target.selectOption('cascade.nvim');
  await detail.getByRole('button', { name: 'Check the move' }).click();
  await expect(detail.getByRole('button', { name: `Move (becomes cascade.nvim/${slug})` })).toBeVisible();
  expect(existsSync(from)).toBe(true);
  expect(existsSync(to)).toBe(false);
  await detail.getByRole('button', { name: `Move (becomes cascade.nvim/${slug})` }).click();
  await expect(page.getByRole('status').getByText('Saved.').last()).toBeVisible();
  await expect(page.locator('aside.detail .id')).toHaveText(`cascade.nvim/${slug}`);
  expect(existsSync(from)).toBe(false);
  expect(existsSync(to)).toBe(true);

  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/${slug}`);
  expect(existsSync(from)).toBe(true);
  expect(existsSync(to)).toBe(false);
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the marked tasks are moved to another area in one batch: a dry run first, a taken slug stays with its reason, the files and the references follow, undo brings them back', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  // A name of its own for each repeat (--repeat-each with the one worker shares the vault), of a fixed width: no
  // repeat's word is a part of another's.
  const tag = `r${String(test.info().repeatEachIndex).padStart(3, '0')}t${test.info().retry}`;
  const title = `Bulk move e2e ${tag}`;
  const slug = `bulk-move-e2e-${tag}`;
  for (const n of [1, 2, 3]) await capture(page, `${title} ${n}`);
  const file = (area: string, n: number) => join(state().vault, area, 'ROADMAP', 'tasks', `${slug}-${n}.md`);
  /** The id the `after` of a file names, written as a list or as one id. */
  const afterOf = (path: string) =>
    (readFileSync(path, 'utf8').split('\n').find((line) => line.startsWith('after: ')) ?? '')
      .slice('after: '.length)
      .replace('[', '')
      .replace(']', '');
  // The first waits for the second: the reference follows the move (and comes back with the undo).
  addFrontmatter(`${slug}-1`, `after: [lib.nvim/${slug}-2]`);
  // The slug of the third is taken in the other area: it cannot go there.
  const occupant = file('cascade.nvim', 3);
  writeFileSync(occupant, readFileSync(file('lib.nvim', 3), 'utf8').replace(/^title: .*$/m, 'title: Occupant of a slug'));
  try {
    // The search finds the occupant too (by its id): four rows, three marked.
    await page.getByRole('searchbox', { name: /search/i }).first().fill(slug);
    await expect(page.locator('.rows .line')).toHaveCount(4);
    // The page holds the new version of the first file when its relation shows (the version is what is checked on writing).
    await page.locator('button.row', { hasText: `${title} 1` }).click();
    await expect(page.locator('aside.detail').getByLabel('After')).toHaveValue(new RegExp(`${slug}-2`));
    await closeFloat(page);
    // Marked in the order 2, 1, 3: the second's move rewrites the first, so the page has to move the first before it.
    for (const n of [2, 1, 3]) await page.getByRole('checkbox', { name: `Mark lib.nvim/${slug}-${n}` }).check();
    await expect(page.getByText('3 marked')).toBeVisible();
    const bar = page.getByRole('group', { name: 'Move the marked to the area' });
    await expect(bar.getByRole('button', { name: /^Move \d/ })).toHaveCount(0);

    // The dry run: nothing is written, each task is told.
    await bar.getByRole('combobox').selectOption('cascade.nvim');
    // The region of the answer is there before the answer (a screen reader says what is put into a region that was
    // there), and empty.
    const told = page.getByRole('status', { name: 'What the moves would do' });
    await expect(told).toHaveCount(1);
    await expect(told).toBeEmpty();
    // By the keyboard, and the focus stays on the button when it turns from "Check the moves" into "Move 2".
    await bar.getByRole('button', { name: 'Check the moves' }).focus();
    await page.keyboard.press('Enter');
    await expect(bar.getByRole('button', { name: 'Move 2' })).toBeFocused();
    await expect(told).toContainText(`lib.nvim/${slug}-1 becomes cascade.nvim/${slug}-1`);
    await expect(told).toContainText(`lib.nvim/${slug}-2 becomes cascade.nvim/${slug}-2 (1 place(s) follow)`);
    await expect(told).toContainText(`lib.nvim/${slug}-3 stays: cascade.nvim/${slug}-3 is an open task already`);
    await expectAccessible(page, 'the answer of the dry run of a bulk move');
    for (const n of [1, 2, 3]) expect(existsSync(file('lib.nvim', n))).toBe(true);
    expect(existsSync(file('cascade.nvim', 1))).toBe(false);

    // The answer belongs to the version of each marked task: one that is changed meanwhile voids it.
    addFrontmatter(`${slug}-3`, 'effort: S');
    await expect(bar.getByRole('button', { name: 'Check the moves' })).toBeVisible({ timeout: 15_000 });
    await expect(told).toBeEmpty();
    // The dry run takes its time with many tasks: while it is on its way the button says so, so it is asked once.
    let delaying = true;
    await page.route('**/api/tasks/ops', async (route) => {
      if (delaying) await new Promise((resolve) => setTimeout(resolve, 1_000));
      await route.continue().catch(() => undefined);
    });
    await bar.getByRole('button', { name: 'Check the moves' }).click();
    await expect(bar.getByRole('button', { name: 'Check the moves' })).toHaveAttribute('aria-busy', 'true');
    await expect(bar.getByRole('button', { name: 'Check the moves' })).toHaveAttribute('aria-disabled', 'true');
    await expect(told).toContainText(`lib.nvim/${slug}-1 becomes cascade.nvim/${slug}-1`);
    delaying = false;

    // The move: one request, the two that can go go, the third stays marked.
    let writes = 0;
    await page.route('**/api/tasks/ops', async (route) => {
      writes += 1;
      await route.continue();
    });
    // (No detail is open beside the list to say when the write is over: the answer and the toast are waited for.)
    const moved = nextAnswer(page);
    await bar.getByRole('button', { name: 'Move 2' }).click();
    await moved;
    await expect(page.getByRole('status').getByText('Moved: 2.')).toBeVisible();
    expect(writes).toBe(1);
    for (const n of [1, 2]) {
      expect(existsSync(file('lib.nvim', n))).toBe(false);
      expect(existsSync(file('cascade.nvim', n))).toBe(true);
    }
    expect(existsSync(file('lib.nvim', 3))).toBe(true);
    expect(afterOf(file('cascade.nvim', 1))).toBe(`cascade.nvim/${slug}-2`);
    // The marks and the selection follow the new ids: nothing points at an id that is gone.
    await expect(page.locator('button.row[aria-current="true"] .id')).toHaveText(`cascade.nvim/${slug}-1`);
    await expect(page.getByText('3 marked')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: `Mark cascade.nvim/${slug}-2` })).toBeChecked();

    // Taken back: both files and the reference where they were, the selection with them.
    const undone = nextAnswer(page);
    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
    await undone;
    await expect(page.getByRole('status').getByText('Undone.')).toBeVisible();
    for (const n of [1, 2]) {
      expect(existsSync(file('lib.nvim', n))).toBe(true);
      expect(existsSync(file('cascade.nvim', n))).toBe(false);
    }
    expect(afterOf(file('lib.nvim', 1))).toBe(`lib.nvim/${slug}-2`);
    await expect(page.locator('button.row[aria-current="true"] .id')).toHaveText(`lib.nvim/${slug}-1`);
    expect(await violations(page)).toEqual([]);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    removeFile(occupant);
  }
});

test('the title, the summary and the relations are changed in the detail, and the engine refuses what is wrong', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Task to rename');
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  const id = (await page.locator('aside.detail .id').innerText()).trim();
  const detail = page.locator('aside.detail');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${id.split('/')[1]}.md`);

  await detail.getByLabel('Title', { exact: true }).fill('Task that was renamed');
  await detail.getByLabel('Title', { exact: true }).press('Enter');
  await expect(page.getByRole('status').getByText('Saved.').last()).toBeVisible();
  await expect(detail.getByRole('heading', { level: 2 })).toHaveText('Task that was renamed');
  expect(readFileSync(file, 'utf8')).toContain('title: Task that was renamed');

  await detail.getByLabel('Summary').fill('One line about it');
  await detail.getByLabel('Summary').press('Enter');
  await expect(detail.locator('p', { hasText: 'One line about it' })).toBeVisible();

  // The title may not be empty: said on the page, nothing is sent.
  await detail.getByLabel('Title', { exact: true }).fill('   ');
  await detail.getByLabel('Title', { exact: true }).press('Enter');
  await expect(page.getByRole('alert').getByText('The title may not be empty.')).toBeVisible();
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Task that was renamed');

  // A relation to a task that is not there is refused by the engine in its words, and the file stays as it was.
  const before = readFileSync(file, 'utf8');
  await detail.getByLabel('After').fill('lib.nvim/does-not-exist');
  await detail.getByLabel('After').press('Enter');
  await expect(page.getByRole('alert').getByText(/Not accepted/)).toBeVisible();
  expect(readFileSync(file, 'utf8')).toBe(before);

  // A real one is written.
  await detail.getByLabel('After').fill('lib.nvim/alpha');
  await detail.getByLabel('After').press('Enter');
  await expect(page.getByRole('status').getByText('Saved.').last()).toBeVisible();
  expect(readFileSync(file, 'utf8')).toMatch(/after: .*lib\.nvim\/alpha/);
  await expectAccessible(page, 'the detail with the title and relation fields');
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the vaults menu lists the vault that is read, and the dialog adds, shows and forgets one', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  // The vault that is read is ticked in the menu.
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { checked: true })).toHaveCount(1);
  await expect(page.getByRole('menuitemradio').first()).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitem', { name: 'Manage vaults ...' }).click();

  const dialog = page.getByRole('dialog', { name: 'Vaults' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('read now')).toBeVisible();
  await expectAccessible(page, 'the vaults dialog');

  // The button beside the field shows the folder dialog of the system (a test double here) and puts the folder in the
  // field, which can still be changed by hand.
  await dialog.getByRole('button', { name: 'Choose ...' }).click();
  await expect(dialog.getByLabel(/^Folder/)).toHaveValue(pickedFolder(state().config));
  await dialog.getByLabel(/^Folder/).fill('typed by hand');
  await expect(dialog.getByLabel(/^Folder/)).toHaveValue('typed by hand');

  // A folder that is not there is refused in the hub's words, and nothing is added.
  await dialog.getByLabel(/^Name/).fill('elsewhere');
  await dialog.getByLabel(/^Folder/).fill(join(state().vault, 'no-such-folder-here'));
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('alert').getByText(/there is no such folder/)).toBeVisible();
  await expect(dialog.getByText('elsewhere')).toHaveCount(0);

  // The folder that is read already is refused under another name: two names never read one folder.
  await dialog.getByLabel(/^Folder/).fill(state().vault);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('alert').getByText(/reads this folder already/)).toBeVisible();
  await expect(dialog.getByText('elsewhere')).toHaveCount(0);

  // A real folder of its own is added.
  const own = join(state().vault, '..', 'own-vault-e2e');
  mkdirSync(own, { recursive: true });
  await dialog.getByLabel(/^Folder/).fill(own);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('status').getByText('Vault added.')).toBeVisible();
  await expect(dialog.getByText('elsewhere')).toBeVisible();

  // Forgotten again; the files stay.
  await dialog.getByRole('button', { name: 'Forget: elsewhere' }).click();
  await expect(page.getByRole('status').getByText(/Vault forgotten/)).toBeVisible();
  await expect(dialog.getByText('elsewhere')).toHaveCount(0);
  expect(readFileSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'alpha.md'), 'utf8')).toContain('title: Alpha');
  await dialog.locator('.actions').getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  // The refused folders are 400s the browser logs by itself; nothing else may be there.
  expect((consoleProblems.get(page) ?? []).filter((m) => !m.includes('status of 400'))).toEqual([]);
});

test('a new vault is made from an empty folder and added, and the folder of the vault is shown in the file manager', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const fresh = join(state().vault, '..', 'new-vault-e2e');
  removeFile(fresh);
  const log = join(state().config, '..', 'editor.log');
  const shown = (): string[] => logLines(log).filter((l) => l.startsWith('reveal '));
  const before = shown().length;

  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Show vault folder' }).click();
  await expect.poll(() => shown().length).toBe(before + 1);

  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Manage vaults ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vaults' });
  await dialog.getByLabel(/^Name/).fill('brand-new');
  await dialog.getByLabel(/^Folder/).fill(fresh);
  await dialog.getByRole('checkbox', { name: /Make this folder a new vault/ }).check();
  // Without the name of the first area the button still sends: the field says what is missing and has the focus.
  await dialog.getByRole('button', { name: 'Make and add' }).click();
  await expect(dialog.getByLabel(/^First area/)).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel(/^First area/)).toBeFocused();
  await dialog.getByLabel(/^First area/).fill('first.nvim');
  await expectAccessible(page, 'the vaults dialog with the new vault form');
  await dialog.getByRole('button', { name: 'Make and add' }).click();
  await expect(page.getByRole('status').getByText('Vault made and added.')).toBeVisible();
  await expect(dialog.getByText('brand-new')).toBeVisible();
  expect(existsSync(join(fresh, 'first.nvim', 'ROADMAP', 'tasks'))).toBe(true);

  // A folder that has something in it is refused in the words of the hub, and nothing is added.
  await dialog.getByLabel(/^Name/).fill('twice');
  await dialog.getByLabel(/^Folder/).fill(fresh);
  await dialog.getByRole('checkbox', { name: /Make this folder a new vault/ }).check();
  await dialog.getByLabel(/^First area/).fill('other.nvim');
  await dialog.getByRole('button', { name: 'Make and add' }).click();
  await expect(page.getByRole('alert').getByText(/folder is not empty/)).toBeVisible();
  await expect(dialog.getByText('twice')).toHaveCount(0);
  expect(existsSync(join(fresh, 'other.nvim'))).toBe(false);

  // A name that is taken is refused after the folder was made; the same folder under another name goes through.
  const again = join(state().vault, '..', `make-vault-again-${Date.now().toString(36)}`);
  await dialog.getByLabel(/^Name/).fill('brand-new');
  await dialog.getByLabel(/^Folder/).fill(again);
  await dialog.getByRole('checkbox', { name: /Make this folder a new vault/ }).check();
  await dialog.getByLabel(/^First area/).fill('retry.nvim');
  await dialog.getByRole('button', { name: 'Make and add' }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(dialog.getByText('Forget: brand-new-2')).toHaveCount(0);
  await dialog.getByLabel(/^Name/).fill('brand-new-2');
  await dialog.getByLabel(/^Folder/).fill(again);
  await dialog.getByRole('checkbox', { name: /Make this folder a new vault/ }).check();
  await dialog.getByLabel(/^First area/).fill('retry.nvim');
  await dialog.getByRole('button', { name: 'Make and add' }).click();
  await expect(dialog.getByRole('button', { name: 'Forget: brand-new-2' })).toBeVisible();
  expect(existsSync(join(again, 'retry.nvim', 'ROADMAP', 'tasks'))).toBe(true);
  await dialog.getByRole('button', { name: 'Forget: brand-new-2' }).click();
  await expect(dialog.getByRole('button', { name: 'Forget: brand-new-2' })).toHaveCount(0);
  removeFile(again);

  await dialog.getByRole('button', { name: 'Forget: brand-new' }).click();
  await expect(dialog.getByText('brand-new')).toHaveCount(0);
  await dialog.locator('.actions').getByRole('button', { name: 'Close' }).click();
  removeFile(fresh);
  expect(await violations(page)).toEqual([]);
  expect((consoleProblems.get(page) ?? []).filter((m) => !m.includes('status of 400'))).toEqual([]);
});

test('all vaults are checked as one job in the dialog, and the vault that is read stays', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const second = join(state().vault, '..', `check-all-${Date.now().toString(36)}`);
  const tasks = join(second, 'solo.nvim', 'ROADMAP', 'tasks');
  mkdirSync(tasks, { recursive: true });
  writeFileSync(join(tasks, 'broken.md'), '---\nstatus: nonsense\n---\n\nbody\n');
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Manage vaults ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vaults' });
  await dialog.getByLabel(/^Name/).fill('checkme');
  await dialog.getByLabel(/^Folder/).fill(second);
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog.getByText('checkme')).toBeVisible();

  await dialog.getByRole('button', { name: 'Check all vaults' }).click();
  const line = dialog.locator('li[data-vault="checkme"]');
  await expect(line).toContainText(/[1-9]\d* errors/, { timeout: 30_000 });
  await expect(dialog.locator('li[data-vault="main"]')).toContainText(/errors, \d+ warnings in \d+ tasks/, { timeout: 30_000 });
  await expectAccessible(page, 'the check over all vaults');
  await expect(dialog.locator('.tag', { hasText: 'read now' }).or(dialog.locator('.tag').first())).toBeVisible();
  // The list behind it is still that of the vault that is read.
  await dialog.getByRole('button', { name: 'Forget: checkme' }).click();
  await expect(dialog.getByText('checkme')).toHaveCount(0);
  await dialog.locator('.actions').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('button.row').first()).toBeVisible();
  await expect(page.locator('button.row', { hasText: 'solo.nvim' })).toHaveCount(0);
  removeFile(second);
  expect(await violations(page)).toEqual([]);
});

test('another vault is chosen: the page loads again and shows its tasks, and the first one can be chosen back', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const second = join(state().vault, '..', 'second-vault');
  removeFile(second);
  const tasks = join(second, 'solo.nvim', 'ROADMAP', 'tasks');
  mkdirSync(tasks, { recursive: true });
  writeFileSync(
    join(tasks, 'solo-task.md'),
    ['---', 'title: Solo task of the second vault', 'status: open', 'kind: task', 'prio: 2', 'created: 2026-01-01', 'updated: 2026-01-01', '---', '', 'Solo.', ''].join('\n'),
  );

  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Manage vaults ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vaults' });
  await dialog.getByLabel(/^Name/).fill('second');
  await dialog.getByLabel(/^Folder/).fill(second);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('status').getByText('Vault added.')).toBeVisible();

  // Chosen: the page loads again; only the tasks of the second vault are there.
  await dialog.getByRole('button', { name: 'Read this one' }).click();
  await expect(page.getByRole('menubar')).toBeVisible();
  await showList(page);
  await expect(page.locator('button.row', { hasText: 'solo.nvim/solo-task' })).toBeVisible();
  await expect(page.locator('button.row', { hasText: 'lib.nvim/alpha' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: /^second/ })).toHaveAttribute('aria-checked', 'true');

  // And back: the first vault is the one that is read again, with its tasks.
  await page.getByRole('menuitemradio').first().click();
  await expect(page.getByRole('menubar')).toBeVisible();
  await showList(page);
  await expect(page.locator('button.row', { hasText: /lib\.nvim\/alpha(?![-\w])/ })).toBeVisible();
  await expect(page.locator('button.row', { hasText: 'solo.nvim/solo-task' })).toHaveCount(0);

  // A vault that was chosen is not forgotten while it is read; the other goes.
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Manage vaults ...' }).click();
  await dialog.getByRole('button', { name: 'Forget: second' }).click();
  await expect(page.getByRole('status').getByText(/Vault forgotten/)).toBeVisible();
  await dialog.locator('.actions').getByRole('button', { name: 'Close' }).click();
  expect(await violations(page)).toEqual([]);
});

test('a number of the overview opens its tasks, in views that can be switched, with the key v and the mouse', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Today');
  const tile = page.locator('button.tile[data-count="blocked"]');
  await expect(tile).toBeVisible();
  const number = Number(await tile.locator('.num').innerText());
  expect(number).toBeGreaterThan(0);

  // A click opens the tasks; the count in the heading is the number on the tile.
  await tile.click();
  await expect(tile).toHaveAttribute('aria-expanded', 'true');
  const panel = page.getByRole('region', { name: 'blocked' });
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText(`blocked · ${number}`);
  await expect(panel.locator('li')).toHaveCount(number);
  await expectAccessible(page, 'the tasks behind a number');

  // The views are switched with the mouse ...
  await panel.getByRole('radio', { name: 'By area' }).check();
  const counts = await panel.locator('summary .muted').allInnerTexts();
  expect(counts.length).toBeGreaterThan(0);
  expect(counts.map((c) => Number(c.slice(1, -1))).reduce((a, b) => a + b, 0)).toBe(number);

  // ... and with the key v on the number itself (blocked can also be cut up by its blocker).
  await panel.getByRole('radio', { name: 'List' }).check();
  await tile.focus();
  await page.keyboard.press('v');
  await expect(panel.getByRole('radio', { name: 'By blocker' })).toBeChecked();
  await page.keyboard.press('v');
  await expect(panel.getByRole('radio', { name: 'By priority' })).toBeChecked();

  // The choice is kept for this number only.
  await expect(page.locator('button.tile[data-count="doing"]')).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await page.locator('button.tile[data-count="blocked"]').click();
  await expect(page.getByRole('region', { name: 'blocked' }).getByRole('radio', { name: 'By priority' })).toBeChecked();

  // Escape closes the tasks and gives the focus back to the number.
  await page.getByRole('region', { name: 'blocked' }).getByRole('radio', { name: 'By priority' }).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'blocked' })).toHaveCount(0);
  await expect(page.locator('button.tile[data-count="blocked"]')).toBeFocused();

  // The key on a number that is closed opens it in the view it has; it does not skip one.
  await page.locator('button.tile[data-count="doing"]').focus();
  await page.keyboard.press('v');
  const doing = page.getByRole('region', { name: 'doing' });
  await expect(doing.getByRole('radio', { name: 'List' })).toBeChecked();

  // A task of the list opens in a popup over the overview, selected: the overview stays where it is.
  const first = doing.locator('li').first();
  const id = (await first.locator('code').innerText()).trim();
  await first.locator('button.link').click();
  const popup = page.getByRole('dialog', { name: 'Task' });
  await expect(popup.locator('aside.detail .id')).toHaveText(id);
  await expectAccessible(page, 'the overview with a task in a popup');
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(doing).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a task is made with its sections: the file holds them as written, and the detail shows them', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Task from a note');
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByLabel(/^Context/).fill('The first line of the note.\n\n- one\n- two');
  await capture.getByLabel(/^Acceptance/).fill('it works');
  await expectAccessible(page, 'the capture dialog with its sections');
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  const id = (await page.locator('aside.detail .id').innerText()).trim();
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${id.split('/')[1]}.md`);
  const text = readFileSync(file, 'utf8');
  // The three sections as `:Tasks new` writes them: the typed ones as typed (an acceptance line gets its checkbox),
  // beside text the empty one is its bare heading, no template comment (`check` would warn `empty-template-body`).
  expect(text).toContain('\n## Context\n\nThe first line of the note.\n\n- one\n- two\n');
  expect(text).toContain('\n## Acceptance\n\n- [ ] it works\n');
  expect(text).toMatch(/\n## Notes\n\s*$/);
  expect(text).not.toContain('<!--');
  expect(text).not.toContain('## Kontext');
  await expect(page.locator('aside.detail .prose, aside.detail pre.body')).toContainText('The first line of the note.');
  await expect(page.locator('aside.detail').getByText('Task from a note').first()).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the text of a task is edited in the detail: written whole, taken back by undo, and a change in between is a conflict that keeps the draft', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Task whose text is edited');
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByLabel(/^Context/).fill('The old text.');
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  const id = (await page.locator('aside.detail .id').innerText()).trim();
  const detail = page.locator('aside.detail');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${id.split('/')[1]}.md`);

  await detail.getByRole('button', { name: 'Edit text' }).click();
  const box = detail.getByRole('textbox', { name: /Text of the task/ });
  // The editor holds the whole body: the sections the dialog wrote, the typed one in them.
  await expect(box).toHaveValue(/^## Context\n\nThe old text\.\n/);
  await expectAccessible(page, 'the detail with the text editor');
  await box.fill('The new text.\n\n- with a list');
  await detail.getByRole('button', { name: 'Save text' }).click();
  await expect(page.getByRole('status').getByText('Saved.').last()).toBeVisible();
  await expect(box).toHaveCount(0);
  await expect(detail.locator('.prose, pre.body')).toContainText('The new text.');
  expect(readFileSync(file, 'utf8')).toContain('\nThe new text.\n\n- with a list\n');
  expect(readFileSync(file, 'utf8')).not.toContain('The old text.');

  // The undo brings the old text back.
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(detail.locator('.prose, pre.body')).toContainText('The old text.');
  expect(readFileSync(file, 'utf8')).toContain('\nThe old text.\n');

  // The file changes while the draft is open: the save is a conflict, the file keeps the other change, the draft stays.
  await detail.getByRole('button', { name: 'Edit text' }).click();
  await detail.getByRole('textbox', { name: /Text of the task/ }).fill('My draft.');
  // Escape does not throw a draft away that holds typing; the button does.
  await detail.getByRole('textbox', { name: /Text of the task/ }).press('Escape');
  await expect(detail.getByRole('textbox', { name: /Text of the task/ })).toHaveValue('My draft.');
  writeFileSync(file, readFileSync(file, 'utf8').replace('The old text.', 'Changed elsewhere.'));
  // Saved with the keys, twice in a row: the editor keeps the focus while the text is written, so the second press is
  // the page's too (not the browser's dialog to save the page), and after the refusal the typing goes on in the editor.
  await detail.getByRole('textbox', { name: /Text of the task/ }).press('Control+s');
  await page.keyboard.press('Control+s');
  await expect(page.getByRole('alert').getByText(/Not accepted|changed/i).last()).toBeVisible();
  expect(readFileSync(file, 'utf8')).toContain('Changed elsewhere.');
  await expect(detail.getByRole('textbox', { name: /Text of the task/ })).toHaveValue('My draft.');
  await expect(detail.getByRole('textbox', { name: /Text of the task/ })).toBeFocused();
  await detail.getByRole('button', { name: 'Cancel' }).click();
  await expect(detail.getByRole('textbox', { name: /Text of the task/ })).toHaveCount(0);

  // Ctrl+S in the editor writes the text, as the button does (also with the fields written at once).
  await detail.getByRole('button', { name: 'Edit text' }).click();
  await detail.getByRole('textbox', { name: /Text of the task/ }).fill('Saved with the keys.');
  await page.keyboard.press('Control+s');
  await expect(detail.getByRole('textbox', { name: /Text of the task/ })).toHaveCount(0);
  expect(readFileSync(file, 'utf8')).toContain('\nSaved with the keys.\n');
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a finished task is brought back by the undo of the finish and from the reminder, and the backlog loses its row', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  await capture(page, 'Finished and back again', { keep: true });
  const id = (await page.locator('aside.detail .id').innerText()).trim();
  const slug = id.split('/')[1] ?? '';
  const open = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  const readme = join(state().vault, 'lib.nvim', 'Backlog', 'README.md');
  expect(existsSync(open)).toBe(true);

  // Finish: the file leaves ROADMAP, the README gets a row.
  await page.locator('aside.detail').getByRole('button', { name: 'Done', exact: true }).click();
  const done = page.getByRole('dialog', { name: 'Finish this task?' });
  await done.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(done).toHaveCount(0);
  await expect(page.locator('button.row', { hasText: id })).toHaveCount(0);
  expect(existsSync(open)).toBe(false);
  expect(readFileSync(readme, 'utf8')).toContain('Finished and back again');

  // The undo of the finish brings it back: open again, the row gone.
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').getByText('Undone.')).toBeVisible();
  await expect(page.locator('button.row', { hasText: id })).toBeVisible();
  expect(existsSync(open)).toBe(true);
  expect(readFileSync(open, 'utf8')).toContain('status: open');
  expect(readFileSync(readme, 'utf8')).not.toContain('Finished and back again');

  // Finish again with a reminder: the reminder of a finished task has a button to bring it back.
  await page.locator('button.row', { hasText: id }).click();
  await page.locator('aside.detail').getByRole('button', { name: 'Done', exact: true }).click();
  await done.getByLabel('Remind me about the result').selectOption('+0d');
  await done.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(done).toHaveCount(0);
  await chooseView(page, 'View', 'Today');
  const card = page.getByRole('region', { name: 'To look at again' });
  await card.getByRole('button', { name: `Reopen: ${id}` }).click();
  await expect(page.getByRole('region', { name: 'To look at again' })).toHaveCount(0);
  expect(existsSync(open)).toBe(true);
  expect(readFileSync(open, 'utf8')).not.toContain('remind:');
  await showList(page);
  await expect(page.locator('button.row', { hasText: id })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a task is opened in Neovim by the hub: the page names the task, the hub the file', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await open(page, 'lib.nvim/alpha');
  const log = join(state().config, '..', 'editor.log');
  removeFile(log);

  await page.locator('aside.detail').getByRole('button', { name: 'Open in Neovim' }).click();
  await expect(page.getByRole('status').getByText('Opened in Neovim.')).toBeVisible();
  await expect.poll(() => logLines(log).join('\n')).toContain('alpha.md');
  const opened = logLines(log);
  expect(opened).toHaveLength(1);
  // The file is the one inside the vault (links resolved), and the page never saw its path.
  expect(opened[0]?.replace(/\\/g, '/')).toMatch(/lib\.nvim\/ROADMAP\/tasks\/alpha\.md$/);
  expect(await page.locator('body').innerText()).not.toContain(opened[0] ?? 'x');
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('"Open in DocMap" at a task starts docmap-desktop with the repo and the lines, and the page sees no path', async ({ page }) => {
  await watchViolations(page);
  const id = 'lib.nvim/docmap-place-e2e';
  writeFileSync(
    join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'docmap-place-e2e.md'),
    [
      '---',
      'title: A place in code',
      'status: open',
      'kind: task',
      'created: 2026-01-01',
      'updated: 2026-01-01',
      '---',
      '',
      '## Kontext',
      '',
      '```code-ref',
      '{ "schema": "code-ref/1", "repo": "docmap-e2e", "file": "lua/a.lua", "lines": [3, 9] }',
      '```',
      '',
      'A block of a repo that is not a tile of this device, and one that leaves its repo:',
      '',
      '```code-ref',
      '{ "schema": "code-ref/1", "repo": "unknown-repo", "file": "lua/a.lua", "lines": [1, 1] }',
      '```',
      '',
      '```code-ref',
      '{ "schema": "code-ref/1", "repo": "docmap-e2e", "file": "../x.lua", "lines": [1, 1] }',
      '```',
      '',
    ].join('\n'),
  );
  await pair(page);
  await showList(page);
  await open(page, id);
  const log = join(state().config, '..', 'docmap.log');
  removeFile(log);

  // One button: the unknown repo and the path that leaves the repo are no places the hub can open.
  const button = page.locator('aside.detail').getByRole('button', { name: 'Open in DocMap' });
  await expect(button).toHaveCount(1);
  await button.click();
  await expect.poll(() => logLines(log).join('\n')).toContain('lua/a.lua:3-9');
  const lines = logLines(log);
  expect(lines).toHaveLength(1);
  const [flag, folder, at] = (lines[0] ?? '').split('\t');
  expect([flag, at]).toEqual(['--open-at', 'lua/a.lua:3-9']);
  expect((folder ?? '').replaceAll('\\', '/')).toMatch(/\/repos\/docmap-e2e$/);
  // The page never saw the folder of the repo.
  expect(await page.locator('body').innerText()).not.toContain('repos/docmap-e2e');
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the commits of a task are shown with their CI state in testing-desktop, on a click and only in their form', async ({ page }) => {
  await watchViolations(page);
  const id = 'lib.nvim/commits-ci-e2e';
  writeFileSync(
    join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'commits-ci-e2e.md'),
    [
      '---',
      'title: Commits with a CI state',
      'status: open',
      'kind: task',
      'created: 2026-01-01',
      'updated: 2026-01-01',
      'commits: [lib.nvim@abc1234, my.nvim@0123456789]',
      '---',
      '',
    ].join('\n'),
  );
  await pair(page);
  await showList(page);
  await open(page, id);
  const log = join(state().config, '..', 'testing.log');
  removeFile(log);

  const detail = page.locator('aside.detail');
  const button = detail.getByRole('button', { name: 'Show CI state in testing-desktop' });
  await button.click();
  await expect(detail.getByText('testing-desktop opens.', { exact: true })).toBeVisible();
  await expect.poll(() => logLines(log)).toEqual(['--commits lib.nvim@abc1234,my.nvim@0123456789']);
  await expect(button).toBeFocused();
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a note that is being typed survives a change of the vault that arrives meanwhile', async ({ page }) => {
  await pair(page);
  await showList(page);
  await open(page, 'lib.nvim/beta');
  const detail = page.locator('aside.detail');
  const box = detail.getByRole('textbox', { name: /Add a note/ });
  await box.fill('half a thought');

  // Somebody else changes the file: the list is read again and the detail with it.
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'beta.md');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace(/^title: (.*)$/m, 'title: $1 TOUCHED'));
  await expect(detail.locator('.task-title')).toContainText('TOUCHED', { timeout: 8000 });
  await expect(box).toHaveValue('half a thought');

  // Another task in the same float (the one beta waits on): the draft belongs to the one it was typed for, so it goes.
  await detail.getByRole('button', { name: 'lib.nvim/alpha', exact: true }).click();
  await expect(detail.locator('.id')).toHaveText('lib.nvim/alpha');
  await expect(detail.getByRole('textbox', { name: /Add a note/ })).toHaveValue('');
  writeFileSync(file, text);
});

/** How far the page is scrolled: the window and every box in it that scrolls (the main area, the rows of the list). */
const scrolled = (page: Page): Promise<number> =>
  page.evaluate(() => [document.scrollingElement!, ...document.querySelectorAll('*')].reduce((sum, el) => sum + el.scrollTop, 0));

/** The window and every box in it back at the top. */
const toTop = (page: Page): Promise<void> =>
  page.evaluate(() => [document.scrollingElement!, ...document.querySelectorAll('*')].forEach((el) => el.scrollTo(0, 0)));

test('a filter that is emptied leaves the page where it was: the selected row far down does not pull it away', async ({ page }) => {
  // 320 files, the engine's scan of them and axe over the whole list: more than the 30 s of a test on a busy runner.
  test.slow();
  // More than three hundred tasks, of a name of its own for each repeat and retry; they go again at the end (other
  // tests count). One of them has a word in its text only, for the hits of the text search.
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const word = `zebrajump${tag}`;
  const files = Array.from({ length: 320 }, (_, i) => {
    const n = String(i).padStart(3, '0');
    const path = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `jump-e2e-${tag}-${n}.md`);
    const text = n === '250' ? `Text with ${word}.` : 'Text.';
    writeFileSync(path, `---\ntitle: Jump e2e ${tag} ${n}\nstatus: open\nkind: task\n---\n\n${text}\n`);
    return path;
  });
  try {
    await watchViolations(page);
    await pair(page);
    await showList(page);
    const box = page.getByRole('searchbox', { name: /search/i }).first();
    await expect(async () => {
      await box.fill(`Jump e2e ${tag}`);
      await expect(page.locator('.rows .line')).toHaveCount(320, { timeout: 2000 });
    }).toPass({ timeout: WRITE_BUDGET });
    // One task far down the list, chosen in the narrowed list; then the search is emptied by the keyboard.
    await box.fill(`Jump e2e ${tag} 300`);
    await expect(page.locator('.rows .line')).toHaveCount(1);
    await page.locator('button.row', { hasText: `jump-e2e-${tag}-300` }).click();
    await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/jump-e2e-${tag}-300`);
    await closeFloat(page);
    await toTop(page);
    await box.focus();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await expect(page.locator('.rows .line').nth(320)).toBeAttached();
    // Frames in which the rows are drawn: the page did not move, the field keeps the focus and is in view.
    await page.waitForTimeout(500);
    expect(await scrolled(page)).toBe(0);
    await expect(box).toBeFocused();
    await expect(box).toBeInViewport();
    // The selection is kept, and j still brings its row into view.
    await expect(page.locator('button.row[aria-current="true"] .id')).toHaveText(`lib.nvim/jump-e2e-${tag}-300`);
    await page.locator('button.row[aria-current="true"]').focus();
    await toTop(page);
    await page.keyboard.press('j');
    await expect(page.locator('button.row[aria-current="true"]')).toBeInViewport();
    expect(await scrolled(page)).toBeGreaterThan(0);
    await expectAccessible(page, 'the full list after a filter was emptied');

    // A hit of the text search is no row of the list: chosen there, it must not pull the page down once the search is
    // emptied and its row is drawn far below.
    await expect(async () => {
      await box.fill(word);
      await expect(page.locator('button.hit', { hasText: `jump-e2e-${tag}-250` })).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: WRITE_BUDGET });
    await page.locator('button.hit', { hasText: `jump-e2e-${tag}-250` }).click();
    await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/jump-e2e-${tag}-250`);
    await closeFloat(page);
    await toTop(page);
    await box.focus();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await expect(page.locator('.rows .line').nth(320)).toBeAttached();
    await page.waitForTimeout(500);
    expect(await scrolled(page)).toBe(0);
    await expect(box).toBeInViewport();

    // The inbox the same way: the 320 lack everything, so emptying the search brings them all back into it.
    await box.fill(`Jump e2e ${tag} 310`);
    await page.keyboard.press('Tab');
    await page.keyboard.press('g');
    await page.keyboard.press('i');
    const inbox = page.locator('section.inbox');
    await expect(inbox.locator('.row')).toHaveCount(1);
    await inbox.locator('.row', { hasText: `jump-e2e-${tag}-310` }).click();
    await expect(page.locator('aside.detail .id')).toHaveText(`lib.nvim/jump-e2e-${tag}-310`);
    // The inbox has no search box: the search is switched off with its chip, by the keyboard, and the focus stays on
    // the chips.
    await toTop(page);
    const chip = page.getByRole('button', { name: `Switch off: Search: Jump e2e ${tag} 310` });
    await chip.focus();
    await page.keyboard.press('Enter');
    await expect(inbox.locator('.row').nth(100)).toBeAttached();
    await page.waitForTimeout(500);
    // The note goes with its last chip and the focus with it to the main region (a shift of a line or two); the row of
    // the selected task far down is not brought into view.
    expect(await scrolled(page)).toBeLessThan(200);
    await expect(inbox.locator('.row', { hasText: `jump-e2e-${tag}-310` })).not.toBeInViewport();

    // The board is drawn again for every change of the vault: a card chosen far down stays where it is when a file
    // changes elsewhere, and the page stays at the top.
    await page.keyboard.press('g');
    await page.keyboard.press('b');
    const cards = page.locator('.board [data-column="open"] .card');
    await expect(cards.nth(40)).toBeAttached();
    await selectCard(page, cards.nth(40));
    await toTop(page);
    await expect(page.locator('.board [aria-current="true"]')).not.toBeInViewport();
    const events = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/tasks/snapshot', { timeout: WRITE_BUDGET });
    writeFileSync(files[0]!, readFileSync(files[0]!, 'utf8').replace('Text.', 'Text, changed elsewhere.'));
    await events;
    await page.waitForTimeout(500);
    expect(await scrolled(page)).toBe(0);
  } finally {
    for (const file of files) removeFile(file);
    // The hub has let them go before the next test counts its rows (not asked when the test ended by its timeout:
    // the page is gone then, and the error of the test is the one to see).
    if (!page.isClosed()) await expect
      .poll(
        () =>
          page.evaluate(async (prefix) => {
            const token = sessionStorage.getItem('tasks-desktop.session');
            const r = await fetch('/api/tasks/snapshot', { headers: { authorization: `Bearer ${token}` } });
            const doc = (await r.json()) as { tasks: { id: string }[] };
            return doc.tasks.filter((t) => t.id.startsWith(prefix)).length;
          }, `lib.nvim/jump-e2e-${tag}-`),
        { timeout: WRITE_BUDGET },
      )
      .toBe(0);
  }
});

test('the inbox draws a page of rows, shows more on request and keeps the selected row drawn', async ({ page }) => {
  await watchViolations(page);
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const files: string[] = [];
  // More unsorted tasks than one page takes, made the way another tool would make them.
  for (let n = 1; n <= 130; n++) {
    const file = join(dir, `inbox-page-e2e-${String(n).padStart(3, '0')}.md`);
    writeFileSync(file, `---\ntitle: Inbox page e2e ${String(n).padStart(3, '0')}\nstatus: open\n---\n`);
    files.push(file);
  }
  try {
    await pair(page);
    await showList(page);
    await page.keyboard.press('g');
    await page.keyboard.press('i');
    const inbox = page.locator('section.inbox');
    await expect(inbox).toBeVisible();
    const more = inbox.getByRole('button', { name: /Show more/ });
    // The count says how many there are; the page draws 100 of them.
    await expect(more).toBeVisible();
    await expect(inbox.locator('.row')).toHaveCount(100);
    await expect(inbox.locator('.count')).toContainText(/need details/);
    expect(await violations(page)).toEqual([]);

    // The keys walk past the page: the selected row is drawn, and the button counts what is still left.
    for (let n = 0; n < 104; n++) await page.keyboard.press('j');
    await expect(inbox.locator('.row')).toHaveCount(105);
    await expect(inbox.locator('.row[aria-current="true"]')).toHaveCount(1);

    // "Show more" draws another page (or the rest), and the button goes when nothing is left.
    await more.click();
    expect(await inbox.locator('.row').count()).toBeGreaterThan(105);
    await expect(inbox.locator('.row[aria-current="true"]')).toHaveCount(1);
  } finally {
    for (const file of files) removeFile(file);
  }
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the findings of the check stay for the tasks that did not change and go only for the one that did', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  // The index is made stale on purpose: other tests regenerate it, and this one must not depend on what they left.
  const indexFile = join(state().vault, 'lib.nvim', 'ROADMAP', 'TASKS.md');
  const indexText = existsSync(indexFile) ? readFileSync(indexFile, 'utf8') : null;
  writeFileSync(indexFile, `${indexText ?? ''}
<!-- edited by hand -->
`);
  try {
    await checkFindingsStay(page);
  } finally {
    if (indexText === null) removeFile(indexFile);
    else writeFileSync(indexFile, indexText);
  }
});

async function checkFindingsStay(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Check ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Check the vault' });
  await dialog.getByRole('button', { name: 'Check now' }).click();
  await expect(dialog.getByRole('status')).toContainText(/Checked at [0-9]/, { timeout: 30_000 });
  // A finding about a file, not a task (the index): it has no version to go by and stands.
  await expect(dialog.locator('ul.findings li', { hasText: 'index-stale' }).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  const flag = (id: string) => page.locator('button.row', { hasText: id }).locator('.tag.bad', { hasText: '⚑' });
  await expect(flag('lib.nvim/beta')).toBeVisible();
  await expect(flag('lib.nvim/broken')).toBeVisible();
  // beta is written by someone else (Neovim, a key of the inbox): only its findings are in question.
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'beta.md');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text + '\nChanged after the check.\n');
  try {
    await expect(flag('lib.nvim/beta')).toHaveCount(0);
    await expect(flag('lib.nvim/broken')).toBeVisible();
    await page.getByRole('button', { name: 'Check ...' }).click();
    await expect(dialog.getByRole('status')).toContainText('1 task(s) changed since this check');
    // beta has more than one finding (doing-while-blocked, and doing-unclaimed of an engine with claims): all of them are stale.
    await expect(dialog.locator('ul.findings li.stale', { hasText: 'lib.nvim/beta' }).first()).toBeVisible();
    await expect(dialog.locator('ul.findings li:not(.stale)', { hasText: 'lib.nvim/beta' })).toHaveCount(0);
    await expect(dialog.locator('ul.findings li:not(.stale)', { hasText: 'lib.nvim/broken' }).first()).toBeVisible();
    await expect(dialog.locator('ul.findings li', { hasText: 'index-stale' }).first()).toBeVisible();
    await expectAccessible(page, 'check after a change');
  } finally {
    writeFileSync(file, text);
  }
  expect(consoleProblems.get(page)).toEqual([]);
}

test('help: the about dialog names the build and the engine, and the report carries no path', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);

  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'About ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'About tasks-desktop' });
  await expect(dialog).toBeVisible();
  // The version of the hub and the commit of the real engine, as the hub tells them.
  await expect(dialog.getByText(/^\d+\.\d+\.\d+$/)).toBeVisible();
  await expect(dialog.getByText('Engine (tasks.nvim)')).toBeVisible();
  // "About" is the build and the engine only: no report, no form, no link to one.
  await expect(dialog.getByLabel('Report', { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('link', { name: 'Open the form' })).toHaveCount(0);
  await expectAccessible(page, 'the about dialog');

  // Escape closes it; "Report a problem" opens it again with the keyboard on the link to the form.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Report a problem ...' }).click();
  const reportDialog = page.getByRole('dialog', { name: 'Report a problem' });
  await expect(reportDialog).toBeVisible();
  await expect(reportDialog.getByRole('link', { name: 'Open the form' })).toBeFocused();
  // "Report a problem" is the form only (no table of the build) and names the repositories a report may belong to.
  await expect(reportDialog.getByText('Engine (tasks.nvim)')).toHaveCount(0);
  for (const repo of ['tasks-desktop', 'tasks.nvim', 'appkit']) {
    const link = reportDialog.getByRole('link', { name: repo, exact: true });
    await expect(link).toHaveAttribute('href', `https://github.com/WKDSteve/${repo}/issues`);
  }
  const report = await reportDialog.getByLabel('Report', { exact: true }).inputValue();
  expect(report).toMatch(/^tasks-desktop \d+\.\d+\.\d+/);
  expect(report).toMatch(/Engine: tasks\.nvim \S+, commit [0-9a-f]{7,40}, Neovim \d/);
  expect(report).toMatch(/Tested with: tasks\.nvim [0-9a-f]{40}, lib\.nvim [0-9a-f]{40}/);
  expect(report).toContain('What happened:');
  // Nothing of this machine: not the vault, not the config folder, not the temp folder, not the user's name.
  for (const secret of [state().vault, state().config, tmpdir(), process.env['USERNAME'] ?? process.env['USER'] ?? '\u0000']) {
    expect(report).not.toContain(secret.replace(/\\/g, '/'));
    expect(report).not.toContain(secret);
  }
  // The form is a link the person follows: a new issue, the report in its body, nothing sent by the page.
  const href = await reportDialog.getByRole('link', { name: 'Open the form' }).getAttribute('href');
  expect(href).not.toBeNull();
  const url = new URL(href ?? '');
  expect(url.origin + url.pathname).toBe('https://github.com/WKDSteve/tasks-desktop/issues/new');
  expect(url.searchParams.get('body')).toBe(report);
  await expectAccessible(page, 'the report dialog');
  await reportDialog.getByRole('button', { name: 'Close' }).click();
  await expect(reportDialog).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('help: the window Versions names the pins of the build and the engine that answers, and About leads to it', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'About ...' }).click();
  const about = page.getByRole('dialog', { name: 'About tasks-desktop' });
  await about.getByRole('button', { name: 'Versions ...' }).click();
  await expect(about).toHaveCount(0);
  const dialog = page.getByRole('dialog', { name: 'Versions', exact: true });
  const lock = readFileSync(new URL('../../engine.lock', import.meta.url), 'utf8');
  const pin = (key: string): string => new RegExp(`^${key}\\s*=\\s*([0-9a-f]{40})`, 'm').exec(lock)![1]!;
  const engine = dialog.locator('[data-group="engine-0"]');
  await expect(engine.getByRole('heading')).toHaveText('tasks.nvim');
  await expect(engine.locator('[data-row="pinned"] a')).toHaveAttribute('href', `https://github.com/WKDSteve/tasks.nvim/commit/${pin('commit')}`);
  await expect(engine.locator('[data-row="running"] code')).toHaveText(/^[0-9a-f]{7}$/);
  await expect(engine.locator('[data-row="runtime"]')).toContainText(/Neovim \d/);
  const parts = dialog.locator('[data-group="parts"]');
  for (const [name, key] of [['lib.nvim', 'lib_commit'], ['testing.nvim', 'testing_commit']] as const) {
    await expect(parts.locator('.kit-versions-row').filter({ hasText: name })).toContainText(pin(key).slice(0, 7));
  }
  await expect(parts).toContainText(/appkit\s*v\d+\.\d+\.\d+/);
  await expectAccessible(page, 'the window Versions');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('dialogs: a click on the backdrop beside a dialog closes it, unless it holds a draft', async ({ page }) => {
  await pair(page);
  await showList(page);

  // The about dialog has nothing to lose: a press and a release beside it close it, as Escape does.
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'About ...' }).click();
  const about = page.getByRole('dialog', { name: 'About tasks-desktop' });
  await expect(about).toBeVisible();
  // A click inside it does not.
  await about.getByRole('heading').click();
  await expect(about).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(about).toHaveCount(0);

  // The new-task dialog with a title typed in keeps it: a click beside it is too easily a slip.
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  await page.getByRole('menuitem', { name: /New task/ }).click();
  const capture = page.getByRole('dialog', { name: 'New task' });
  await expect(capture).toBeVisible();
  await capture.getByLabel('Title').fill('A draft that stays');
  await page.mouse.click(4, 4);
  await expect(capture).toBeVisible();
  await expect(capture.getByLabel('Title')).toHaveValue('A draft that stays');
  // Emptied, it closes on the click.
  await capture.getByLabel('Title').fill('');
  await page.mouse.click(4, 4);
  await expect(capture).toHaveCount(0);
});

test('the name at the left of the bar leads back to today and says so on hover', async ({ page }) => {
  await pair(page);
  await showList(page);
  const brand = page.getByRole('button', { name: 'Tasks', exact: true });
  await brand.hover();
  await expect(page.locator('#hint-tip')).toHaveText(/Back to today/);
  await brand.click();
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Today', exact: true })).toBeChecked();
});

test('help: the repository and the license are linked, and the documentation opens and is searched', async ({ page }) => {
  await pair(page);
  await showList(page);

  // The about dialog links the repository (with its mark) and the license; both open in a new tab.
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'About ...' }).click();
  const about = page.getByRole('dialog', { name: 'About tasks-desktop' });
  const repo = about.getByRole('link', { name: 'GitHub repository' });
  await expect(repo).toHaveAttribute('href', 'https://github.com/WKDSteve/tasks-desktop');
  await expect(repo).toHaveAttribute('target', '_blank');
  await expect(repo.locator('svg')).toBeVisible();
  await expect(about.getByRole('link', { name: 'License: MIT' })).toHaveAttribute(
    'href',
    'https://github.com/WKDSteve/tasks-desktop/blob/main/LICENSE',
  );
  await expectAccessible(page, 'the about dialog with its links');
  await page.keyboard.press('Escape');

  // The Help menu has a section Documentation: one entry per document opens it in the window.
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Releasing', exact: true }).click();
  const docs = page.getByRole('dialog', { name: 'Documentation' });
  await expect(docs).toBeVisible();
  await expect(docs.locator('article.doc')).toContainText(/release/i);
  await expectAccessible(page, 'the documentation window');

  // The search narrows the list to the documents that say the word.
  const names = docs.locator('li button .name');
  const all = await names.count();
  expect(all).toBeGreaterThan(1);
  await docs.getByRole('searchbox').fill('dns');
  await expect(names).toHaveCount(1);
  await expect(names.first()).toHaveText(/Security/i);
  await docs.getByRole('searchbox').fill('zzzzzz-nothing');
  await expect(docs.getByText('Nothing found')).toBeVisible();

  // A click beside it closes it.
  await page.mouse.click(4, 4);
  await expect(docs).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('connections: the row and the column under the pointer are drawn to the number, which grows; the way is chosen and kept', async ({
  page,
}) => {
  await pair(page);
  await chooseView(page, 'View', 'Connections');
  const cell = page.getByRole('button', { name: 'cascade.nvim and lib.nvim: 2 links, open the list' });
  await expect(cell).toBeVisible();
  const table = page.locator('table.guided');
  const hotCell = table.locator('td.g-hot');
  await expect(hotCell).toHaveCount(0);

  // The pointer on the number: its cell is the meeting point, the names of its row and column stand out.
  await cell.hover();
  await expect(hotCell).toHaveCount(1);
  await expect(table.locator('th.g-near')).toHaveText(['lib.nvim', 'cascade.nvim']);
  // Lines to the number only: a cell behind it, in its row or column, has none; one before it has.
  await expect(table.locator('td.g-row')).toHaveCount(2);
  await expect(table.locator('td.g-col')).toHaveCount(1);
  // The number sits on the colour of the card, above the lines, and grows while the pointer is there.
  const chip = hotCell.locator('.chip');
  await expect.poll(() => chip.evaluate((el) => getComputedStyle(el).transform)).not.toBe('none');
  expect(await chip.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await page.mouse.move(2, 2);
  await expect(hotCell).toHaveCount(0);

  // A header names only its column: the line runs along all of it, and no cell is the meeting point.
  await table.locator('thead th[data-c="1"]').hover();
  await expect(table.locator('td.g-col')).toHaveCount(2);
  await expect(table.locator('td.g-row')).toHaveCount(0);
  await expect(hotCell).toHaveCount(0);
  await page.mouse.move(2, 2);

  // The crosshair runs through the whole row and column; the choice stays after a reload.
  await page.getByLabel('Guide lines').selectOption({ label: 'Crosshair' });
  await cell.hover();
  await expect(table.locator('td.g-col')).toHaveCount(2);
  await expect(table.locator('td.g-row')).toHaveCount(2);
  await page.reload();
  await chooseView(page, 'View', 'Connections');
  await expect(page.getByLabel('Guide lines')).toHaveValue('cross');

  // None: nothing is drawn; the numbers are as they were.
  await page.getByLabel('Guide lines').selectOption({ label: 'No guide lines' });
  await cell.hover();
  await expect(page.locator('table.guided td.g-row')).toHaveCount(0);
  await page.getByLabel('Guide lines').selectOption({ label: 'Lines to the number' });
});

test('the inbox says what it is, shows its keys as keys and lists the tasks area by area', async ({ page }) => {
  await pair(page);
  await chooseView(page, 'View', 'Inbox');
  const inbox = page.getByRole('region', { name: 'Inbox' });
  await expect(inbox.getByRole('heading', { name: 'Inbox', level: 2 })).toBeVisible();
  // One sentence says what the view is for; the count says what is to be done, in the same words as the task.
  await expect(inbox.locator('.about')).toContainText('lack a priority, an effort or a who');
  await expect(inbox.locator('.count')).toContainText(/tasks? needs? details|tasks need details/);
  // The keys are keys, in groups, not a line of text.
  const keys = inbox.getByRole('list', { name: 'Keys of the inbox' });
  await expect(keys.locator('kbd')).toHaveText(['j', 'k', '1', '2', '3', 'a', 's', 'd', 'f', '⇧F', 'm', 'p', 'i', 'u']);
  await expect(keys.getByText('together')).toBeVisible();
  // The tasks stand under the heading of their area, the areas in the order of their names.
  const areas = await inbox.locator('h3.area').evaluateAll((els) => els.map((el) => el.childNodes[0]?.textContent ?? ''));
  expect(areas.length).toBeGreaterThan(0);
  expect(areas).toEqual([...areas].sort());
  expect(new Set(areas).size).toBe(areas.length);
  await expectAccessible(page, 'the inbox');
});

test('a new task can be made with the fields the engine takes, and the file has them', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  await page.getByRole('menuitem', { name: /New task/ }).click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Title').fill('Capture fields r001');
  await dialog.locator('select').first().selectOption('lib.nvim');
  await dialog.getByLabel('Kind').selectOption('bug');
  await dialog.getByLabel('Priority').selectOption('2');
  await dialog.getByLabel('Effort').selectOption('M');
  await dialog.getByLabel('Value').selectOption('4');
  await dialog.getByLabel('Who').selectOption('me');
  // The rarer fields are behind one line, closed until it is opened.
  const summary = dialog.getByLabel('Summary');
  await expect(summary).toBeHidden();
  await dialog.getByText('More fields').click();
  await summary.fill('One line from the dialog');
  await dialog.getByLabel(/^Tags/).fill('ui, e2e');
  // Several categories can be taken: a group of checkboxes, not one select.
  await dialog.getByRole('group', { name: 'Category' }).getByRole('checkbox', { name: /docs/i }).check();
  await dialog.getByLabel('Severity').selectOption('low');
  await dialog.getByLabel(/^References/).fill('lib.nvim@abc1234');
  await expectAccessible(page, 'the new task dialog with its fields');
  // A tag the file could not hold is told, and nothing is written.
  await dialog.getByLabel(/^Tags/).fill('bad#tag');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('bad#tag');
  await dialog.getByLabel(/^Tags/).fill('ui, e2e');
  await write(page, () => dialog.getByRole('button', { name: 'Create', exact: true }).click());
  await expect(dialog).toHaveCount(0);
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'capture-fields-r001.md');
  await expect.poll(() => existsSync(file), { timeout: WRITE_BUDGET }).toBe(true);
  const text = readFileSync(file, 'utf8');
  expect(text).toMatch(/^kind: bug$/m);
  expect(text).toMatch(/^prio: 2$/m);
  expect(text).toMatch(/^effort: M$/m);
  expect(text).toMatch(/^value: 4$/m);
  expect(text).toMatch(/^actor: me$/m);
  expect(text).toMatch(/^tags: \[ui, e2e\]$/m);
  expect(text).toMatch(/^category: \[?docs\]?$/m);
  expect(text).toMatch(/^severity: low$/m);
  expect(text).toContain('One line from the dialog');
  expect(text).toContain('lib.nvim@abc1234');
});

test('the open questions of a task are shown with their options and answered with a click, and taken back', async ({
  page,
}) => {
  // A task that waits for two decisions, written the way a person writes it in Neovim.
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'questions-r001.md');
  writeFileSync(
    file,
    [
      '---',
      'title: Questions r001',
      'status: decision',
      'kind: task',
      'created: 2026-10-01',
      '---',
      '',
      'A task with questions.',
      '',
      '## Offene Fragen',
      '',
      '### Which format? [q1]',
      'Some words of explanation.',
      '- [ ] Section in the body (empfohlen)',
      '- [ ] List in the frontmatter',
      '',
      '### Written without a key',
      '- [ ] Yes',
      '- [ ] No',
      '',
    ].join('\n'),
  );
  await pair(page);
  await showList(page);
  // The row says that two questions wait.
  await expect(page.locator('button.row', { hasText: 'Questions r001' })).toContainText('?2');
  await page.locator('button.row', { hasText: 'Questions r001' }).click();
  const detail = page.locator('aside.detail');
  const first = detail.getByRole('region', { name: 'Which format?' });
  await expect(first).toBeVisible();
  await expect(first.getByText('Some words of explanation.')).toBeVisible();
  // The recommendation is marked; nothing is chosen yet.
  const section = first.getByRole('button', { name: /Section in the body/ });
  await expect(section).toContainText('recommended');
  await expect(section).toHaveAttribute('aria-pressed', 'false');
  await expectAccessible(page, 'the questions of a task');

  // The task is read again after every answer; a slow read (a busy runner) must not let the next click act on the state
  // before it. A click decides by what the page shows (choose, or take back) and sends the version it shows: each step
  // waits until the page shows what the file says. Without that wait this test went red on the runner (run
  // 45068729036): the read of the task took 252 ms, the click that should take the answer back came before it was there
  // and chose the option again, with the version from before.
  await page.route((url) => url.pathname === '/api/tasks/task', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue().catch(() => undefined);
  });

  // A click answers: the file says so, and the page shows what the file says.
  await write(page, () => section.click());
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [x] Section in the body (empfohlen)');
  await expect(section).toHaveAttribute('aria-pressed', 'true', { timeout: WRITE_BUDGET });
  expect(readFileSync(file, 'utf8')).toContain('- [ ] List in the frontmatter');

  // Another option replaces the answer; the same one again takes it back.
  const list = first.getByRole('button', { name: /List in the frontmatter/ });
  await write(page, () => list.click());
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [x] List in the frontmatter');
  await expect(list).toHaveAttribute('aria-pressed', 'true', { timeout: WRITE_BUDGET });
  await write(page, () => list.click());
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [ ] List in the frontmatter');
  await expect(list).toHaveAttribute('aria-pressed', 'false', { timeout: WRITE_BUDGET });

  // A question written without a key is answered too, and gets its key.
  const second = detail.getByRole('region', { name: 'Written without a key' });
  await write(page, () => second.getByRole('button', { name: /Yes/ }).click());
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('### Written without a key [q2]');
  expect(readFileSync(file, 'utf8')).toContain('- [x] Yes');
  removeFile(file);
});

test('the context menu of a task changes its status and priority and shows it in the list; a view has its own entries', async ({ page }) => {
  await pair(page);
  await showList(page);
  await capture(page, 'Ctxmenu r001 task');
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Ctxmenu r001');
  const row = page.locator('button.row', { hasText: 'Ctxmenu r001 task' });
  await expect(row).toHaveCount(1);
  const menu = page.getByRole('menu', { name: 'Context menu' });

  // A right click on the row: the entries of the task, then the ones of the view around it.
  await row.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Show in the list' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Copy the id' })).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { name: 'P1' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'New task ...' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Columns' })).toBeVisible();
  // The priority is written by the engine; the radio shows what the file says. (The list has no detail open whose
  // fields would say when the write is over: the answer and the file are waited for.)
  // The page reads the list again after the answer; that read comes late here, so the next right click falls into the
  // write that is still on its way (on a busy runner it does by itself).
  await slow(page, '/api/tasks/snapshot', 1_500, 1);
  const prio = nextAnswer(page);
  await menu.getByRole('menuitemradio', { name: 'P1' }).click();
  await prio;
  await expect(menu).toHaveCount(0);
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'ctxmenu-r001-task.md');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^prio: 1$/m);
  // The menu is built when it opens: one opened while the write is on its way has its radios locked for good. Nothing
  // on a list says that the write is over, so a menu with locked entries is closed and opened again.
  await expect(async () => {
    if (await menu.isVisible()) await page.keyboard.press('Escape');
    await row.click({ button: 'right' });
    await expect(menu).toBeVisible({ timeout: 1000 });
    await expect(menu.getByRole('menuitemradio', { name: 'P1' })).toBeEnabled({ timeout: 1000 });
  }).toPass({ timeout: WRITE_BUDGET });
  await expect(menu.getByRole('menuitemradio', { name: 'P1' })).toHaveAttribute('aria-checked', 'true');
  const status = nextAnswer(page);
  await menu.getByRole('menuitemradio', { name: 'doing' }).click();
  await status;
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^status: doing$/m);

  // A view has entries of its own: the board offers the task menu on a card too, and the plan has no "new task".
  await chooseView(page, 'View', 'Board');
  const card = page.locator('[data-card="lib.nvim/ctxmenu-r001-task"]');
  await card.click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Copy the id' })).toBeVisible();
  // The hint of the first entry is closed by its own Escape (the hint popup), then the menu by the next.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // Where nobody offers anything the browser's menu stays: nothing opens on the bar.
  await page.getByRole('menubar').click({ button: 'right', position: { x: 2, y: 2 } });
  await expect(menu).toHaveCount(0);
  removeFile(file);
});

test('menus: every entry of every menu of the bar explains itself with a hint', async ({ page }) => {
  await pair(page);
  await showList(page);
  const bar = page.getByRole('menubar');
  const names = await bar.locator('button.mb-trigger').allInnerTexts();
  expect(names.length).toBeGreaterThanOrEqual(5);
  for (const trigger of await bar.locator('button.mb-trigger').all()) {
    await trigger.click();
    const popup = page.locator('.mb-popup');
    await expect(popup).toBeVisible();
    // Buttons and links (a view of the menu is a link to its place): every entry that can be chosen.
    const items = await popup.locator('.mb-item').all();
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      const label = (await item.innerText()).trim();
      expect((await item.getAttribute('data-hint')) ?? '', `the hint of "${label}"`).not.toBe('');
    }
    // The hint shows on hover of an entry that can be reached: the popup of the hint, not only the attribute.
    await items[0]!.hover();
    await expect(page.locator('#hint-tip')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
  }
});

test('connections: the net of the areas is a tile that takes the size its grip is dragged to and keeps it', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Connections');
  const tile = page.getByRole('region', { name: 'Net of the areas' });
  await expect(tile).toBeVisible();
  const toggle = tile.getByRole('button', { name: 'Change the size of the net of the areas' });
  await toggle.click();
  const before = (await tile.boundingBox())!;
  await page.mouse.move(before.x + before.width - 3, before.y + before.height - 3);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width - 3, before.y + before.height + 120, { steps: 6 });
  await page.mouse.up();
  const after = (await tile.boundingBox())!;
  expect(after.height).toBeGreaterThan(before.height + 60);
  // The drawing grows with the tile.
  const net = tile.getByRole('group', { name: /^The net of the areas/ });
  expect((await net.boundingBox())!.height).toBeGreaterThan(before.height - 60);
  await page.reload();
  const again = page.getByRole('region', { name: 'Net of the areas' });
  await expect(again).toBeVisible();
  expect(Math.abs((await again.boundingBox())!.height - after.height)).toBeLessThan(2);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('tasks-desktop.sizes') ?? '{}') as object);
  expect(Object.keys(kept)).toContain('cross-net');
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the strip of the filter: switching off a chip puts the focus on the next chip, also behind the search chip, and "Change it in the list" keeps it on the page', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await page.getByRole('searchbox').fill('zzqq-no-task-has-this');
  await page.getByText('More filters', { exact: false }).first().click();
  const prioMin = page.locator('select[data-range="prio-min"]');
  const options = await prioMin.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter((v) => v !== ''));
  expect(options.length).toBeGreaterThan(0);
  await prioMin.selectOption(options[options.length - 1]!);
  await page.locator('input[data-date="updated-from"]').fill('2999-01-01');

  await chooseView(page, 'View', 'Inbox');
  const note = page.getByTestId('filter-note');
  // The chip of the search comes first; the buttons of the other two are the ones counted here.
  const chips = note.getByRole('button', { name: /^Switch off: (?!Search)/ });
  await expect(chips).toHaveCount(2);
  await chips.first().click();
  await expect(chips).toHaveCount(1);
  // The focus is on the chip that took the place, not on the search chip in front of it and not on the page.
  await expect(chips.first()).toBeFocused();

  await note.getByRole('button', { name: 'Change it in the list' }).click();
  await expect(page.locator('main')).toBeFocused();
  expect(await violations(page)).toEqual([]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the filter has at least / at most and spans of days, outlives a reload, and narrows every view', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const count = page.locator('p.count').first();
  const shown = async (): Promise<number> => {
    const m = /(\d+) of (\d+)/.exec((await count.textContent()) ?? '');
    if (!m) throw new Error('no count');
    return Number(m[1]);
  };
  const all = await shown();
  expect(all).toBeGreaterThan(0);

  // Words in the search box narrow the other views too, so those say so (the words are no chip of the list).
  await page.getByRole('searchbox').fill('zzqq-no-task-has-this');
  await expect.poll(shown).toBe(0);
  await chooseView(page, 'View', 'Inbox');
  await expect(page.getByTestId('filter-note')).toContainText('Search: zzqq-no-task-has-this');
  await expect(page.locator('.inbox button.row')).toHaveCount(0);
  await page.getByTestId('filter-note').getByRole('button', { name: /^Switch off: Search/ }).click();
  await expect(page.getByTestId('filter-note')).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
  await showList(page);
  expect(await shown()).toBe(all);

  // The phase counts of a chosen plan are those of the whole plan: read now, compared once the filter is on.
  await chooseView(page, 'View', 'Plan');
  const planSelect = page.locator('label.plan-select select');
  const planIds = await planSelect.locator('option').evaluateAll((os) =>
    os.map((o) => (o as HTMLOptionElement).value).filter((v) => v !== ''),
  );
  let phasesBefore: string | null = null;
  for (const id of planIds) {
    await planSelect.selectOption(id);
    if ((await page.locator('p.phases').count()) > 0) {
      phasesBefore = await page.locator('p.phases').innerText();
      break;
    }
  }
  expect(phasesBefore, 'the fixture vault has a plan with phases').not.toBeNull();
  await planSelect.selectOption('');
  await showList(page);
  await page.getByText('More filters', { exact: false }).first().click();

  // At least: the values the tasks have, in their order; the chip names the end.
  const prioMin = page.locator('select[data-range="prio-min"]');
  const options = await prioMin.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter((v) => v !== ''));
  expect(options.length).toBeGreaterThan(0);
  await prioMin.selectOption(options[options.length - 1]!);
  const chips = page.getByRole('list', { name: 'Filters that are on' });
  await expect(chips).toContainText(`Priority: at least P${options[options.length - 1]}`);
  await prioMin.selectOption('');
  await expect(chips).toHaveCount(0);
  expect(await shown()).toBe(all);

  // A span of days: nothing was changed after the day the fixture was written.
  await page.locator('input[data-date="updated-from"]').fill('2999-01-01');
  await expect(chips).toContainText('Changed: from 2999-01-01');
  await expect.poll(shown).toBe(0);
  await expectAccessible(page, 'the list with a span of days on');

  // The filter is remembered: after a reload it is still on.
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  // Not showList: with this filter the list has no row, and its wait for one would run to its limit.
  await chooseView(page, 'View', 'List');
  await expect(page.getByRole('list', { name: 'Filters that are on' })).toContainText('Changed: from 2999-01-01');

  // The same filter holds in the plan, the board, the inbox and the overview: each says so and shows nothing of the tasks.
  const note = page.getByTestId('filter-note');
  for (const view of ['Plan', 'Board', 'Inbox', 'Today']) {
    await chooseView(page, 'View', view);
    await expect(note).toContainText('Filter on: 0 of');
    if (view === 'Plan') {
      // The plan with phases: its counts do not follow the filter (the strip says so).
      for (const pid of planIds) {
        await planSelect.selectOption(pid);
        if ((await page.locator('p.phases').count()) > 0) break;
      }
      await expect.poll(() => page.locator('p.phases').innerText()).toBe(phasesBefore);
      await planSelect.selectOption('');
    }
    if (view === 'Plan') {
      await expect(page.locator('.stages .stage li')).toHaveCount(0);
      // The strip says what the filter does not narrow here, and the empty plan is not "no task in this plan".
      await expect(note).toContainText('It narrows the stages below and nothing else');
      await expect(page.getByText('No task of this plan matches the filter.')).toBeVisible();
    }
    if (view === 'Board') await expect(page.locator('.cards .card')).toHaveCount(0);
    if (view === 'Inbox') {
      await expect(page.locator('.inbox button.row')).toHaveCount(0);
      await expect(page.getByText('No unsorted task matches the filter.')).toBeVisible();
      await expect(page.getByText('Everything is sorted')).toHaveCount(0);
    }
    await expectAccessible(page, `the ${view} with a filter on`);
  }
  await expect(page.locator('section[data-tile="waiting"] li')).toHaveCount(0);
  // A number of the overview opened: the engine counts more than are shown, and the filter is named as the cause.
  const tiles = page.locator('button.tile');
  let opened = 0;
  for (let i = 0; i < (await tiles.count()); i += 1) {
    const m = /^\s*(\d+)/.exec(await tiles.nth(i).innerText());
    if (!m || Number(m[1]) === 0) continue;
    await tiles.nth(i).click();
    await expect(page.locator('#count-panel p[role="status"]')).toContainText(/^0 shown of \d+: the filter hides /);
    await tiles.nth(i).click();
    opened += 1;
    break;
  }
  expect(opened, 'a number of the overview is above zero').toBe(1);
  await expect(page.locator('section[data-tile="cdx"]')).toHaveCount(0);

  // Switched off in the strip of the overview, the filter is gone everywhere.
  await note.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(note).toHaveCount(0);
  // The strip is gone with the button that was pressed: the focus goes to the main area, not to the page.
  await expect(page.locator('main')).toBeFocused();
  await showList(page);
  expect(await shown()).toBe(all);
  expect(await violations(page)).toEqual([]);
});

test('a task of the overview is dropped on an area: the engine is asked first, and the file moves only on the confirmation', async ({ page }) => {
  const slug = 'drop-move-e2e';
  const from = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  const to = join(state().vault, 'cascade.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  removeFile(to);
  writeFileSync(from, `---\ntitle: Dropped task e2e\nstatus: doing\nkind: task\n---\n\nTo be moved by a drop.\n`);
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Today');
  await page.locator('button.tile[data-count="doing"]').click();
  const panel = page.getByRole('region', { name: 'doing' });
  const row = panel.locator('li', { hasText: 'Dropped task e2e' });
  await expect(row).toBeVisible();

  const drag = (): Promise<void> => dropRowOnArea(page, row, panel, 'cascade.nvim');
  await drag();

  // The engine's dry run is shown; nothing is written yet, and giving up leaves the file.
  const dialog = page.getByRole('dialog', { name: 'Move to cascade.nvim?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Dropped task e2e')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Move \(becomes cascade\.nvim\/drop-move-e2e\)/ })).toBeEnabled();
  expect(existsSync(from)).toBe(true);
  expect(existsSync(to)).toBe(false);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(existsSync(from)).toBe(true);

  // Dropped again and confirmed: the file is in the other area, the old one is gone.
  await drag();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^Move \(becomes cascade\.nvim\/drop-move-e2e\)/ }).click();
  await expect.poll(() => existsSync(to)).toBe(true);
  expect(existsSync(from)).toBe(false);
  // The way back is offered, as for every write.
  await expect(page.getByRole('status').getByRole('button', { name: 'Undo' })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  removeFile(to);
});

/**
 * Drag `row` onto the area `area` of the panel with the real mouse. The areas show as places to drop only once the drag
 * has begun (one turn after `dragstart`), so the target is looked for after the first moves.
 */
async function dropRowOnArea(page: Page, row: Locator, panel: Locator, area: string): Promise<void> {
  const from = (await row.locator('code').boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + from.height / 2 + 8, { steps: 3 });
  const target = panel.locator(`.target[data-area="${area}"]`);
  await expect(target, 'the areas show once the drag began').toBeVisible();
  const to = (await target.boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
}

test('marked tasks dropped together on an area are moved in one batch, after the engine said what each one would do', async ({ page }) => {
  const slugs = ['drop-batch-e2e-1', 'drop-batch-e2e-2'];
  const where = (area: string, slug: string): string => join(state().vault, area, 'ROADMAP', 'tasks', `${slug}.md`);
  for (const slug of slugs) {
    removeFile(where('cascade.nvim', slug));
    writeFileSync(where('lib.nvim', slug), `---\ntitle: Drop batch ${slug}\nstatus: doing\nkind: task\n---\n\nTo be moved with its twin.\n`);
  }
  await watchViolations(page);
  await pair(page);
  await showList(page);
  for (const slug of slugs) await page.getByRole('checkbox', { name: `Mark lib.nvim/${slug}` }).check();
  await chooseView(page, 'View', 'Today');
  await page.locator('button.tile[data-count="doing"]').click();
  const panel = page.getByRole('region', { name: 'doing' });
  await dropRowOnArea(page, panel.locator('li', { hasText: `Drop batch ${slugs[0]}` }), panel, 'cascade.nvim');

  // One question for both, a line for each, nothing written yet.
  const dialog = page.getByRole('dialog', { name: 'Move 2 marked tasks to cascade.nvim?' });
  await expect(dialog).toBeVisible();
  for (const slug of slugs) await expect(dialog.getByText(`lib.nvim/${slug} becomes cascade.nvim/${slug}`)).toBeVisible();
  for (const slug of slugs) expect(existsSync(where('lib.nvim', slug))).toBe(true);
  await dialog.getByRole('button', { name: 'Move 2' }).click();
  await expect.poll(() => slugs.every((slug) => existsSync(where('cascade.nvim', slug)))).toBe(true);
  for (const slug of slugs) expect(existsSync(where('lib.nvim', slug))).toBe(false);
  expect(await violations(page)).toEqual([]);
  for (const slug of slugs) removeFile(where('cascade.nvim', slug));
});

test('a task of the overview is given another area with the key m and a dialog, without a mouse', async ({ page }) => {
  const slug = 'drop-key-e2e';
  const from = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  const to = join(state().vault, 'cascade.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  removeFile(to);
  writeFileSync(from, `---\ntitle: Dropped by key e2e\nstatus: doing\nkind: task\n---\n\nTo be moved by the keys.\n`);
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Today');
  await page.locator('button.tile[data-count="doing"]').click();
  const panel = page.getByRole('region', { name: 'doing' });
  await panel.getByRole('button', { name: 'Dropped by key e2e', exact: true }).focus();
  await page.keyboard.press('m');
  const dialog = page.getByRole('dialog', { name: 'Move to another area' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Area').selectOption('cascade.nvim');
  await dialog.getByRole('button', { name: 'Check the move' }).click();
  const confirm = page.getByRole('dialog', { name: 'Move to cascade.nvim?' }).getByRole('button', { name: /^Move \(becomes cascade\.nvim\/drop-key-e2e\)/ });
  await expect(confirm).toBeEnabled();
  expect(existsSync(from)).toBe(true);
  await confirm.click();
  await expect.poll(() => existsSync(to)).toBe(true);
  expect(existsSync(from)).toBe(false);
  expect(await violations(page)).toEqual([]);
  removeFile(to);
});

test('the button of a row opens the same choice of an area', async ({ page }) => {
  const slug = 'drop-button-e2e';
  const from = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(from, `---\ntitle: Dropped by button e2e\nstatus: doing\nkind: task\n---\n\nx\n`);
  await pair(page);
  await chooseView(page, 'View', 'Today');
  await page.locator('button.tile[data-count="doing"]').click();
  const panel = page.getByRole('region', { name: 'doing' });
  // The actions of a row are drawn in the row under the pointer (or with the focus).
  await panel.locator('li.row-host', { hasText: 'Dropped by button e2e' }).hover();
  await panel.getByRole('button', { name: `Move lib.nvim/${slug} to another area` }).click();
  const dialog = page.getByRole('dialog', { name: 'Move to another area' });
  await expect(dialog).toBeVisible();
  // The area it is in is not offered; giving up changes nothing.
  await expect(dialog.getByRole('option', { name: 'lib.nvim' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(existsSync(from)).toBe(true);
  removeFile(from);
});

test('a filter and an order are kept under a name, brought back from the list of names, and the name outlives a reload', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const rows = page.locator('button.row');
  const all = await rows.count();

  // A filter (status doing) and an order are made, then kept under a name.
  await page.getByRole('button', { name: /^Status(: [0-9]+)?$/ }).click();
  await page.getByRole('checkbox', { name: 'doing', exact: true }).check();
  await page.keyboard.press('Escape');
  await page.locator('select[data-sort]').selectOption('prio-effort');
  await expect.poll(() => rows.count()).toBeLessThan(all);
  const kept = await rows.count();
  await page.getByText('Save filter ...').click();
  await page.getByLabel('Name of the filter').fill('E2E doing by prio');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').getByText('Filter E2E doing by prio saved.')).toBeVisible();
  await expect(page.locator('select[data-lists]')).toHaveValue('mine:E2E doing by prio');

  // Everything is shown again, in the plan order; the list brings the filter and the order back.
  await page.locator('select[data-sort]').selectOption('default');
  await page.getByRole('button', { name: 'Status: doing', exact: true }).click();
  await page.getByRole('checkbox', { name: 'doing', exact: true }).uncheck();
  await page.keyboard.press('Escape');
  await expect.poll(() => rows.count()).toBe(all);
  await expect(page.locator('select[data-lists]')).toHaveValue('');
  await page.locator('select[data-lists]').selectOption({ label: 'E2E doing by prio' });
  await expect.poll(() => rows.count()).toBe(kept);
  await expect(page.locator('select[data-sort]')).toHaveValue('prio-effort');

  // The name is still there after a reload; deleting it takes it away.
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.locator('select[data-lists] option', { hasText: 'E2E doing by prio' })).toHaveCount(1);
  await page.locator('select[data-lists]').selectOption({ label: 'E2E doing by prio' });
  // A list has no way back: deleting asks first, the focus goes to the safe answer, and keeping it puts it back.
  await page.getByRole('button', { name: 'Delete the filter E2E doing by prio' }).click();
  const ask = page.getByRole('group', { name: 'Delete the filter E2E doing by prio' });
  await expect(ask).toContainText('there is no way back');
  await expect(ask.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await ask.getByRole('button', { name: 'Keep it' }).click();
  await expect(page.getByRole('button', { name: 'Delete the filter E2E doing by prio' })).toBeFocused();
  await expect(page.locator('select[data-lists] option', { hasText: 'E2E doing by prio' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Delete the filter E2E doing by prio' }).click();
  await ask.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('select[data-lists]')).toBeFocused();
  await expect(page.locator('select[data-lists] option', { hasText: 'E2E doing by prio' })).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
});

test('a filter saved in the statistics, with its search words, is loaded on the board: the address carries the same filter', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistics: Overview');
  const filterInAddress = () =>
    page.evaluate(() => {
      const part = location.hash.slice(1).split('&').find((p) => p.startsWith('filter='));
      return part === undefined ? null : (JSON.parse(decodeURIComponent(part.slice(7))) as unknown);
    });

  // A filter in the bar of the statistics: a status and search words (the cards have a button Status of their own).
  const bar = page.getByRole('region', { name: 'Filter of the statistics' });
  await bar.getByRole('button', { name: /^Status(: [0-9]+)?$/ }).click();
  await page.getByRole('checkbox', { name: 'open', exact: true }).check();
  await page.keyboard.press('Escape');
  await bar.getByRole('searchbox', { name: /search/i }).fill('a');
  await expect.poll(filterInAddress).toEqual({ statuses: ['open'], query: 'a' });
  const made = await filterInAddress();
  await bar.getByText('Save filter ...').click();
  await page.getByLabel('Name of the filter').fill('E2E stats to board r000');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').getByText('Filter E2E stats to board r000 saved.')).toBeVisible();

  // Nothing on any more, then the board: its strip offers the saved filter, and loading it keeps the board.
  await bar.getByRole('button', { name: 'Clear all filters' }).click();
  await bar.getByRole('searchbox', { name: /search/i }).fill('');
  await expect.poll(filterInAddress).toBeNull();
  await chooseView(page, 'View', 'Board');
  const load = page.getByTestId('filter-note-load').locator('select[data-lists]');
  await load.selectOption({ label: 'E2E stats to board r000' });
  await expect.poll(filterInAddress).toEqual(made);
  await expect.poll(() => page.evaluate(() => location.hash)).toContain('view=board');
  await expect(page.getByTestId('filter-note').locator('select[data-lists]')).toHaveValue('mine:E2E stats to board r000');
  expect(await violations(page)).toEqual([]);

  // Taken away again, in the bar of the list.
  await showList(page);
  await page.getByRole('button', { name: 'Delete the filter E2E stats to board r000' }).click();
  await page.getByRole('group', { name: 'Delete the filter E2E stats to board r000' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('select[data-lists] option', { hasText: 'E2E stats to board r000' })).toHaveCount(0);
});

test('the lists of the engine are offered next to the own ones and apply what the page can say, naming the rest', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const lists = page.locator('select[data-lists]');
  // The built-in lists of the engine are there, in a group of their own.
  const group = lists.locator('optgroup[label="From the engine"]');
  await expect(group.locator('option', { hasText: 'small-and-important' })).toHaveCount(1);
  await expect(group.locator('option', { hasText: 'quick-wins' })).toHaveCount(1);

  // One is chosen: its status, its readiness and its order are on the page; only what the page cannot say is told
  // (readiness is no longer among it: the page has the states the engine means by it).
  await lists.selectOption({ label: 'small-and-important' });
  await expect(page.locator('select[data-sort]')).toHaveValue('prio-effort');
  await expect(page.getByRole('button', { name: 'Status: 2', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Switch off: State: ready' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Switch off: State: decision' })).toBeVisible();
  await expect(page.getByRole('alert').getByText(/readiness/)).toHaveCount(0);

  // The quick wins are the engine's own figure of the snapshot: a chip, the order, and nothing told.
  const all = await page.locator('button.row').count();
  await lists.selectOption({ label: 'quick-wins' });
  await expect(page.locator('select[data-sort]')).toHaveValue('roi');
  await expect(page.getByRole('button', { name: 'Switch off: Quick wins' })).toBeVisible();
  await expect(page.getByRole('alert').getByText(/not applied/)).toHaveCount(0);
  expect(await page.locator('button.row').count()).toBeLessThanOrEqual(all);
  // It is the engine's list, not one of the page: nothing is chosen as a list of the page, and there is nothing to delete.
  await expect(lists).toHaveValue('');
  await expect(page.getByRole('button', { name: /^Delete the filter/ })).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
});

test('the palette offers the lists, the page\'s own and the engine\'s, and a pick shows the list', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await chooseView(page, 'View', 'Today');
  // The engine's built-in list is there at once; a list of the page is made in the list view.
  await showList(page);
  await page.getByRole('button', { name: /^Status(: [0-9]+)?$/ }).click();
  await page.getByRole('checkbox', { name: 'doing', exact: true }).check();
  await page.keyboard.press('Escape');
  await page.getByText('Save filter ...').click();
  await page.getByLabel('Name of the filter').fill('E2E palette list');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').getByText('Filter E2E palette list saved.')).toBeVisible();
  await chooseView(page, 'View', 'Today');

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await page.keyboard.type('E2E palette');
  await expect(palette.getByText('Load filter: E2E palette list')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  // A saved filter is loaded in the view that is open: Today stays, its strip names the filter and the saved one.
  const note = page.getByTestId('filter-note');
  await expect(note).toBeVisible();
  await expect(note.locator('select[data-lists]')).toHaveValue('mine:E2E palette list');

  // The engine's list by its name.
  await chooseView(page, 'View', 'Today');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('quick-wins');
  await expect(palette.getByText('List of the engine: quick-wins')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('select[data-sort]')).toHaveValue('roi');
  expect(await violations(page)).toEqual([]);

  // Taken away again.
  await page.locator('select[data-lists]').selectOption({ label: 'E2E palette list' });
  await page.getByRole('button', { name: 'Delete the filter E2E palette list' }).click();
});

test.describe('a finger', () => {
  test.use({ hasTouch: true });

  test('drags a row by its grip onto an area: the engine is asked first, and giving up leaves the file', async ({ page }) => {
    const slug = 'drop-touch-e2e';
    const from = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
    const to = join(state().vault, 'cascade.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
    removeFile(to);
    writeFileSync(from, `---\ntitle: Dropped by finger e2e\nstatus: doing\nkind: task\n---\n\nTo be moved by a finger.\n`);
    await watchViolations(page);
    await pair(page);
    await chooseView(page, 'View', 'Today');
    await page.locator('button.tile[data-count="doing"]').click();
    const panel = page.getByRole('region', { name: 'doing' });
    const row = panel.locator('li', { hasText: 'Dropped by finger e2e' });
    await expect(row).toBeVisible();

    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', at?: { x: number; y: number }) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] });
    const centre = async (target: ReturnType<typeof page.locator>) => {
      const box = (await target.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };

    // The finger goes down on the grip, moves a little (the areas show), then over the area and up.
    const grip = await centre(row.locator('.grip'));
    await touch('touchStart', grip);
    await touch('touchMove', { x: grip.x + 8, y: grip.y + 8 });
    const target = panel.locator('.target[data-area="cascade.nvim"]');
    await expect(target, 'the areas show once the finger drags').toBeVisible();
    const over = await centre(target);
    await touch('touchMove', over);
    await expect(target).toHaveClass(/over/);
    await touch('touchEnd');

    const dialog = page.getByRole('dialog', { name: 'Move to cascade.nvim?' });
    await expect(dialog).toBeVisible();
    expect(existsSync(from)).toBe(true);
    expect(existsSync(to)).toBe(false);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect(existsSync(from)).toBe(true);

    // A finger that lets go anywhere else drops nothing; the areas go away.
    const again = await centre(row.locator('.grip'));
    await touch('touchStart', again);
    await touch('touchMove', { x: again.x + 8, y: again.y + 8 });
    await expect(target).toBeVisible();
    await touch('touchEnd');
    await expect(target).toHaveCount(0);
    await expect(dialog).toHaveCount(0);

    // A tap on the title still opens the task (a drag did not begin).
    await row.locator('button.link').tap();
    await expect(page.getByRole('dialog', { name: 'Task' })).toBeVisible();
    expect(await violations(page)).toEqual([]);
    removeFile(from);
  });

  test('drags a card of a view by its grip into another group, and a card of a matrix cell onto another cell', async ({ page }) => {
    const tasks = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
    const file = join(tasks, 'fingerview-v001.md');
    writeFileSync(file, `---\ntitle: Fingerview v001\nstatus: open\nkind: task\n---\n\nTo be moved by a finger in a view.\n`);
    await watchViolations(page);
    await pair(page);
    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Fingerview v001');
    await expect(page.locator('.rows .line')).toHaveCount(1);
    const make = page.getByRole('button', { name: 'New view' });
    await openViewsByKey(page, make);
    await make.click();
    const form = page.getByRole('form', { name: 'New view' });
    await form.getByLabel('Name').fill('Fingerview view v001');
    await form.getByLabel('Kept in area').selectOption('lib.nvim');
    await form.getByLabel('Group by').selectOption({ label: 'Status' });
    await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
    const open = page.getByRole('region', { name: 'Fingerview view v001', exact: true });
    const card = (group: string) => open.locator(`section[data-group="${group}"] li[data-item="lib.nvim/fingerview-v001"]`);
    await expect(card('open')).toBeVisible();

    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', at?: { x: number; y: number }) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] });
    const centre = async (target: ReturnType<typeof page.locator>) => {
      const box = (await target.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };

    // A short drag drops nothing.
    const grip = await centre(card('open').locator('.grip'));
    await touch('touchStart', grip);
    await touch('touchMove', { x: grip.x + 6, y: grip.y + 6 });
    await touch('touchEnd');
    await expect(card('open')).toBeVisible();
    expect(readFileSync(file, 'utf8')).toContain('status: open');

    // Down on the grip, a little aside, then over the group "doing" and up: the status is written.
    const again = await centre(card('open').locator('.grip'));
    await touch('touchStart', again);
    await touch('touchMove', { x: again.x + 8, y: again.y + 8 });
    const doing = open.locator('section[data-group="doing"]');
    await touch('touchMove', await centre(doing.locator('h3')));
    await expect(doing).toHaveClass(/target/);
    await write(page, () => touch('touchEnd'));
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('status: doing');
    await expect(card('doing')).toBeVisible();

    // As a matrix (rows by priority): the card of the opened cell onto the cell of priority 1 - both fields are read.
    await write(page, () => open.getByLabel('Show as').selectOption({ label: 'Matrix' }));
    await write(page, () => open.getByLabel('Rows').selectOption({ label: 'Priority' }));
    await open.getByRole('button', { name: 'not set · doing: 1 task, show it' }).click();
    const item = open.locator('li:has([data-matrix-item="lib.nvim/fingerview-v001"])');
    const down = await centre(item.locator('.grip'));
    await touch('touchStart', down);
    await touch('touchMove', { x: down.x + 8, y: down.y + 8 });
    const target = open.locator(`td[data-cell='${JSON.stringify(['1', 'doing'])}']`);
    await touch('touchMove', await centre(target));
    await expect(target).toHaveClass(/target/);
    await write(page, () => touch('touchEnd'));
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^prio: 1$/m);
    expect(readFileSync(file, 'utf8')).toContain('status: doing');
    expect(await violations(page)).toEqual([]);

    // Leave the vault as the other tests know it.
    const gone = nextAnswer(page);
    await page.getByRole('button', { name: 'Delete view' }).click();
    await gone;
    removeFile(file);
  });

  test('flicks a card of a saved view into another group: the tap right after it is a tap', async ({ page }) => {
    const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'flickview-v001.md');
    writeFileSync(file, `---\ntitle: Flickview v001\nstatus: open\nkind: task\n---\n\nTo be flicked by a finger in a view.\n`);
    await pair(page);
    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Flickview v001');
    await expect(page.locator('.rows .line')).toHaveCount(1);
    const make = page.getByRole('button', { name: 'New view' });
    await openViewsByKey(page, make);
    await make.click();
    const form = page.getByRole('form', { name: 'New view' });
    await form.getByLabel('Name').fill('Flickview view v001');
    await form.getByLabel('Kept in area').selectOption('lib.nvim');
    await form.getByLabel('Group by').selectOption({ label: 'Status' });
    await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
    const open = page.getByRole('region', { name: 'Flickview view v001', exact: true });
    const card = (group: string) => open.locator(`section[data-group="${group}"] li[data-item="lib.nvim/flickview-v001"]`);
    await expect(card('open')).toBeVisible();

    // The times of the events are given, 8 ms apart: the finger lifts at full speed, whatever the machine does. To
    // Chrome that is the start of a fling, and a tap while it runs only stops it (12 of 12 taps lost in the kit's
    // measure), unless the grip of the kit's groups takes its touch.
    const cdp = await page.context().newCDPSession(page);
    let clock = Date.now() / 1000;
    const flick = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => {
      clock += 0.008;
      return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [], timestamp: clock });
    };
    const centre = async (target: Locator) => {
      const box = (await target.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const grip = await centre(card('open').locator('.grip'));
    await flick('touchStart', grip);
    await flick('touchMove', { x: grip.x + 8, y: grip.y + 8 });
    const doing = open.locator('section[data-group="doing"]');
    await flick('touchMove', await centre(doing.locator('h3')));
    await expect(doing).toHaveClass(/target/);
    await write(page, () => flick('touchEnd'));
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('status: doing');
    await expect(card('doing')).toBeVisible();

    // At once, while the fling of the flick would still run: the tap opens the task.
    await card('doing').locator('[data-view-item]').tap();
    await expect(taskFloat(page)).toHaveCount(1);
    await closeFloat(page);

    // Leave the vault as the other tests know it.
    const gone = nextAnswer(page);
    await page.getByRole('button', { name: 'Delete view' }).click();
    await gone;
    removeFile(file);
  });

  test('drags a task of the calendar by its grip onto a day and back to the list: the due date is set and taken away', async ({ page }) => {
    const slug = 'calendar-touch-e2e';
    const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
    writeFileSync(file, `---\ntitle: Calendar finger e2e\nstatus: open\nkind: task\n---\n\nTo be moved by a finger.\n`);
    await watchViolations(page);
    await pair(page);
    await chooseView(page, 'Office', 'Calendar');
    await page.locator('label.mode select').first().selectOption('month');
    const today = page.locator('td.today');
    const day = (await today.getAttribute('data-day')) ?? '';
    const loose = page.locator('aside.loose');
    const row = loose.locator('li', { hasText: 'Calendar finger e2e' });
    await expect(row).toBeVisible();

    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', at?: { x: number; y: number }) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] });
    const centre = async (target: ReturnType<typeof page.locator>) => {
      await target.scrollIntoViewIfNeeded();
      const box = (await target.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };

    // The calendar has no card that tells a write is over: its answer is waited for (the grip is back after it).
    const answered = async (step: () => Promise<unknown>) => {
      const answer = nextAnswer(page);
      await step();
      await answer;
    };

    // A short drag (the finger hardly moves) drops nothing.
    const grip = await centre(row.locator('.grip'));
    await touch('touchStart', grip);
    await touch('touchMove', { x: grip.x + 6, y: grip.y + 6 });
    await touch('touchEnd');
    await expect(row).toBeVisible();
    expect(readFileSync(file, 'utf8')).not.toContain('due:');

    // Down on the grip, a little aside, then over today and up: the due date is written.
    await closeToast(page);
    const again = await centre(row.locator('.grip'));
    await touch('touchStart', again);
    await touch('touchMove', { x: again.x + 8, y: again.y + 8 });
    await touch('touchMove', await centre(today.locator('.num')));
    await expect(today).toHaveClass(/over/);
    await answered(() => touch('touchEnd'));
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`due: ${day}`);
    const placed = today.locator('li', { hasText: 'Calendar finger e2e' });
    await expect(placed.locator('.grip')).toBeVisible({ timeout: WRITE_BUDGET });

    // And back onto the list of the tasks without a date: the date is gone.
    await closeToast(page);
    const back = await centre(placed.locator('.grip'));
    await touch('touchStart', back);
    await touch('touchMove', { x: back.x + 8, y: back.y + 8 });
    await touch('touchMove', await centre(loose.locator('h3')));
    await expect(loose).toHaveClass(/over/);
    await answered(() => touch('touchEnd'));
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).not.toContain('due:');
    await expect(row).toBeVisible();
    expect(await violations(page)).toEqual([]);
    removeFile(file);
  });

  test('drags a bar of the timeline by the grip of its row, and by an end: both dates move, then only the due date', async ({ page }) => {
    const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'timeline-touch-e2e.md');
    writeFileSync(file, `---\ntitle: Timeline finger e2e\nstatus: open\nkind: task\nstart: ${localDay(0)}\ndue: ${localDay(3)}\n---\n\nTo be moved by a finger.\n`);
    await watchViolations(page);
    await pair(page);
    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Timeline finger e2e');
    await chooseView(page, 'Office', 'Timeline');
    // A week zoom: 40 pixels a day, and an end wide enough for a finger.
    await page.locator('select[data-timeline-zoom]').selectOption('week');
    const id = 'lib.nvim/timeline-touch-e2e';
    const bar = page.locator(`[data-bar="${id}"]`);
    await expect(bar).toBeVisible();
    const grip = page.locator('.row', { has: bar }).locator('.grip');

    // A tap on the bar opens the task: a finger on the bar itself does not drag. (Before the drags: a tap right
    // after a raw touch sequence is taken for the second half of a double tap, and no click comes.)
    await bar.locator('.body').tap();
    await expect(taskFloat(page)).toBeVisible();
    await closeFloat(page);

    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', at?: { x: number; y: number }) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] });
    const centre = async (target: ReturnType<typeof page.locator>) => {
      const box = (await target.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const answered = async (step: () => Promise<unknown>) => {
      const answer = nextAnswer(page);
      await step();
      await answer;
      await expect(grip).toBeVisible({ timeout: WRITE_BUDGET });
    };

    // The grip of the row takes the whole bar two days on.
    const down = await centre(grip);
    await touch('touchStart', down);
    await touch('touchMove', { x: down.x + 40, y: down.y });
    await touch('touchMove', { x: down.x + 80, y: down.y });
    await expect(bar).toHaveAttribute('data-from', localDay(2));
    await answered(() => touch('touchEnd'));
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`start: ${localDay(2)}`);
    expect(readFileSync(file, 'utf8')).toContain(`due: ${localDay(5)}`);

    // The end of the bar takes only the due date a day on.
    const end = await centre(page.locator(`[data-column="end"][data-task="${id}"]`));
    await touch('touchStart', end);
    await touch('touchMove', { x: end.x + 40, y: end.y });
    await expect(bar).toHaveAttribute('data-to', localDay(6));
    await answered(() => touch('touchEnd'));
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain(`due: ${localDay(6)}`);
    expect(readFileSync(file, 'utf8')).toContain(`start: ${localDay(2)}`);

    expect(await violations(page)).toEqual([]);
    removeFile(file);
  });

  test('drags a card of the board by its grip into another column: the status changes, a short drag drops nothing', async ({ page }) => {
    const slug = 'board-touch-e2e';
    const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
    writeFileSync(file, `---\ntitle: Board finger e2e\nstatus: open\nkind: task\n---\n\nTo be moved by a finger.\n`);
    await watchViolations(page);
    await pair(page);
    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Board finger e2e');
    await chooseView(page, 'View', 'Board');
    const column = (name: string) => page.getByRole('region', { name, exact: true });
    const card = column('open').locator('.card', { hasText: 'Board finger e2e' });
    await expect(card).toBeVisible();

    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', at?: { x: number; y: number }) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] });
    const centre = async (target: ReturnType<typeof page.locator>) => {
      const box = (await target.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };

    // A short drag (the finger hardly moves) drops nothing: the column it is over is only where the page put it.
    const grip = await centre(card.locator('.grip'));
    await touch('touchStart', grip);
    await touch('touchMove', { x: grip.x + 6, y: grip.y + 6 });
    await touch('touchEnd');
    await expect(card).toBeVisible();
    expect(readFileSync(file, 'utf8')).toContain('status: open');

    // Down on the grip, a little aside, then over the column of "doing" and up.
    const again = await centre(card.locator('.grip'));
    await touch('touchStart', again);
    await touch('touchMove', { x: again.x + 8, y: again.y + 8 });
    const doing = column('doing');
    await expect(doing).toBeVisible();
    const over = await centre(doing.locator('h2'));
    await touch('touchMove', over);
    await expect(doing).toHaveClass(/target/);
    // The write is answered and the board at rest before the tap below (a card is held back while a write is on its
    // way). The tap that was lost here (CI run 43636854784) had nothing to do with the answer: see the test below.
    await write(page, () => touch('touchEnd'));
    await expect(column('doing').locator('.card', { hasText: 'Board finger e2e' })).toBeVisible();
    expect(readFileSync(file, 'utf8')).toContain('status: doing');

    // A tap on the card still selects it (a drag did not begin).
    await column('doing').locator('.card', { hasText: 'Board finger e2e' }).locator('.title').tap();
    await expect(page.locator('aside.detail')).toBeVisible();
    expect(await violations(page)).toEqual([]);
    removeFile(file);
  });

  test('flicks a card of the board into another column: the tap right after it is a tap, and a tap on the grip selects', async ({ page }) => {
    const slug = 'board-flick-e2e';
    const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
    writeFileSync(file, `---
title: Board flick e2e
status: open
kind: task
---

To be flicked by a finger.
`);
    await pair(page);
    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Board flick e2e');
    await chooseView(page, 'View', 'Board');
    const column = (name: string) => page.getByRole('region', { name, exact: true });
    const card = (name: string) => column(name).locator('.card', { hasText: 'Board flick e2e' });
    await expect(card('open')).toBeVisible();

    // The touch of the grip is taken, so the browser makes no click of a tap on it: the grip tells it. It selects the
    // card and opens nothing, as before.
    await expect(card('open')).not.toHaveAttribute('aria-current', 'true');
    await card('open').locator('.grip').tap();
    await expect(card('open')).toHaveAttribute('aria-current', 'true');
    await expect(taskFloat(page)).toHaveCount(0);

    // The times of the events are given, 8 ms apart: the finger lifts at full speed, whatever the machine does. To
    // Chrome that is the start of a fling, and a tap while it runs only stops it (12 of 12 taps lost, 2026-11-18),
    // unless the grip takes its touch.
    const cdp = await page.context().newCDPSession(page);
    let clock = Date.now() / 1000;
    const flick = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => {
      clock += 0.008;
      return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [], timestamp: clock });
    };
    const centre = async (target: Locator) => {
      const box = (await target.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const grip = await centre(card('open').locator('.grip'));
    await flick('touchStart', grip);
    await flick('touchMove', { x: grip.x + 8, y: grip.y + 8 });
    const over = await centre(column('doing').locator('h2'));
    await flick('touchMove', over);
    await expect(column('doing')).toHaveClass(/target/);
    await write(page, () => flick('touchEnd'));
    await expect(card('doing')).toBeVisible();
    expect(readFileSync(file, 'utf8')).toContain('status: doing');

    // At once, while the fling of the flick would still run: the tap opens the task.
    await card('doing').locator('.title').tap();
    await expect(taskFloat(page)).toHaveCount(1);
    await closeFloat(page);

    removeFile(file);
  });
});

test('the actions of a row: only on the row under the pointer or with the focus, more of them from Options, and always when that is switched on', async ({ page }) => {
  const slug = 'row-actions-e2e';
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Rowact a001\nstatus: open\nkind: task\n---\n\nA row with actions.\n`);
  // The marks "touches n areas" come from their own request (`/api/tasks/links`), later than the rows: a mark that arrives
  // between two measures widens the marks of its row and narrows the title (seen on the runner: 672.97 to 633.28 px
  // after the pointer had gone over the row, in the trace of CI run 45476442565). The request is held here until the
  // test lets it go, so that the late arrival is the rule of this test and not a matter of the machine.
  let letGo: () => void = () => undefined;
  const gate = new Promise<void>((open) => (letGo = open));
  await page.route(
    (url) => url.pathname === '/api/tasks/links',
    async (route) => {
      await gate;
      await route.continue().catch(() => undefined);
    },
  );
  await pair(page);
  await showList(page);
  const hosts = page.locator('.rows .row-host');
  await expect(hosts.nth(2)).toBeVisible();
  // Measure the state, not the time: the second row (alpha) carries a cross-area mark once the links are in.
  letGo();
  await expect(hosts.nth(1).locator('.meta')).toContainText('↔');
  /** The controls of the bars that are drawn, as the row that holds each: `visibility` is what hides a bar. */
  const drawn = () =>
    page.locator('.rows [data-row-action]').evaluateAll((els) =>
      els
        .filter((el) => getComputedStyle(el).visibility === 'visible' && el.getClientRects().length > 0)
        .map((el) => `${el.closest('.row-host')?.querySelector('.id')?.textContent ?? '?'}:${el.getAttribute('data-row-action') ?? ''}`),
    );
  const idOf = async (n: number) => (await hosts.nth(n).locator('.id').innerText()).trim();

  // Nothing is selected and the pointer is elsewhere: every row keeps the place of its bar, none is drawn.
  await page.mouse.move(0, 0);
  await expect(page.locator('.rows [aria-current="true"]')).toHaveCount(0);
  expect(await page.locator('.rows .row-actions').count()).toBe(await hosts.count());
  expect(await drawn()).toEqual([]);

  // The pointer on a row draws its bar, one button as the page comes, and nothing moves.
  const before = await hosts.nth(1).boundingBox();
  const title = await hosts.nth(1).locator('.title').boundingBox();
  await hosts.nth(1).hover();
  expect(await drawn()).toEqual([`${await idOf(1)}:move`]);
  // The head keeps the place of the bar too: its columns end where those of a row end.
  const edge = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    return Math.round(box.x + box.width);
  };
  expect(await edge(page.locator('.table .head .cols'))).toBe(await edge(hosts.nth(1).locator('button.row')));
  expect(await hosts.nth(1).boundingBox()).toEqual(before);
  expect(await hosts.nth(1).locator('.title').boundingBox()).toEqual(title);
  await hosts.nth(2).hover();
  expect(await drawn()).toEqual([`${await idOf(2)}:move`]);

  // The keys: the row with the focus draws its bar, Tab reaches the button, Enter asks for the area.
  await page.mouse.move(0, 0);
  await hosts.nth(0).locator('button.row').focus();
  expect(await drawn()).toEqual([`${await idOf(0)}:move`]);
  await page.keyboard.press('Tab');
  const move = hosts.nth(0).getByRole('button', { name: `Move ${await idOf(0)} to another area` });
  await expect(move).toBeFocused();
  await expectAccessible(page, 'the actions of a row with the focus');
  await page.keyboard.press('Enter');
  const asking = page.getByRole('dialog', { name: 'Move to another area' });
  await expect(asking).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(asking).toHaveCount(0);

  // j and k move the selection: the selected row draws its bar, and the one it left does not.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const selected = page.locator('.rows .row-host:has([aria-current="true"]) .id');
  for (const key of ['j', 'j', 'k']) {
    await page.keyboard.press(key);
    await expect(selected).toHaveCount(1);
    const id = (await selected.innerText()).trim();
    await expect.poll(drawn).toEqual([`${id}:move`]);
  }
  await expect(selected).toHaveText(await idOf(0));

  // More actions are a choice in Options > Lists, each for itself.
  const defaults = page.getByTestId('options-dialog');
  const openDefaults = async () => {
    await openOptions(page, 'lists');
  };
  const actionsOf = defaults.getByRole('group', { name: 'Actions at the end of a row' });
  await openDefaults();
  await expect(actionsOf.getByRole('checkbox', { name: 'Move to another area' })).toBeChecked();
  await actionsOf.getByRole('checkbox', { name: 'Set the status' }).check();
  await actionsOf.getByRole('checkbox', { name: 'Copy the id' }).check();
  await expectAccessible(page, 'the choice of the actions of a row');
  await closeOptions(page);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Rowact a001');
  const mine = page.locator('.rows .row-host', { hasText: 'Rowact a001' });
  await expect(hosts).toHaveCount(1);
  await page.mouse.move(0, 0);
  expect(await drawn()).toEqual([]);
  await mine.hover();
  expect(await drawn()).toEqual([`lib.nvim/${slug}:move`, `lib.nvim/${slug}:status`, `lib.nvim/${slug}:copy`]);
  // The status is written by its choice in the row.
  const status = mine.getByLabel(`Status of lib.nvim/${slug}`);
  const answered = nextAnswer(page);
  await status.selectOption('doing');
  await answered;
  // Held back while the write is on its way, and free again when the list is read.
  await expect(status).toBeEnabled({ timeout: WRITE_BUDGET });
  await expect(status).toHaveValue('doing');
  expect(readFileSync(file, 'utf8')).toContain('status: doing');

  // A narrow list has no end to spare (its titles are cut already): the bar is not drawn there, and comes back.
  await page.setViewportSize({ width: 800, height: 720 });
  await mine.hover();
  expect(await drawn()).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await mine.hover();
  expect((await drawn()).length).toBe(3);

  // Always: every row draws its bar, without the pointer; the choice holds over a reload.
  await page.getByRole('searchbox', { name: /search/i }).first().fill('');
  await expect(hosts.nth(2)).toBeVisible();
  await openDefaults();
  await actionsOf.getByRole('checkbox', { name: 'Show them in every row, all the time' }).check();
  await closeOptions(page);
  await page.mouse.move(0, 0);
  expect((await drawn()).length).toBe((await hosts.count()) * 3);
  // Now the bar stands in the row, and the head keeps its place: the columns of both end at the same edge.
  expect(await edge(page.locator('.table .head .cols'))).toBe(await edge(hosts.nth(1).locator('button.row')));
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await showList(page);
  // The page comes back with the filter it was left with: the words of the search may still be the row's.
  await page.getByRole('searchbox', { name: /search/i }).first().fill('');
  await expect(hosts.nth(2)).toBeVisible();
  await page.mouse.move(0, 0);
  expect((await drawn()).length).toBe((await hosts.count()) * 3);
  await expectAccessible(page, 'a list whose rows always show their actions');
  removeFile(file);
});

test('a context menu opened in the task float lies in the float and takes the mouse (appkit v0.71.0)', async ({ page }) => {
  // The float is a modal dialog: it lies in the top layer and makes the rest of the page inert. A menu drawn in the body
  // was behind it and could not be clicked; the kit now puts the menu into the dialog of its target while it is open.
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  writeFileSync(join(dir, 'ctxdlg-r001.md'), '---\ntitle: Ctxdlg r001\nstatus: open\nkind: task\ntags: [ctxdlg-tag]\n---\n\nIn a float.\n');
  await pair(page);
  await showList(page);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Ctxdlg r001');
  await open(page, 'lib.nvim/ctxdlg-r001');
  const chip = taskFloat(page).getByRole('button', { name: 'Show all with the tag ctxdlg-tag' });
  await chip.click({ button: 'right' });
  // Found inside the float: the menu lives in the dialog, so nothing of the page is in front of it.
  const menu = taskFloat(page).getByRole('menu', { name: 'Context menu' });
  await expect(menu).toBeVisible();
  // A real click of the mouse (Playwright refuses one that another element would catch).
  await menu.getByRole('menuitem', { name: 'Columns' }).click();
  await expect(menu).toHaveCount(0);
  const tried = page.getByRole('region', { name: 'ctxdlg-tag', exact: true });
  await expect(tried).toBeVisible();
  await expect(tried.locator('[data-view-item="lib.nvim/ctxdlg-r001"]')).toBeVisible();
  await closeFloat(page);
});

test('in a narrow window the popup of the last menu of the bar stays inside it, anchored to its title (appkit v0.71.0)', async ({ page }) => {
  // Narrower than about 410 px the popup of a menu reached past the right edge and gave the page a sideways scroll. The
  // kit draws it as a popover anchored to its title where the browser can (the system's Chrome can), flipped to stay in.
  await page.setViewportSize({ width: 380, height: 700 });
  await pair(page);
  const last = page.locator('.mb-trigger').last();
  await last.click();
  const popup = page.locator('.mb-popup');
  await expect(popup).toBeVisible();
  const box = await popup.evaluate((p) => {
    const r = p.getBoundingClientRect();
    return { left: r.left, right: r.right, width: document.documentElement.clientWidth, anchored: p.matches(':popover-open') };
  });
  expect(box.anchored, 'drawn as an anchored popover').toBe(true);
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(box.width);
  // No sideways scroll of the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(last).toBeFocused();
});

test('tags are given from the context menu: one that exists to three marked tasks at once, a new one typed, one taken away, and all with a tag are shown', async ({ page }) => {
  test.slow();
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const file = (n: number) => join(dir, `tagq-${n}.md`);
  for (const n of [1, 2, 3]) writeFileSync(file(n), `---\ntitle: Tagq t00${n}\nstatus: open\nkind: task\n---\n\nTo be tagged.\n`);
  writeFileSync(file(4), `---\ntitle: Tagq t004\nstatus: open\nkind: task\ntags: [tagq-have]\n---\n\nTagged already.\n`);
  await pair(page);
  await showList(page);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Tagq t00');
  const rows = page.locator('button.row', { hasText: 'Tagq t00' });
  await expect(rows).toHaveCount(4);
  const row = (n: number) => page.locator('button.row', { hasText: `Tagq t00${n}` });
  const menu = page.getByRole('menu', { name: 'Context menu' });

  // Three tasks marked: a right click on one of them gives the tag to all three, in one write.
  for (const n of [1, 2, 3]) await page.getByRole('checkbox', { name: `Mark lib.nvim/tagq-${n}` }).check();
  await expect(page.getByText('3 marked')).toBeVisible();
  await row(2).click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Add tag ...' }).click();
  const adding = page.getByRole('dialog', { name: 'Add tags to 3 tasks' });
  await expect(adding).toBeVisible();
  const search = adding.getByRole('combobox', { name: 'Search the tags, or type a new one' });
  await expect(search).toBeFocused();
  await expectAccessible(page, 'the choice of tags for three marked tasks');
  // The tag another task carries is in the list, with how many carry it.
  await search.fill('tagq-ha');
  await expect(adding.getByRole('option', { name: /tagq-have/ })).toContainText('on 1 tasks');
  await page.keyboard.press('Enter');
  await expect(adding.getByRole('status')).toHaveText('Chosen: tagq-have');
  const added = nextAnswer(page);
  await adding.getByRole('button', { name: 'Add (changes 3)' }).click();
  await added;
  await expect(adding).toHaveCount(0);
  for (const n of [1, 2, 3]) expect(readFileSync(file(n), 'utf8'), `task ${n}`).toMatch(/^tags: \[?tagq-have\]?$/m);
  await expect(page.getByText('Saved: 3.')).toBeVisible();

  // All with this tag: the chip of the tag in the detail of a task shows exactly the four that carry it.
  await page.getByRole('searchbox', { name: /search/i }).first().fill('');
  await open(page, 'lib.nvim/tagq-1');
  await taskFloat(page).getByRole('button', { name: 'Show all with the tag tagq-have' }).click();
  await expect(taskFloat(page)).toHaveCount(0);
  await expect(page.locator('button.row')).toHaveCount(4);
  await expect(page.locator('button.row', { hasText: 'Tagq t00' })).toHaveCount(4);

  // A new tag, typed: the "+" beside the tags of a task opens the same choice for that task alone.
  for (const box of await page.locator('.rows').getByRole('checkbox').all()) await box.uncheck();
  await open(page, 'lib.nvim/tagq-4');
  await taskFloat(page).getByRole('button', { name: 'Add a tag from a list' }).click();
  const one = page.getByRole('dialog', { name: 'Add tags to: Tagq t004' });
  await one.getByRole('combobox').fill('tagq-new');
  await expect(one.getByRole('option')).toHaveCount(1);
  await expect(one.getByRole('option', { name: 'New tag: tagq-new' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(one.getByRole('status')).toHaveText('Chosen: tagq-new');
  const made = nextAnswer(page);
  await one.getByRole('button', { name: 'Add (changes 1)' }).click();
  await made;
  await expect(one).toHaveCount(0);
  expect(readFileSync(file(4), 'utf8')).toMatch(/tagq-have/);
  expect(readFileSync(file(4), 'utf8')).toMatch(/tagq-new/);
  await closeFloat(page);

  // Taken away again, by the context menu of the row (the keys: the menu key opens it).
  await row(4).focus();
  await page.keyboard.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Remove tag ...' }).click();
  const removing = page.getByRole('dialog', { name: 'Remove tags from: Tagq t004' });
  await expect(removing.getByRole('option')).toHaveCount(2);
  await removing.getByRole('option', { name: /tagq-new/ }).click();
  const gone = nextAnswer(page);
  await removing.getByRole('button', { name: 'Remove (changes 1)' }).click();
  await gone;
  await expect(removing).toHaveCount(0);
  expect(readFileSync(file(4), 'utf8')).not.toMatch(/tagq-new/);
  expect(readFileSync(file(4), 'utf8')).toMatch(/tagq-have/);

  // The palette shows all with a tag as well.
  await page.getByRole('searchbox', { name: /search/i }).first().fill('');
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByRole('combobox').fill('tag tagq-have');
  await page.keyboard.press('Enter');
  await expect(page.locator('button.row', { hasText: 'Tagq t00' })).toHaveCount(4);
  await expect(page.locator('button.row')).toHaveCount(4);
  // Nothing of it broke the page: a list drawn with the same entry twice would say so here.
  expect(consoleProblems.get(page)).toEqual([]);
  for (const n of [1, 2, 3, 4]) removeFile(file(n));
});

test('a learning task carries its mark in the list and on the board, the filter finds it by its category, and the switch that hides it is kept', async ({ page }) => {
  const slug = 'learnq-e2e';
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Learnq l001\nstatus: open\nkind: task\ncategory: [learning]\n---\n\nDone to learn, not out of need.\n`);
  await pair(page);
  await showList(page);
  const search = page.getByRole('searchbox', { name: /search/i }).first();
  await search.fill('Learnq l001');
  const row = page.locator('.rows .row-host', { hasText: 'Learnq l001' });
  await expect(row.locator('[data-learning]')).toHaveText('learning');
  await expectAccessible(page, 'a learning task in the list');
  // The same mark on its card of the board.
  await chooseView(page, 'View', 'Board');
  await expect(page.locator('.card', { hasText: 'Learnq l001' }).locator('[data-learning]')).toHaveText('learning');
  await showList(page);
  await search.fill('');

  // The filter by category: learning is one of its values, and what it leaves are the learning tasks.
  await page.getByText('More filters', { exact: false }).first().click();
  await page.getByRole('button', { name: 'Category', exact: true }).click();
  await page.getByRole('group', { name: 'Category' }).getByRole('checkbox', { name: /^learning/ }).check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('list', { name: 'Filters that are on' })).toContainText('Category');
  await expect(page.locator('button.row', { hasText: 'Learnq l001' })).toBeVisible();
  const rows = await page.locator('.rows .row-host').count();
  expect(rows).toBeGreaterThan(0);
  expect(await page.locator('.rows .row-host [data-learning]').count()).toBe(rows);

  // Hidden in the views and the overview is a switch of Options > Lists, off as the page comes and kept in the browser.
  const defaults = page.getByTestId('options-dialog');
  const hide = defaults.getByRole('checkbox', { name: 'Hide learning tasks in the views and the overview' });
  const openDefaults = async () => {
    await openOptions(page, 'lists');
  };
  await openDefaults();
  await expect(hide).not.toBeChecked();
  await hide.check();
  await closeOptions(page);
  // The list keeps them: its own filter says what it shows.
  await expect(page.locator('button.row', { hasText: 'Learnq l001' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await openDefaults();
  await expect(hide).toBeChecked();
  await closeOptions(page);
  // The overview asks the engine for the next task without them (capability `next_not_category`): the hub passes the
  // category on and the engine takes it, so no next task there is a learning one and no note says so.
  const nextRead = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/tasks/next' && new URL(r.url()).searchParams.get('not_category') === 'learning',
  );
  await chooseView(page, 'View', 'Today');
  const answer = await nextRead;
  expect(answer.status()).toBe(200);
  const doc = (await answer.json()) as { task?: { id: string }; left_out?: number };
  expect(doc.task?.id).not.toBe(`lib.nvim/${slug}`);
  expect(doc.left_out ?? 0).toBeGreaterThan(0);
  await expect(page.locator('[data-learning-note]')).toHaveCount(0);
  await expect(page.locator('[data-left-out]')).toContainText('learning task(s) left out');
  removeFile(file);
});

test('with the option to save with a button, the fields of a task are held until Save or Ctrl+S, and Discard brings the file back', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  // The option first: a capture writes at once in both modes, only the fields of the detail are held.
  await toggleOption(page, 'Save fields with a button');
  await page.keyboard.press('c');
  const capture = page.getByRole('dialog', { name: 'New task' });
  await capture.getByLabel('Title').fill('Saved with the button e2e');
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByRole('button', { name: 'Create' }).click();
  await expect(capture).toHaveCount(0);
  const detail = page.locator('aside.detail');
  await expect(detail.locator('.task-title')).toHaveText('Saved with the button e2e');
  const id = (await detail.locator('.id').innerText()).trim();

  const bar = detail.getByRole('group', { name: 'Unsaved changes' });
  await expect(bar.getByRole('status')).toHaveText('No unsaved changes.');
  await expect(bar.getByRole('button', { name: 'Save' })).toBeDisabled();

  // Held, not written: the field shows the draft, the bar counts it, Discard brings the file's value back.
  await detail.getByLabel('Effort').selectOption('M');
  await expect(bar.getByRole('status')).toHaveText('Unsaved changes: 1');
  await expect(detail.getByLabel('Effort')).toHaveValue('M');
  await bar.getByRole('button', { name: 'Discard' }).click();
  await expect(detail.getByLabel('Effort')).toHaveValue('');
  await expect(bar.getByRole('status')).toHaveText('No unsaved changes.');
  // The button that was pressed is disabled now: the focus stays in the bar, on its status, not on the page.
  await expect(bar.getByRole('status')).toBeFocused();

  // Two fields, one Save.
  await detail.getByLabel('Effort').selectOption('L');
  await detail.getByLabel('Kind').selectOption('bug');
  await expect(bar.getByRole('status')).toHaveText('Unsaved changes: 2');
  // The row of the task in the list says so too, until it is saved.
  const draftMark = page.locator('.line', { has: page.locator('.id', { hasText: id }) }).locator('.tag.draft');
  await expect(draftMark).toContainText('✎ 2');
  // And its card on the board; back in the list the draft is still there.
  await closeFloat(page);
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Board', exact: true }).click();
  await expect(page.locator(`[data-card="${id}"] .tag.draft`)).toContainText('✎ 2');
  await showList(page);
  await open(page, id);
  await expect(bar.getByRole('status')).toHaveText('Unsaved changes: 2');
  await bar.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status').getByText('Saved.')).toBeVisible();
  await expect(bar.getByRole('status')).toHaveText('No unsaved changes.');
  await expect(draftMark).toHaveCount(0);
  await expect(bar.getByRole('status')).toBeFocused();

  // Ctrl+S in a field that is being typed in takes what was typed.
  await detail.getByLabel('Title').fill('Saved with the keys e2e');
  await page.keyboard.press('Control+s');
  await expect(detail.locator('.task-title')).toHaveText('Saved with the keys e2e');
  await expect(bar.getByRole('status')).toHaveText('No unsaved changes.');
  // The focus is back in the field, so the next key is typed there and is no single key of the page.
  await expect(detail.getByLabel('Title')).toBeFocused();

  // It was the files: a reload reads them back.
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await showList(page);
  await open(page, id);
  await expect(detail.getByLabel('Effort')).toHaveValue('L');
  await expect(detail.getByLabel('Kind')).toHaveValue('bug');
  await expect(detail.locator('.task-title')).toHaveText('Saved with the keys e2e');
  expect(await violations(page)).toEqual([]);
});

test('the size button shows the grip inside the window: the page scrolls in its main area, not the window', async ({
  page,
}) => {
  await pair(page);
  // The window does not scroll in any of the three views with the size button; the lower end of the list is in it.
  const windowScrolls = () =>
    page.evaluate(() => document.scrollingElement!.scrollHeight > window.innerHeight + 1);
  await chooseView(page, 'View', 'Today');
  await expect(page.locator('.tile').first()).toBeVisible();
  expect(await windowScrolls()).toBe(false);
  await chooseView(page, 'View', 'Connections');
  await expect(page.locator('[data-size-toggle]').first()).toBeVisible();
  expect(await windowScrolls()).toBe(false);

  await showList(page);
  expect(await windowScrolls()).toBe(false);
  const list = page.getByRole('region', { name: 'List', exact: true });
  const toggle = page.getByRole('button', { name: 'Change the size of the list' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  // The grip (the browser's, in the lower right corner) is where the person can see it, without scrolling.
  const box = (await list.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  // The arrow keys on the button change the size the person sees.
  await toggle.focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => Math.round((await list.boundingBox())!.height - box.height)).toBe(-32);
  // A second press takes the grip away; the size stays over a reload.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(page.locator('button.row').first()).toBeVisible();
  const again = page.getByRole('region', { name: 'List', exact: true });
  expect(Math.round((await again.boundingBox())!.height - box.height)).toBe(-32);
  await page.evaluate(() => localStorage.removeItem('tasks-desktop.sizes'));
  expect(consoleProblems.get(page)).toEqual([]);
});

test('in a short or narrow window the rows of the list keep a height of their own: the main area scrolls instead', async ({
  page,
}) => {
  /** The rows' height, and whether the list holds everything in its frame (nothing drawn below its border). */
  const measure = () =>
    page.evaluate(() => {
      const list = document.querySelector('section.list') as HTMLElement;
      const rows = list.querySelector('.rows') as HTMLElement;
      return { rows: rows.clientHeight, spills: list.scrollHeight > list.clientHeight + 1 };
    });
  for (const size of [
    { width: 900, height: 500 },
    { width: 400, height: 700 },
  ]) {
    await page.setViewportSize(size);
    await pair(page);
    await showList(page);
    await page.getByText('More filters', { exact: true }).click();
    await expect(page.locator('.list .more-body')).toBeVisible();
    // A few rows at least (12rem less the head of the columns), not the 0 to 12 px left over beside the filters.
    const got = await measure();
    expect(got.rows, `rows at ${size.width}x${size.height}`).toBeGreaterThan(120);
    expect(got.spills, `list spills at ${size.width}x${size.height}`).toBe(false);
    const first = page.locator('.list .rows button.row').first();
    await first.scrollIntoViewIfNeeded();
    await expect(first).toBeInViewport();
  }
  // With the room for it the list is as high as the main area again, and the window does not scroll.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByText('More filters', { exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => document.scrollingElement!.scrollHeight > window.innerHeight + 1))
    .toBe(false);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const main = document.querySelector('main') as HTMLElement;
        return main.scrollHeight > main.clientHeight + 1;
      }),
    )
    .toBe(false);
  expect(consoleProblems.get(page)).toEqual([]);
});


test('in a narrow window the board and the inbox keep a few cards and rows in sight: the main area scrolls instead', async ({
  page,
}) => {
  /** Each scrolling part of the view: what it shows and what it holds (it may hold fewer than a few entries). */
  const parts = (selector: string) =>
    page.evaluate(
      (sel) => [...document.querySelectorAll(sel)].map((el) => ({ shown: el.clientHeight, holds: el.scrollHeight })),
      selector,
    );
  const roomy = (got: { shown: number; holds: number }[]) =>
    got.length > 0 && got.every((p) => p.shown >= Math.min(p.holds, 150));
  await page.setViewportSize({ width: 400, height: 700 });
  await pair(page);
  await chooseView(page, 'View', 'Board');
  // A chosen task fills the detail below the board: the board must not give its room up to it (77 px of cards).
  await selectCard(page, page.locator('.cards .card').first());
  await expect(page.locator('.cards .card.selected')).toBeVisible();
  await expect.poll(async () => roomy(await parts('.board .cards')), { message: 'cards of the board' }).toBe(true);
  // ... and does not grow with its longest column either: the columns scroll, the detail is a short way down.
  expect((await parts('.board'))[0]!.shown).toBeLessThan(700);
  // The frame of the saved views (its bar above the board) grows with the board: nothing spills out of it, else the
  // main area scrolls by the bar's height even when everything would fit.
  const frame = await parts('.wrap.with-board');
  expect(frame).toHaveLength(1);
  expect(frame[0]!.holds).toBeLessThanOrEqual(frame[0]!.shown + 1);
  await chooseView(page, 'View', 'Inbox');
  await page.locator('.inbox .row').first().click();
  await expect.poll(async () => roomy(await parts('.inbox .rows')), { message: 'rows of the inbox' }).toBe(true);
  await expect
    .poll(() => page.evaluate(() => (document.querySelector('main') as HTMLElement).scrollHeight > window.innerHeight))
    .toBe(true);

  // With the room for it both are as high as the main area again, and the window does not scroll: the hidden labels of
  // the cards (.sr-only, absolute) of a long column stretched the page to its last card before.
  await page.setViewportSize({ width: 1280, height: 720 });
  // The block of each view itself (the board's own frame, not the one of the saved views around it).
  for (const [view, selector] of [
    ['Board', '.wrap:has(> .layout)'],
    ['Inbox', '.split'],
  ] as const) {
    await chooseView(page, 'View', view);
    await expect
      .poll(
        () =>
          page.evaluate((sel) => {
            const main = document.querySelector('main') as HTMLElement;
            const block = document.querySelector(sel) as HTMLElement | null;
            return {
              window: document.scrollingElement!.scrollHeight > window.innerHeight + 1,
              block: block !== null && block.offsetHeight <= main.clientHeight,
            };
          }, selector),
        { message: view },
      )
      .toEqual({ window: false, block: true });
  }
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the page served by the hub offers no shortcut: that is for the file of the web variant', async ({ page }) => {
  await pair(page);
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  // The menu is open (its kinds of options show), and it has no entry for a shortcut.
  await expect(page.getByRole('menuitem', { name: 'Language ...', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Create a shortcut ...', exact: true })).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('no view makes the window itself scroll: a hidden label of a row stays inside the box that scrolls it', async ({ page }) => {
  // What each view shows once it is there: the window is measured after it, not before the rows are drawn.
  const views: Array<[string, string]> = [
    ['Today', 'main section'],
    ['List', 'button.row'],
    ['Board', '.cards .card'],
    ['Inbox', '.inbox .row'],
    // A stage with many tasks scrolls in itself; its .sr-only labels made the page 1200 px high in a 720 px window.
    ['Plan', '.stage-list li'],
    ['Connections', 'main section'],
    ['Finished', 'main section'],
  ];
  await pair(page);
  for (const size of [
    { width: 1280, height: 720 },
    { width: 400, height: 700 },
  ]) {
    await page.setViewportSize(size);
    for (const [view, ready] of views) {
      await chooseView(page, 'View', view);
      await expect(page.locator(ready).first()).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight), {
          message: `${view} at ${size.width}x${size.height}`,
        })
        .toBeLessThanOrEqual(1);
    }
  }
  // The main area holds what it scrolls: a hidden label at the end of a view taller than it (the finished tasks after
  // many were finished, 39 px too high in the whole run) stays inside, wherever no box of the view is positioned.
  await chooseView(page, 'View', 'Today');
  await expect(page.locator('main section').first()).toBeVisible();
  const grown = await page.evaluate(() => {
    const main = document.querySelector('main') as HTMLElement;
    const label = document.createElement('span');
    label.className = 'sr-only';
    label.textContent = 'probe';
    const filler = document.createElement('div');
    filler.style.height = '2000px';
    filler.append(label);
    main.append(filler);
    const over = document.scrollingElement!.scrollHeight - window.innerHeight;
    filler.remove();
    return over;
  });
  expect(grown).toBeLessThanOrEqual(1);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a middle click on a view of the menu opens it in a new tab, paired; this tab keeps its view', async ({ page, context }) => {
  await pair(page);
  await showList(page);
  await page.getByRole('menuitem', { name: /^Plan(,|$)/ }).click();
  const [tab] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('menuitemradio', { name: 'Plan', exact: true }).click({ button: 'middle' }),
  ]);
  // The new tab has the session of this one (a copy of its session storage) and opens on the plan.
  await expect(tab.locator('.stage-list').first()).toBeVisible();
  await expect(tab.getByRole('menuitem', { name: /^View(,|$)/ })).toBeVisible();
  // Its address names its place, so that a reload of it stays there.
  expect(new URL(tab.url()).hash).toBe('#view=plan');
  await tab.close();
  await expect(page.locator('button.row').first()).toBeVisible();
  expect(await vaultPref(page, 'view')).toBe('list');
  // Ctrl+Enter does the same from the keyboard.
  await page.getByRole('menuitem', { name: /^View(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Inbox', exact: true }).focus();
  const [next] = await Promise.all([context.waitForEvent('page'), page.keyboard.press('Control+Enter')]);
  await expect(next.getByRole('region', { name: 'Inbox' })).toBeVisible();
  await next.close();
  await expect(page.locator('button.row').first()).toBeVisible();
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the choice of the areas shows beside each how many tasks it keeps under the other filters; Options switch it off', async ({
  page,
}) => {
  await pair(page);
  await showList(page);
  const areas = page.getByRole('group', { name: 'Areas' });
  /** A pattern for the text `s` itself. */
  const literal = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** The box of `area` in the open choice: its name is the area and, with the counts on, the count in brackets. */
  const boxOf = (area: string) => areas.getByRole('checkbox', { name: new RegExp(`^${literal(area)} \\(\\d+\\)$`) });
  /** The count beside `area` in the open choice, read from the name of its box. */
  const countOf = async (area: string): Promise<number> => {
    const text = ((await boxOf(area).locator('xpath=..').textContent()) ?? '').trim();
    const found = /\((\d+)\)$/.exec(text);
    if (!found) throw new Error(`no count beside ${area}: ${text}`);
    return Number(found[1]);
  };
  /** How many tasks the list shows ("3 of 40"). */
  const shownNow = async (): Promise<number> =>
    Number(/^(\d+) of \d+$/.exec(((await page.locator('section.list .count [role="status"]').first().textContent()) ?? '').trim())?.[1]);
  /** The count of `area`, and what the list shows with that area alone ticked: they are the same. */
  const check = async (area: string): Promise<void> => {
    await page.getByRole('button', { name: /^Areas/ }).click();
    const said = await countOf(area);
    await boxOf(area).check();
    await expect.poll(shownNow).toBe(said);
    await boxOf(area).uncheck();
    await page.keyboard.press('Escape');
  };
  await check('lib.nvim');
  await check('cascade.nvim');
  // Under another filter the counts follow it: a status chosen first.
  await page.getByRole('button', { name: /^Status/ }).click();
  await page.getByRole('group', { name: 'Status' }).getByRole('checkbox').first().check();
  await page.keyboard.press('Escape');
  await check('lib.nvim');

  // Switched off in Options: the areas have no count, and it stays so after a reload.
  await toggleOption(page, 'Counts in the choice of the areas');
  await page.getByRole('button', { name: /^Areas/ }).click();
  await expect(areas.getByRole('checkbox', { name: /^lib\.nvim$/ })).toHaveCount(1);
  await expect(areas.getByRole('checkbox', { name: / \(\d+\)$/ })).toHaveCount(0);
  await page.reload();
  await showList(page);
  await page.getByRole('button', { name: /^Areas/ }).click();
  await expect(areas.getByRole('checkbox', { name: / \(\d+\)$/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await toggleOption(page, 'Counts in the choice of the areas');
  expect(consoleProblems.get(page)).toEqual([]);
});

test('Defaults: start view, order and filter are set in a dialog, hold after a reload, and are reset', async ({ page }) => {
  await pair(page);
  await showList(page);
  const prefsOf = async () => ({ defaults: await vaultPref(page, 'defaults'), filter: await vaultPref(page, 'filter') });
  // A filter to take over: one status.
  await page.getByRole('button', { name: /^Status/ }).click();
  await page.getByRole('group', { name: 'Status' }).getByRole('checkbox', { name: /^open/ }).check();
  await page.keyboard.press('Escape');

  const dialog = await openOptions(page, 'defaults');
  await expectAccessible(page, 'the tab Defaults of the dialog Options');
  await dialog.getByLabel('Open on').selectOption('plan');
  await dialog.getByLabel('Order of the list').selectOption('roi');
  await expect(dialog.getByTestId('defaults-filter')).toHaveText('Default filter: none (every task).');
  await dialog.getByTestId('defaults-take-filter').click();
  await expect(dialog.getByTestId('defaults-filter')).toHaveText('Default filter: 1 choices.');
  await closeOptions(page);
  expect(JSON.parse((await prefsOf()).defaults ?? '{}')).toMatchObject({ startView: 'plan', sort: 'roi' });

  // Another filter is used; opened again (an address without a view: one that names a view is a choice of its own and
  // wins) the page starts on the plan, with the filter used last.
  await page.getByRole('button', { name: /^Status/ }).click();
  await page.getByRole('group', { name: 'Status' }).getByRole('checkbox', { name: /^open/ }).uncheck();
  await page.keyboard.press('Escape');
  await page.goto('/');
  await expect(page.getByRole('menubar')).toBeVisible();
  await page.getByRole('menuitem', { name: /^Plan(,|$)/ }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Plan', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  expect((await prefsOf()).filter ?? '').not.toContain('"open"');

  // Back to the defaults: the default filter is the one shown again.
  await openOptions(page, 'defaults');
  await dialog.getByTestId('defaults-apply').click();
  expect((await prefsOf()).filter ?? '').toContain('"open"');

  // Everything reset, after a question.
  await dialog.getByTestId('defaults-reset').click();
  await dialog.getByTestId('defaults-reset-yes').click();
  expect(JSON.parse((await prefsOf()).defaults ?? '{}')).toEqual({ startView: 'last', startWith: 'last', sort: 'default', filter: '' });
  expect((await prefsOf()).filter ?? '').not.toContain('"open"');
  await closeOptions(page);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('Defaults: the layout of one view is reset in the dialog, the others stay, and it holds after a reload', async ({ page }) => {
  await pair(page);
  await chooseView(page, 'View', 'Plan');
  const display = page.getByRole('group', { name: 'Show the plan as' });
  await display.getByRole('button', { name: 'Graph' }).click();
  await chooseView(page, 'View', 'Overview');
  const stats = { dim: 'kind', sort: 'count' };
  await page.evaluate((s) => localStorage.setItem('tasks-desktop.stats', JSON.stringify(s)), stats);
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();

  const dialog = await openOptions(page, 'defaults');
  const layout = dialog.getByRole('group', { name: 'Layout of the views' });
  await expect(layout.getByTestId('defaults-layout-list')).toHaveText('as it came');
  await expect(layout.getByRole('button', { name: 'Reset the layout of Plan' })).toBeVisible();
  await expect(layout.getByRole('button', { name: 'Reset the layout of Statistics' })).toBeVisible();
  await expectAccessible(page, 'the layout of the views in the defaults dialog');
  // The plan alone: the statistics keep their field.
  await layout.getByRole('button', { name: 'Reset the layout of Plan' }).click();
  await expect(layout.getByTestId('defaults-layout-plan')).toHaveText('as it came');
  await expect(layout.getByRole('button', { name: 'Reset the layout of Statistics' })).toBeVisible();
  await closeOptions(page);
  expect(await page.evaluate(() => localStorage.getItem('tasks-desktop.plan-display'))).toBe('stages');
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('tasks-desktop.stats'))) ?? '{}')).toEqual(stats);
  await page.reload();
  await chooseView(page, 'View', 'Plan');
  await expect(display.getByRole('button', { name: 'Stages' })).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => localStorage.removeItem('tasks-desktop.stats'));
  expect(consoleProblems.get(page) ?? []).toEqual([]);
});

test('the context menu copies a task, the marked ones it is opened on, and the tasks of a group, as Markdown, CSV or JSON', async ({
  page,
  context,
}) => {
  // Two tasks written and three menus: under load (other runs on the machine) more than the 30 s of one test.
  test.slow();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await pair(page);
  await showList(page);
  await capture(page, 'Ctxcopy r001 task');
  await capture(page, 'Ctxcopy r002 task');
  // What goes to the clipboard is recorded on the way.
  await page.evaluate(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = async (text: string) => {
      w.__copied.push(text);
      return write(text);
    };
  });
  const copied = () => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Ctxcopy r00');
  const rows = page.locator('button.row', { hasText: 'Ctxcopy r00' });
  await expect(rows).toHaveCount(2);
  const first = page.locator('button.row', { hasText: 'Ctxcopy r001 task' });
  const menu = page.getByRole('menu', { name: 'Context menu' });

  // One task: the right click on its row copies it alone.
  await first.click({ button: 'right' });
  await expect(menu.getByRole('menuitemradio', { name: 'P1' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Copy as Markdown', exact: true }).click();
  await expect(page.getByText('1 tasks copied.')).toBeVisible();
  let got = await copied();
  expect(got).toHaveLength(1);
  expect(got[0]).toContain('Ctxcopy r001 task');
  expect(got[0]).not.toContain('Ctxcopy r002 task');

  // Both marked: a right click on one of them copies both, and offers no status of one task.
  for (const box of await page.locator('.rows').getByRole('checkbox').all()) await box.check();
  await expect(page.getByText('2 marked')).toBeVisible();
  await first.click({ button: 'right' });
  await expect(menu.getByRole('menuitemradio', { name: 'P1' })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Copy as JSON' }).click();
  await expect(page.getByText('2 tasks copied.')).toBeVisible();
  got = await copied();
  const ids = (JSON.parse(got[1]!) as { tasks: { id: string }[] }).tasks.map((t) => t.id).sort();
  expect(ids).toEqual(['lib.nvim/ctxcopy-r001-task', 'lib.nvim/ctxcopy-r002-task']);
  await page.getByRole('button', { name: 'Clear marks' }).click();

  // A group of a view (a selection): its tasks, as CSV, one row each.
  await first.focus();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('l');
  await expect(menu.getByRole('menuitem', { name: 'List', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const tried = page.getByRole('region', { name: 'lib.nvim', exact: true });
  await expect(tried).toBeVisible();
  const group = tried.locator('section[data-group="open"]');
  const shown = await group.locator('[data-view-item]').count();
  // The click scrolls the list of groups to the header first; the scroll event that comes after the menu opened leaves
  // it open (the kit closes it only when the target moved).
  await group.locator('h3 button').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Copy as CSV' }).click();
  got = await copied();
  const lines = got[2]!.trimEnd().split('\r\n');
  expect(lines[0]).toContain('id');
  expect(lines.length - 1).toBe(shown);
  expect(got[2]).toContain('lib.nvim/ctxcopy-r001-task');
  for (const id of ['ctxcopy-r001-task', 'ctxcopy-r002-task']) removeFile(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${id}.md`));
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the acceptance view shows the snapshot, writes the ticks into the task and offers done only when all are ticked', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('a');
  const card = page.locator(`article.task[data-task="lib.nvim/${ABNAHME_SLUG}"]`);
  await expect(card).toBeVisible();
  // The snapshot comes from the plugin checkouts, as text rows.
  await expect(card.locator('pre.grid')).toContainText('ABNAHME-ROW-ONE');
  await expect(card.getByRole('status').first()).toContainText('0 of 3 ticked');
  await expectAccessible(page, 'acceptance');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${ABNAHME_SLUG}.md`);
  // A tick is written into the task: the one line, nothing else.
  await card.getByLabel('The border is drawn').check();
  await expect(card.getByRole('status').first()).toContainText('1 of 3 ticked');
  await expect.poll(() => readFileSync(file, 'utf8')).toContain('    - [x] The border is drawn');
  expect(readFileSync(file, 'utf8')).toContain('    - [ ] The text is readable');
  // Done is not offered while a point is open.
  await expect(card.getByRole('button', { name: 'Finish the task ...' })).toHaveCount(0);
  await card.getByLabel('The text is readable').check();
  await expect(card.getByRole('button', { name: 'Finish the task ...' })).toHaveCount(0);
  await card.getByLabel('Open it in the real config').check();
  await expect(card.getByRole('status').first()).toContainText('3 of 3 ticked');
  // All ticked: the page offers done; it opens the dialog and finishes nothing by itself.
  await card.getByRole('button', { name: 'Finish the task ...' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(readFileSync(file, 'utf8')).toContain('status: open');
  // Unticking takes the offer back.
  await page.keyboard.press('Escape');
  await card.getByLabel('The border is drawn').uncheck();
  await expect(card.getByRole('button', { name: 'Finish the task ...' })).toHaveCount(0);
  await expect.poll(() => readFileSync(file, 'utf8')).toContain('    - [ ] The border is drawn');
});

test('a tick the hub refuses leaves the box as the task says and writes nothing', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('a');
  const card = page.locator(`article.task[data-task="lib.nvim/${ABNAHME_SLUG}"]`);
  await expect(card).toBeVisible();
  const box = card.getByLabel('The text is readable');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${ABNAHME_SLUG}.md`);
  const before = readFileSync(file, 'utf8');
  await page.route('**/api/tasks/ops', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"engine_failed","message":"no"}}' }));
  // The vault is shared with the test above: whatever the box says, one click on it must leave it so.
  const was = await box.isChecked();
  await box.click();
  await expect(box).toBeChecked({ checked: was });
  expect(readFileSync(file, 'utf8')).toBe(before);
});

test('a live check without a sheet is in the group by hand: its acceptance boxes are ticked into the task, done is offered once all are, and a change in between is not written over', async ({
  page,
}) => {
  test.slow();
  await watchViolations(page);
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('a');
  const group = page.locator('section.group[data-group="hand"]');
  const card = group.locator(`article.task[data-task="lib.nvim/${HAND_SLUG}"]`);
  await expect(card).toBeVisible();
  await expect(group.getByRole('heading', { level: 3 })).toContainText('By hand, without a test sheet');
  // A parked live check waits for nothing a person can do now.
  await expect(page.locator('article.task[data-task="cascade.nvim/abnahme-e2e-parked"]')).toHaveCount(0);
  // The groups say how many they hold; the sheet task waits in the first one.
  await expect(page.locator(`section.group[data-group="inbox"] article.task[data-task="lib.nvim/${ABNAHME_SLUG}"]`)).toBeVisible();
  await expect(card.getByRole('status').first()).toContainText('0 of 2 ticked');
  await expectAccessible(page, 'acceptance by hand');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${HAND_SLUG}.md`);

  // A tick is written into the task: the one line.
  await card.getByLabel('Signed in on the real account').check();
  await expect.poll(() => readFileSync(file, 'utf8')).toContain('- [x] Signed in on the real account');
  expect(readFileSync(file, 'utf8')).toContain('- [ ] The sync ran once');
  await expect(card.getByRole('status').first()).toContainText('1 of 2 ticked');
  await expect(card.getByRole('button', { name: 'Finish the task ...' })).toHaveCount(0);

  // The file changes and the page has not heard of it yet (the list is read late): the tick goes to the version it
  // read, the engine refuses it, the page reads the task again and shows the box as the file has it.
  await slow(page, '/api/tasks/snapshot', SLOW_WRITE, 1);
  // A line of its own each run: the vault is shared, a run before this one left its line.
  const elsewhere = `Changed elsewhere ${Date.now().toString(36)}.`;
  writeFileSync(file, `${readFileSync(file, 'utf8')}${elsewhere}\n`);
  await card.getByLabel('The sync ran once').check();
  await expect(card.getByLabel('The sync ran once')).not.toBeChecked({ timeout: WRITE_BUDGET });
  const after = readFileSync(file, 'utf8');
  expect(after).toContain(elsewhere);
  expect(after).toContain('- [ ] The sync ran once');

  // Ticked again on the version now read: written, and every point ticked offers done (a dialog; nothing finished).
  await card.getByLabel('The sync ran once').check();
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [x] The sync ran once');
  await expect(card.getByRole('status').first()).toContainText('2 of 2 ticked', { timeout: WRITE_BUDGET });
  await card.getByRole('button', { name: 'Finish the task ...' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(readFileSync(file, 'utf8')).toContain('status: open');
  await page.keyboard.press('Escape');
  // Unticking takes the offer back.
  await card.getByLabel('The sync ran once').uncheck();
  await expect(card.getByRole('button', { name: 'Finish the task ...' })).toHaveCount(0, { timeout: WRITE_BUDGET });
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [ ] The sync ran once');
  // Back to how the task was found: the vault is shared with the other tests.
  await expect(card.getByRole('status').first()).toContainText('1 of 2 ticked', { timeout: WRITE_BUDGET });
  await card.getByLabel('Signed in on the real account').uncheck();
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [ ] Signed in on the real account');
});

test('a task with a red and a waiting sheet shows its waiting point and names the red sheet, and done is not offered', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('a');
  const card = page.locator(`section.group[data-group="inbox"] article.task[data-task="lib.nvim/${MIXED_SLUG}"]`);
  await expect(card).toBeVisible();
  await expect(card.locator('[data-trouble]')).toContainText('red 1');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${MIXED_SLUG}.md`);
  const box = card.getByLabel('The mixed point reads well');
  await box.check();
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('    - [x] The mixed point reads well');
  await expect(card.getByRole('status').first()).toContainText('1 of 1 ticked', { timeout: WRITE_BUDGET });
  // Every point is ticked, but a sheet is red: no done.
  await expect(card.getByRole('button', { name: 'Finish the task ...' })).toHaveCount(0);
  await box.uncheck();
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('    - [ ] The mixed point reads well');
});

test('the acceptance follows the filter of the areas, and its keys move over tasks and points and tick the one under the cursor, not while a write is on its way', async ({
  page,
}) => {
  test.slow();
  await pair(page);
  await showList(page);
  await page.getByRole('button', { name: /^Areas/ }).click();
  await page.getByRole('group', { name: 'Areas' }).getByRole('checkbox', { name: /^cascade\.nvim( \(\d+\))?$/ }).check();
  await page.keyboard.press('Escape');
  await page.keyboard.press('g');
  await page.keyboard.press('a');
  const card = page.locator(`article.task[data-task="cascade.nvim/${HAND_KEYS_SLUG}"]`);
  await expect(card).toBeVisible();
  // Only the area chosen: the live checks of lib.nvim are not here, and the groups count what is.
  await expect(page.locator('article.task[data-task^="lib.nvim/"]')).toHaveCount(0);
  await expect(page.locator('section.group[data-group="hand"] h3 .n')).toHaveText('(1)');
  await expect(page.locator('section.group[data-group="inbox"] h3 .n')).toHaveText('(0)');
  await expect(card.getByRole('status').first()).toContainText('0 of 2 ticked');
  // The keys go to the page, not to a button that has the focus.
  await page.locator('section.abnahme h2').click();
  const file = join(state().vault, 'cascade.nvim', 'ROADMAP', 'tasks', `${HAND_KEYS_SLUG}.md`);
  const first = card.locator('label', { hasText: 'First cursor point' });
  const second = card.locator('label', { hasText: 'Second cursor point' });

  await page.keyboard.press('j');
  await expect(card.locator('header.thead')).toHaveAttribute('data-cursor', 'true');
  await page.keyboard.press('j');
  await expect(first).toHaveAttribute('data-cursor', 'true');
  await page.keyboard.press(' ');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [x] First cursor point');
  await expect(card.getByRole('status').first()).toContainText('1 of 2 ticked', { timeout: WRITE_BUDGET });

  // A write on its way: Space is refused with the toast, and nothing more is written.
  await page.keyboard.press('j');
  await expect(second).toHaveAttribute('data-cursor', 'true');
  const release = await holdNextWrite(page);
  const answer = nextAnswer(page);
  await page.keyboard.press(' ');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [x] Second cursor point');
  await page.keyboard.press(' ');
  await expect(page.getByRole('alert').getByText('Still saving - try again in a moment.')).toBeVisible();
  release();
  await answer;
  await expect(card.getByRole('status').first()).toContainText('2 of 2 ticked', { timeout: WRITE_BUDGET });
  expect(readFileSync(file, 'utf8')).toContain('- [x] Second cursor point');
  // Every point ticked: the offer to finish the task is the one state the walk through the views (durchgang.spec.ts)
  // does not reach in its shared vault; its button is looked at here, in both schemes (CI 43838139342: 4.34 in dark).
  await expect(card.getByRole('button', { name: 'Finish the task ...' })).toBeVisible();
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the acceptance with every point ticked, ${colorScheme}`);
  }

  // k goes back; Space unticks the point under the cursor.
  await page.keyboard.press('k');
  await expect(first).toHaveAttribute('data-cursor', 'true');
  await page.keyboard.press(' ');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [ ] First cursor point');
  await expect(card.getByRole('status').first()).toContainText('1 of 2 ticked', { timeout: WRITE_BUDGET });
  await page.keyboard.press(' ');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [x] First cursor point');
  // Back to how the task was found: the vault is shared with the other tests.
  await expect(card.getByRole('status').first()).toContainText('2 of 2 ticked', { timeout: WRITE_BUDGET });
  await page.keyboard.press('j');
  await page.keyboard.press(' ');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [ ] Second cursor point');
  await expect(card.getByRole('status').first()).toContainText('1 of 2 ticked', { timeout: WRITE_BUDGET });
  await page.keyboard.press('k');
  await page.keyboard.press(' ');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [ ] First cursor point');
  await expect(card.getByRole('status').first()).toContainText('0 of 2 ticked', { timeout: WRITE_BUDGET });

  // A box that has the focus is the cursor, and Space ticks it once (the box's own key, not the view's as well).
  await card.getByLabel('Second cursor point').focus();
  await expect(second).toHaveAttribute('data-cursor', 'true');
  await page.keyboard.press(' ');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [x] Second cursor point');
  await expect(card.getByRole('status').first()).toContainText('1 of 2 ticked', { timeout: WRITE_BUDGET });
  await card.getByLabel('Second cursor point').uncheck();
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [ ] Second cursor point');
  // Space on a focused button presses the button: Open the task shows the task.
  await card.getByRole('button', { name: 'Open the task' }).focus();
  await page.keyboard.press(' ');
  await expect(taskFloat(page)).toBeVisible();
  expect(readFileSync(file, 'utf8')).toContain('- [ ] First cursor point');
  await page.evaluate(() => localStorage.removeItem('tasks-desktop.filter'));
});

test('the statistics show what the engine counted as finished in the last 30 days, and the number opens that period', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/api/tasks/finished*', async (route) => {
    const url = new URL(route.request().url());
    // The figure of the statistics, not the overview's count of the finished tasks whose CI is open or red (`ci`).
    if (url.searchParams.get('limit') !== '1' || url.searchParams.has('ci')) return route.fallback();
    asked.push(url.searchParams.get('since') ?? '');
    const body = JSON.stringify({
      kind: 'tasks.finished', total: 5, offset: 0, limit: 1, items: [], undated: 0, incomplete: [],
      stats: { effort_days: 0, without_effort: 0, by_area: [{ area: 'lib.nvim', count: 3, effort_days: 0 }, { area: 'elsewhere', count: 2, effort_days: 0 }], by_kind: [], by_prio: [] },
    });
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  });
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  const figure = page.locator('button.figure[data-figure="finished"]');
  await expect(figure.locator('.n')).toHaveText('5');
  const day = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
  const next = new Date(Date.now() - 28 * 86_400_000).toISOString().slice(0, 10);
  // The tile Today asks the same route (one finished figure for the day, `since` = today) before the statistics do: the
  // question of the statistics is the one that began 29 or 28 days ago, not the first one asked.
  expect(asked.some((since) => since === day || since === next), `asked: ${asked.join(', ')}`).toBe(true);
  const table = page.getByRole('table', { name: 'The numbers per area' });
  await expect(table.locator('thead th[data-col="finished"]')).toHaveText('Finished (30 days)');
  await expect(table.getByRole('row', { name: /lib\.nvim/ }).locator('td[data-col="finished"]')).toHaveText('3');
  await expect(table.locator('tfoot td[data-col="finished"]')).toHaveText('5');
  await expectAccessible(page, 'statistics with the finished figure');
  await figure.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Finished');
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a part of the page that cannot be loaded says so and offers to load the page again', async ({ page }) => {
  await page.route(/assets\/StatsView-.*\.js$/, (route) => route.abort());
  await page.route(/assets\/docTexts-.*\.js$/, (route) => route.abort());
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  const alert = page.locator('main').getByRole('alert').filter({ hasText: 'could not be loaded' });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Load again' })).toBeVisible();
  await expectAccessible(page, 'a part that could not be loaded');
});

test('the number of the finished tasks opens them for the area of the filter', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  await page.getByRole('button', { name: /^lib\.nvim: \d+ open tasks - show in the list$/ }).click();
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  const asked = page.waitForRequest((r) => r.url().includes('/api/tasks/finished') && r.url().includes('area=lib.nvim'));
  await page.locator('button.figure[data-figure="finished"]').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Finished');
  await asked;
  await page.evaluate(() => localStorage.removeItem('tasks-desktop.filter'));
});

test('the Options menu switches the start at login, and no test touches the registry', async ({ page }) => {
  let on = false;
  const posted: unknown[] = [];
  await page.route('**/api/tasks/autostart', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { on: boolean };
      posted.push(body);
      on = body.on;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ on }) });
  });
  await pair(page);
  await showList(page);
  const entry = await optionSwitch(page, 'Start the hub at login');
  await expect(entry).not.toBeChecked();
  await entry.click();
  await closeOptions(page);
  await expect(page.getByRole('status').getByText('The hub now starts at login.')).toBeVisible();
  expect(posted).toEqual([{ on: true }]);
  await expect(await optionSwitch(page, 'Start the hub at login')).toBeChecked();
  await closeOptions(page);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('without a login entry the Options menu has no such switch', async ({ page }) => {
  await page.route('**/api/tasks/autostart', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"on":null}' }));
  await pair(page);
  await showList(page);
  const options = await openOptions(page, 'behaviour');
  await expect(options.getByRole('checkbox', { name: 'Save fields with a button' })).toBeVisible();
  await expect(options.getByRole('checkbox', { name: 'Start the hub at login' })).toHaveCount(0);
  await closeOptions(page);
});

test('without ai-desktop the real hub offers no AI: the switch is greyed out with its reason, the task has no AI place', async ({ page }) => {
  const asked = page.waitForResponse((r) => r.url().endsWith('/api/tasks/ai_desktop'));
  await pair(page);
  await showList(page);
  expect(await (await asked).json()).toEqual({ installed: false, running: false, port: null });
  const options = await openOptions(page, 'behaviour');
  await expect(options.getByRole('checkbox', { name: 'Show AI functions (ai-desktop not found)' })).toBeDisabled();
  await expect(options.getByRole('checkbox', { name: 'Show AI functions', exact: true })).toHaveCount(0);
  await closeOptions(page);
  await open(page, 'lib.nvim/alpha');
  await expect(page.locator('aside.detail [data-testid="ai-actions"]')).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

/** ai-desktop as a double for the hub of the run (`ai-desktop.ts`). */
const aiDesktopDouble = (jobs: (body: Record<string, unknown>, path: string) => { status: number; body: unknown }) => aiDesktopDoubleIn(state().config, jobs);

/** The engine's command line on the vault of the run: what an agent of ai-desktop runs (`tasks claim`, `tasks done`). */
function engineCli(...args: string[]): string {
  const engine = process.env.TASKS_ENGINE_DIR;
  if (!engine) throw new Error('TASKS_ENGINE_DIR is not set');
  return execFileSync('nvim', ['--headless', '-u', 'NONE', '-l', join(engine, 'scripts', 'tasks.lua'), `--vault=${state().vault}`, ...args], {
    encoding: 'utf8',
  });
}

test('an agent that claims a task and finishes it is seen: the mark, the job in ai-desktop, and what it did', async ({ page }) => {
  test.slow();
  const { vault } = state();
  const slug = 'e2e-agentwork-a001';
  const id = `nvim-config/${slug}`;
  const file = join(vault, 'nvim-config', 'ROADMAP', 'tasks', `${slug}.md`);
  const by = 'ai-desktop:job-e2e-7';
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `---\ntitle: Agentwork a001\nstatus: open\nkind: task\ncreated: 2026-11-18\nupdated: 2026-11-18\n---\n\nA task an agent works on.\n`);
  const ai = await aiDesktopDouble(() => ({ status: 404, body: {} }));
  try {
    await pair(page);
    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Agentwork');
    const row = page.locator('button.row', { hasText: 'Agentwork a001' });
    await expect(row).toHaveCount(1);

    // The agent claims it under its own name: the list marks it "agent", the page says so on its own.
    engineCli('claim', id, `--by=${by}`, '--for=2h');
    await expect(row.locator('[data-agent="job-e2e-7"]')).toHaveText(/agent/, { timeout: 15_000 });
    await expect(page.getByText('Agent job-e2e-7 works on Agentwork a001.')).toBeVisible({ timeout: 15_000 });
    // The detail names the job and leads to its run in ai-desktop.
    await open(page, id);
    const claim = page.getByTestId('detail-claim');
    await expect(claim).toContainText(by);
    await expect(claim).toContainText(/until \d/);
    await expect(claim.getByRole('link', { name: 'Open the job in ai-desktop' })).toHaveAttribute('href', `http://127.0.0.1:${ai.port}/#job=job-e2e-7`);
    await expectAccessible(page, 'the claim of an agent in the detail');
    await closeFloat(page);

    // It finishes the task: the task leaves the list and the page says who finished it.
    engineCli('done', id, `--by=${by}`, '--no-next');
    await expect(page.getByText('Finished by agent job-e2e-7: Agentwork a001.')).toBeVisible({ timeout: 15_000 });
    await expect(row).toHaveCount(0);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    await ai.close();
    removeFile(file);
    removeFile(join(vault, '.claims', 'nvim-config', `${slug}.json`));
    for (const kind of ['TASKS', 'FEATURES', 'BUGS']) {
      const dir = join(vault, 'nvim-config', 'Backlog', kind);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) if (name.endsWith(`_${slug}.md`)) removeFile(join(dir, name));
    }
    await page.evaluate(() => localStorage.removeItem('tasks-desktop.filter'));
  }
});

test('a task goes to ai-desktop: the hub sends its file with the secret, the page says the job and keeps the mode', async ({ page }) => {
  const ai = await aiDesktopDouble((body) =>
    body['mode'] === 'run' ? { status: 201, body: { job_id: 'job-e2e-1', status: 'running', private: false } } : { status: 403, body: { error: { code: 'jobs_off', message: 'jobs are switched off' } } },
  );
  try {
    await pair(page);
    await showList(page);
    await open(page, 'lib.nvim/alpha');
    const button = page.locator('aside.detail').getByRole('button', { name: 'Hand to an agent ...' });
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Hand to an agent' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Only fill in/ })).toBeChecked();
    // An open task: only the hand-over, no choice of the kind.
    await expect(dialog.getByRole('combobox')).toHaveCount(0);
    await dialog.getByRole('radio', { name: 'Run at once' }).check();
    // Off by default: without it Windows only flashes ai-desktop in the task bar. On: a tab of the dashboard at the job.
    const dashboard = dialog.getByRole('checkbox', { name: 'Open the dashboard of ai-desktop afterwards' });
    await expect(dashboard).not.toBeChecked();
    await dashboard.check();
    const tab = page.context().waitForEvent('page');
    await dialog.getByRole('button', { name: 'Hand over', exact: true }).click();
    await expect(page.getByText('Handed to ai-desktop, the agent is working on it (job job-e2e-1).')).toBeVisible({ timeout: 15_000 });
    const opened = await tab;
    await expect.poll(() => opened.url()).toBe(`http://127.0.0.1:${ai.port}/#job=job-e2e-1`);
    await opened.close();
    await expect(dialog).toBeHidden();
    const jobs = ai.seen.filter((r) => r.path === '/jobs');
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    expect(job.headers['authorization']).toBe(`Bearer ${ai.secret}`);
    expect(job.headers['origin']).toBeUndefined();
    expect(job.body).toMatchObject({ source: 'tasks-desktop', task_id: 'lib.nvim/alpha', area: 'lib.nvim', mode: 'run', kind: 'handoff' });
    expect(String(job.body['markdown'])).toContain('The body of alpha.');
    // The health was asked first, without the secret.
    expect(ai.seen[0]?.path).toBe('/health');
    expect(ai.seen[0]?.headers['authorization']).toBeUndefined();

    // The mode chosen last comes back; a refusal of ai-desktop is said in its words and the dialog stays.
    await button.click();
    await expect(dialog.getByRole('radio', { name: 'Run at once' })).toBeChecked();
    await expect(dashboard).toBeChecked();
    await dashboard.uncheck();
    await dialog.getByRole('radio', { name: /Only fill in/ }).check();
    await dialog.getByRole('button', { name: 'Hand over', exact: true }).click();
    await expect(page.getByText(/Not handed over: ai-desktop refused the task \(403\): jobs are switched off/)).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  } finally {
    await ai.close();
    await page.evaluate(() => {
      localStorage.removeItem('tasks-desktop.agent-mode');
      localStorage.removeItem('tasks-desktop.agent-dashboard');
    });
  }
  // The one refusal the test asked for (ai-desktop said 403, the hub answered 502) is the browser's only complaint.
  expect(consoleProblems.get(page)).toEqual(['error: Failed to load resource: the server responded with a status of 502 (Bad Gateway)']);
});

test('"Suggest fields" fills the new-task form from a text; asks before the text leaves the machine; creates nothing', async ({ page }) => {
  let ran = false;
  const ai = await aiDesktopDouble((_, path) => {
    if (path === '/jobs') return { status: 201, body: { job_id: '0123456789abcdef', status: 'needs_confirmation', private: true } };
    if (path === '/jobs/0123456789abcdef/run') {
      ran = true;
      return { status: 200, body: { id: '0123456789abcdef', status: 'running' } };
    }
    if (path === '/jobs/0123456789abcdef') {
      return ran
        ? {
            status: 200,
            body: {
              id: '0123456789abcdef',
              // As ai-desktop names a job: the hub acts only on a draft it sent.
              source: 'tasks-desktop',
              kind: 'draft-task',
              status: 'done',
              output: 'the whole answer',
              draft: {
                schema: 'tasks-draft/1',
                title: 'Blauer Knopf im Formular',
                area: 'lib.nvim',
                kind: 'bug',
                prio: 2,
                tags: [],
                acceptance: ['Der Knopf ist blau'],
                dropped: ['plan: nowhere'],
              },
            },
          }
        : { status: 200, body: { id: '0123456789abcdef', source: 'tasks-desktop', kind: 'draft-task', status: 'needs_confirmation' } };
    }
    return { status: 404, body: { error: { message: 'no such route' } } };
  });
  try {
    await pair(page);
    await showList(page);
    await closeFloat(page);
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(async () => {
      if (!(await dialog.isVisible())) await page.keyboard.press('c');
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await dialog.getByRole('button', { name: 'Suggest fields ...' }).click();
    await dialog.getByLabel('Your text (a note, a piece of a mail, a thought)').fill('Der Knopf im Formular soll blau sein.');
    await dialog.getByRole('button', { name: 'Suggest', exact: true }).click();
    // The area is not chosen yet: the text is private, and the model of the double is not local.
    await expect(dialog.getByText(/the text counts as private/)).toBeVisible({ timeout: 15_000 });
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(dialog.getByLabel('Title')).toHaveValue('Blauer Knopf im Formular', { timeout: 15_000 });
    await expect(dialog.getByText(/Left out \(not values of this vault\): plan: nowhere/)).toBeVisible();
    await expect(dialog.getByLabel('Kind')).toHaveValue('bug');
    await expect(dialog.getByLabel('Priority')).toHaveValue('2');
    const jobs = ai.seen.filter((r) => r.path === '/jobs');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.body).toMatchObject({ kind: 'draft-task', mode: 'run', area: '', private: true, markdown: 'Der Knopf im Formular soll blau sein.' });
    expect((jobs[0]!.body['choices'] as { areas: string[] }).areas).toContain('lib.nvim');
    const run = ai.seen.find((r) => r.path === '/jobs/0123456789abcdef/run');
    expect(run?.headers['authorization']).toBe(`Bearer ${ai.secret}`);
    expect(run?.body).toEqual({ confirm_private: true });
    // Nothing was created: the form is still open; Cancel drops it.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ai.close();
  }
});

test('"Split into tasks": the plan and its tasks go to ai-desktop, only the ticked drafts are made, a new phase only after its yes', async ({ page }) => {
  test.slow();
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const plan = `split-e2e-${tag}`;
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP');
  const planFile = join(dir, 'plans', `${plan}.md`);
  const member = join(dir, 'tasks', `${plan}-member.md`);
  writeFileSync(planFile, `---\ntitle: Split ${tag}\nstatus: doing\nareas: [lib.nvim]\nphase_order: [build]\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nThe definition of done of ${tag}.\n`);
  writeFileSync(member, `---\ntitle: Member ${tag}\nstatus: open\nkind: task\nplan: lib.nvim/${plan}\nphase: build\n---\n\nText.\n`);
  const drafts = {
    phases: [
      { name: 'build', new: false },
      { name: 'polish', new: true },
    ],
    tasks: [
      { title: `Built ${tag}`, area: 'lib.nvim', kind: 'task', prio: 2, effort: 'S', value: 3, phase: 'build', summary: 'It is built.', acceptance: ['it runs'] },
      { title: `Polished ${tag}`, area: 'lib.nvim', kind: 'task', phase: 'polish', after: ['#1'] },
      { title: `Broken ${tag}`, area: 'lib.nvim', prio: 1.5 },
    ],
  };
  const ai = await aiDesktopDouble((_, path) => {
    if (path === '/jobs') return { status: 201, body: { job_id: '0123456789abcdef', status: 'running', private: false } };
    // The hub shows only a split it sent itself (`own_job`): ai-desktop names the source and kind of every job.
    if (path === '/jobs/0123456789abcdef') {
      return {
        status: 200,
        body: { id: '0123456789abcdef', source: 'tasks-desktop', kind: 'split-plan', status: 'done', output: `Read it.\n<!-- split:begin -->\n${JSON.stringify(drafts)}\n<!-- split:end -->` },
      };
    }
    return { status: 404, body: { error: { message: 'no such route' } } };
  });
  const tasksDir = join(dir, 'tasks');
  const made = (): string[] =>
    readdirSync(tasksDir).filter((f) => f !== `${plan}-member.md` && readFileSync(join(tasksDir, f), 'utf8').includes(`plan: lib.nvim/${plan}`));
  try {
    await pair(page);
    await chooseView(page, 'View', 'Plan');
    const select = page.getByRole('combobox', { name: 'Plan' });
    await expect(select.locator(`option[value="lib.nvim/${plan}"]`)).toBeAttached({ timeout: 15_000 });
    await select.selectOption(`lib.nvim/${plan}`);
    await page.getByRole('button', { name: 'Split into tasks …' }).click();
    const dialog = page.getByRole('dialog', { name: 'Split into tasks' });
    await expect(dialog.getByText(`Built ${tag}`)).toBeVisible({ timeout: 15_000 });
    const job = ai.seen.find((r) => r.path === '/jobs');
    expect(job?.body).toMatchObject({ kind: 'split-plan', mode: 'run', task_id: `lib.nvim/${plan}`, area: 'lib.nvim' });
    expect(String(job?.body['markdown'])).toContain(`The definition of done of ${tag}.`);
    expect(String(job?.body['markdown'])).toContain(`## Tasks of this plan\n\n- lib.nvim/${plan}-member (open, phase build): Member ${tag}`);
    // Nothing ticked at first; the broken draft cannot be ticked.
    const boxes = dialog.getByRole('checkbox');
    await expect(boxes).toHaveCount(3);
    for (const i of [0, 1, 2]) await expect(boxes.nth(i)).not.toBeChecked();
    await expect(boxes.nth(2)).toBeDisabled();
    await expect(dialog.getByText('Cannot be created: prio is not a whole number')).toBeVisible();
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await dialog.getByRole('button', { name: 'Create the ticked (2)' }).click();
    await expect(dialog.getByText(`Create 2 task(s) in the plan lib.nvim/${plan}?`)).toBeVisible();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    // The new phase asks on its own; without it its draft is refused, the other is made.
    await expect(dialog.getByText(/name phase\(s\) the plan .* does not have: polish/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Without them' }).click();
    await expect(dialog.getByText(/^Created as lib\.nvim\//)).toBeVisible({ timeout: WRITE_BUDGET });
    await expect(dialog.getByText('Not created: its phase polish is not in the plan')).toBeVisible();
    expect(made()).toHaveLength(1);
    const text = readFileSync(join(tasksDir, made()[0]!), 'utf8');
    expect(text).toMatch(/^phase: build$/m);
    expect(text).toContain('- [ ] it runs');
    expect(readFileSync(planFile, 'utf8')).toMatch(/^phase_order: \[build\]$/m);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ai.close();
    for (const f of made()) removeFile(join(tasksDir, f));
    removeFile(member);
    removeFile(planFile);
  }
});

test('questions for a learning path: the text is shown before it goes, and a ticked proposal opens no section of the file', async ({ page }) => {
  const tag = Date.now().toString(36);
  const slug = `questions-e2e-${tag}`;
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  const file = join(dir, `${slug}.md`);
  const tail = '## Level\n\n- Ganzer Pfad: Kino\n\n## Notizen\n\nNOT-FOR-A-MODEL\n';
  const head = `---\ntitle: Questions ${tag}\nstatus: doing\nareas: [lib.nvim]\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nTo know it.\n\n## Lernpunkte\n\n- [ ] First of ${tag} {#first}\n\n## Selbstcheck\n\n1. Why ${tag}?\n`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${head}\n${tail}`);
  const questions = [{ question: `## Level <b>${tag}</b>?`, point: '1' }, { question: `Not taken ${tag}?` }];
  const ai = await aiDesktopDouble((_, path) => {
    if (path === '/jobs') return { status: 201, body: { job_id: '0123456789abcdef', status: 'running', private: true } };
    if (path === '/jobs/0123456789abcdef') {
      return {
        status: 200,
        body: { id: '0123456789abcdef', source: 'tasks-desktop', kind: 'path-questions', status: 'done', draft: { schema: 'tasks-path-questions/1', questions, dropped: [] } },
      };
    }
    return { status: 404, body: { error: { message: 'no such route' } } };
  });
  try {
    await pair(page);
    await page.goto('/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    await page.getByRole('button', { name: 'Suggest questions …' }).click();
    const text = page.getByRole('region', { name: 'Text for ai-desktop' });
    await expect(text).toContainText(`First of ${tag}`);
    await expect(text).toContainText(`Why ${tag}?`);
    await expect(text).not.toContainText('NOT-FOR-A-MODEL');
    expect(ai.seen.filter((r) => r.path === '/jobs')).toHaveLength(0);
    await expectAccessible(page, 'the text of a path before it goes to ai-desktop');
    const shown = await text.textContent();
    await page.getByRole('button', { name: 'Suggest up to 11 questions' }).click();
    const boxes = page.locator('[data-path-questions]').getByRole('checkbox');
    await expect(boxes).toHaveCount(2, { timeout: 15_000 });
    const job = ai.seen.find((r) => r.path === '/jobs');
    expect(job?.body).toMatchObject({ kind: 'path-questions', mode: 'run', task_id: `lib.nvim/${slug}`, area: 'lib.nvim', markdown: shown });
    await boxes.nth(0).check();
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page, `the proposed questions of a path, ${colorScheme}`);
    }
    await page.getByRole('button', { name: 'Take the ticked ones (1)' }).click();
    // One line below the last question; everything around it is as it was.
    await expect.poll(() => readFileSync(file, 'utf8').replace(/^updated: .*$/m, 'updated: 2026-01-01'), { timeout: WRITE_BUDGET }).toBe(`${head}2. Level <b>${tag}</b>?\n\n${tail}`);
  } finally {
    await ai.close();
    removeFile(file);
  }
});

test('XP and rewards for a learning path: the values come filled in and unticked, and the ticked ones are written at once', async ({ page }) => {
  const tag = Date.now().toString(36);
  const slug = `xp-e2e-${tag}`;
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  const file = join(dir, `${slug}.md`);
  const body = (one: string, two: string, reward: string) =>
    `---\ntitle: Worth ${tag}\nstatus: doing\nareas: [lib.nvim]\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nTo know it.\n\n## Lernpunkte\n\n- [ ] First of ${tag}${one} {#first}\n- [ ] Second of ${tag}${two}\n\n## Level\n\n- [ ] 10 XP${reward}\n`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, body('', '', ''));
  const draft = {
    schema: 'tasks-path-xp/1',
    points: [
      { point: '1', xp: 15, why: `Short <b>${tag}</b>.` },
      { point: '2', xp: 20 },
    ],
    rewards: [{ level: '1', reward: `Ice ${tag}` }],
    dropped: [],
  };
  const ai = await aiDesktopDouble((_, path) => {
    if (path === '/jobs') return { status: 201, body: { job_id: '0123456789abcdef', status: 'running', private: true } };
    if (path === '/jobs/0123456789abcdef') return { status: 200, body: { id: '0123456789abcdef', source: 'tasks-desktop', kind: 'path-xp', status: 'done', draft } };
    return { status: 404, body: { error: { message: 'no such route' } } };
  });
  const text = () => readFileSync(file, 'utf8').replace(/^updated: .*$/m, 'updated: 2026-01-01');
  try {
    await pair(page);
    await page.goto('/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    await page.getByRole('button', { name: 'Suggest XP and rewards …' }).click();
    const shown = await page.getByRole('region', { name: 'Text for ai-desktop' }).textContent();
    expect(shown).toContain(`1. First of ${tag}`);
    expect(ai.seen.filter((r) => r.path === '/jobs')).toHaveLength(0);
    await page.getByRole('button', { name: 'Suggest XP and rewards', exact: true }).click();
    const form = page.locator('[data-path-xp]');
    await expect(form.getByRole('checkbox')).toHaveCount(3, { timeout: 15_000 });
    expect(ai.seen.find((r) => r.path === '/jobs')?.body).toMatchObject({ kind: 'path-xp', mode: 'run', markdown: shown, choices: { points: ['1', '2'], levels: ['1'] } });
    await expect(form.getByRole('checkbox', { checked: true })).toHaveCount(0);
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page, `the proposed XP of a path, ${colorScheme}`);
    }
    await form.getByRole('button', { name: 'Tick all' }).click();
    await form.getByRole('textbox', { name: `XP for Second of ${tag}` }).fill('25');
    await form.getByRole('button', { name: 'Take the ticked ones (3)' }).click();
    // The engine writes the reward with the word of the vault's language (`Belohnung:` or `Reward:`).
    await expect
      .poll(() => text().replace(/ · (Belohnung|Reward): /, ' · R: '), { timeout: WRITE_BUDGET })
      .toBe(body(' {xp=15}', ' {xp=25}', ` · R: Ice ${tag}`));
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(text, { timeout: WRITE_BUDGET }).toBe(body('', '', ''));
  } finally {
    await ai.close();
    removeFile(file);
  }
});

test('a hand-over ends with a summary: it comes back as a proposal and is written into the task only after Adopt', async ({ page }) => {
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'alpha.md');
  const original = readFileSync(file, 'utf8');
  const markdown = ['## Getan', '- the button is blue', '', '## Commits', 'lib.nvim@abc1234', '', '## Prüfungen', 'ci commit CLEAN', '', '## Offen', '- docs'].join('\n');
  let asked = 0;
  const ai = await aiDesktopDouble((_, path) => {
    if (path === '/jobs') return { status: 201, body: { job_id: '0123456789abcdef', status: 'running', private: false } };
    if (path === '/jobs/0123456789abcdef') {
      asked += 1;
      return {
        status: 200,
        body:
          asked < 2
            ? { id: '0123456789abcdef', status: 'running' }
            : {
                id: '0123456789abcdef',
                status: 'done',
                output: 'the whole run, never shown',
                summary: { schema: 'handoff-summary/1', job_id: '0123456789abcdef', date: '2026-11-23', markdown },
              },
      };
    }
    return { status: 404, body: { error: { message: 'no such route' } } };
  });
  try {
    await pair(page);
    await showList(page);
    await open(page, 'lib.nvim/alpha');
    await page.locator('aside.detail').getByRole('button', { name: 'Hand to an agent ...' }).click();
    const dialog = page.getByRole('dialog', { name: 'Hand to an agent' });
    await dialog.getByRole('radio', { name: 'Run at once' }).check();
    await dialog.getByRole('button', { name: 'Hand over', exact: true }).click();
    const answer = page.getByRole('dialog', { name: 'Summary of the hand-over' });
    await expect(answer.getByTestId('answer-body')).toContainText('the button is blue', { timeout: 30_000 });
    await expect(answer).toContainText('nothing is written until you adopt it');
    await expect(answer).not.toContainText('never shown');
    // Shown only: the task file is as it was.
    expect(readFileSync(file, 'utf8')).toBe(original);

    await answer.getByRole('button', { name: 'Adopt', exact: true }).click();
    await expect(answer).toContainText('Adopted into the task');
    const written = readFileSync(file, 'utf8');
    expect(written).toContain('\n## Agent-Verlauf (Job 0123456789abcdef, 2026-11-23)\n');
    expect(written).toContain('### Getan\n');
    expect(written).toContain('- the button is blue');
    expect(written).toContain('The body of alpha.');
    await answer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(answer).toBeHidden();
  } finally {
    await ai.close();
    writeFileSync(file, original);
  }
});

test('a finished task is checked against its acceptance: the review comes back as a proposal, adopt writes it into the Backlog file', async ({
  page,
}) => {
  const file = join(state().vault, 'lib.nvim', 'Backlog', 'TASKS', '2025-12-30_shipped-bug.md');
  const original = readFileSync(file, 'utf8');
  let asked = 0;
  const ai = await aiDesktopDouble((_, path) => {
    if (path === '/jobs') return { status: 201, body: { job_id: '0123456789abcdef', status: 'running', private: false } };
    if (path === '/jobs/0123456789abcdef') {
      asked += 1;
      return asked < 2
        ? { status: 200, body: { id: '0123456789abcdef', status: 'running' } }
        : {
            status: 200,
            body: {
              id: '0123456789abcdef',
              status: 'done',
              output: [
                'I read the diff.',
                '<!-- review:begin -->',
                '## Prüfung',
                '',
                '- [x] fixed — erfüllt: lib.nvim@def5678',
                '- [ ] tested — offen: no test',
                '',
                '### Folgetask (Vorschlag)',
                '',
                '- title: Test the fix',
                '- summary: A spec that fails without the fix.',
                '<!-- review:end -->',
              ].join('\n'),
            },
          };
    }
    return { status: 404, body: { error: { message: 'no such route' } } };
  });
  try {
    await watchViolations(page);
    await pair(page);
    await showList(page);
    await page.getByText('More filters', { exact: false }).first().click();
    await page.getByLabel('Show finished tasks under the list').check();
    const finished = page.getByRole('region', { name: 'Finished' });
    await finished.getByLabel('Period').selectOption('all');
    await finished.getByRole('button', { name: /Shipped bug/ }).click();
    const shipped = page.getByRole('dialog', { name: 'Finished task' });
    await shipped.getByRole('button', { name: 'Check against the acceptance ...' }).click();
    const answer = page.getByRole('dialog', { name: 'Review against the acceptance' });
    await expect(answer.getByTestId('answer-body')).toContainText('tested — offen: no test', { timeout: 15_000 });
    await expect(answer).toContainText('Proposed follow-up task: Test the fix');
    expect(await violations(page)).toEqual([]);
    // The finished file went, as it is in the Backlog, to run at once; nothing is written yet.
    const job = ai.seen.find((r) => r.path === '/jobs')!;
    expect(job.body).toMatchObject({ kind: 'review-done', mode: 'run', task_id: 'lib.nvim/shipped-bug' });
    expect(String(job.body['markdown'])).toContain('done_in: lib.nvim@def5678');
    expect(readFileSync(file, 'utf8')).toBe(original);

    await answer.getByRole('button', { name: 'Adopt', exact: true }).click();
    await expect(answer).toContainText('Adopted into the task');
    const written = readFileSync(file, 'utf8');
    expect(written).toContain('\n## Prüfung\n\n- [x] fixed — erfüllt: lib.nvim@def5678\n');
    expect(written).toContain('Fixed.');
    expect(written).toContain('status: done');
    // The follow-up only on its own click, as an open task of the area.
    await answer.getByRole('button', { name: 'Create the follow-up task' }).click();
    await expect(answer).toContainText('Created lib.nvim/test-the-fix.');
    await answer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(answer).toBeHidden();
  } finally {
    await ai.close();
    writeFileSync(file, original);
    removeFile(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'test-the-fix.md'));
  }
});

test('a task that waits for a decision is prepared by an agent: proposal and questions on adopt, the status stays', async ({
  page,
}) => {
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'gamma.md');
  const original = readFileSync(file, 'utf8');
  let asked = 0;
  const ai = await aiDesktopDouble((_, path) => {
    if (path === '/jobs') return { status: 201, body: { job_id: 'fedcba9876543210', status: 'running', private: false } };
    if (path === '/jobs/fedcba9876543210') {
      asked += 1;
      return asked < 2
        ? { status: 200, body: { id: 'fedcba9876543210', status: 'running' } }
        : {
            status: 200,
            body: {
              id: 'fedcba9876543210',
              status: 'done',
              output: [
                '<!-- decision:begin -->',
                '## Vorschlag',
                '',
                '### Optionen',
                '',
                '1. Keep it',
                '2. Drop it',
                '',
                '### Empfehlung',
                '',
                'Keep it: nothing depends on dropping it.',
                '',
                '## Offene Fragen',
                '',
                '### Keep gamma? [q1]',
                '',
                '- [ ] Keep it (empfohlen)',
                '- [ ] Drop it',
                '<!-- decision:end -->',
              ].join('\n'),
            },
          };
    }
    return { status: 404, body: { error: { message: 'no such route' } } };
  });
  try {
    await watchViolations(page);
    await pair(page);
    await showList(page);
    await open(page, 'lib.nvim/gamma');
    await page.locator('aside.detail').getByRole('button', { name: 'Prepare the decision ...' }).click();
    const answer = page.getByRole('dialog', { name: 'Prepared decision' });
    await expect(answer.getByTestId('answer-body')).toContainText('Keep gamma?', { timeout: 15_000 });
    expect(await violations(page)).toEqual([]);
    const job = ai.seen.find((r) => r.path === '/jobs')!;
    expect(job.body).toMatchObject({ kind: 'prepare-decision', mode: 'run', task_id: 'lib.nvim/gamma' });
    expect(readFileSync(file, 'utf8')).toBe(original);

    await answer.getByRole('button', { name: 'Adopt', exact: true }).click();
    await expect(answer).toContainText('Adopted into the task');
    const written = readFileSync(file, 'utf8');
    expect(written).toContain('\n## Vorschlag\n\n### Optionen\n');
    expect(written).toContain('\n## Offene Fragen\n\n### Keep gamma? [q1]\n');
    expect(written).toContain('status: decision');
    expect(written).toContain('A summary line for gamma.');
    await answer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(answer).toBeHidden();
    // The questions of the task offer its options now; the person decides there.
    const question = page.locator('aside.detail').getByRole('region', { name: /Keep gamma\?/ });
    await expect(question).toContainText('Keep it', { timeout: 15_000 });
    await expect(question).toContainText('Drop it');
  } finally {
    await ai.close();
    writeFileSync(file, original);
  }
});

test('the switch "Show AI functions" off: no AI place in the task, kept over a reload', async ({ page }) => {
  await page.route('**/api/tasks/ai_desktop', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"installed":true,"running":true}' }),
  );
  await pair(page);
  await showList(page);
  try {
    await open(page, 'lib.nvim/alpha');
    const place = page.locator('aside.detail [data-testid="ai-actions"]');
    await expect(place).toHaveCount(1);
    // The float of the task holds the page: the menu bar is reached after it is closed.
    await closeFloat(page);
    await expect(await optionSwitch(page, 'Show AI functions')).toBeChecked();
    await closeOptions(page);
    await toggleOption(page, 'Show AI functions');
    await open(page, 'lib.nvim/alpha');
    await expect(place).toHaveCount(0);
    await closeFloat(page);
    await page.reload();
    await showList(page);
    await open(page, 'lib.nvim/alpha');
    await expect(page.locator('aside.detail [data-testid="ai-actions"]')).toHaveCount(0);
    await closeFloat(page);
    await expect(await optionSwitch(page, 'Show AI functions')).not.toBeChecked();
    await closeOptions(page);
  } finally {
    await page.evaluate(() => localStorage.removeItem('tasks-desktop.ai'));
  }
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the Options menu keeps the hub running in the background: the real route writes keep_running into the settings', async ({ page }) => {
  const settings = join(state().config, 'config.json');
  const written = (): unknown => (JSON.parse(readFileSync(settings, 'utf8')) as Record<string, unknown>)['keep_running'];
  await pair(page);
  await showList(page);
  try {
    const entry = await optionSwitch(page, 'Keep the hub running in the background');
    await expect(entry).not.toBeChecked();
    await expectAccessible(page, 'the Options dialog with the switch to keep running');
    await entry.click();
    await closeOptions(page);
    await expect(page.getByRole('status').getByText('The hub now keeps running without a page.')).toBeVisible();
    expect(written()).toBe(true);
    const again = await optionSwitch(page, 'Keep the hub running in the background');
    await expect(again).toBeChecked();
    await again.click();
    await closeOptions(page);
    await expect(page.getByRole('status').getByText('The hub now ends 10 minutes after the last page closed.')).toBeVisible();
    expect(written()).toBeUndefined();
  } finally {
    // The hub of the tests is shared: the order never outlives this test.
    const doc = JSON.parse(readFileSync(settings, 'utf8')) as Record<string, unknown>;
    if ('keep_running' in doc) {
      delete doc['keep_running'];
      writeFileSync(settings, JSON.stringify(doc));
    }
  }
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a file the hub refuses is refused in words: a picture that is none, and nothing is attached', async ({ page }) => {
  const slug = `refused-upload-e2e-${Date.now().toString(36)}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Refused upload e2e\nstatus: open\nkind: task\n---\n\nNo file comes to this one.\n`);
  await pair(page);
  await showList(page);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Refused upload e2e');
  await page.locator('button.row', { hasText: 'Refused upload e2e' }).click();
  const float = taskFloat(page);
  await expect(float).toBeVisible();

  // A page named like a picture: the hub reads the start of the file, not the name.
  await float.locator('[data-file-picker]').setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('<script>alert(1)</script>') });
  await expect(page.getByText('The hub takes no file of this type here, or its content is not what its name says: nothing was attached.')).toBeVisible({ timeout: WRITE_BUDGET });
  expect(existsSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', slug))).toBe(false);
  expect(existsSync(file)).toBe(true);
});

test('a file from this computer is attached to a task: a plain task becomes a folder, and the link is offered', async ({ page }) => {
  const slug = `upload-e2e-${Date.now().toString(36)}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Upload e2e\nstatus: open\nkind: task\n---\n\nA file comes to this one.\n`);
  await pair(page);
  await showList(page);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Upload e2e');
  await page.locator('button.row', { hasText: 'Upload e2e' }).click();
  const float = taskFloat(page);
  await expect(float).toBeVisible();

  // Over the limit of an ordinary request, with a name that needs cleaning.
  const body = Buffer.alloc(2 * 1024 * 1024, 'x');
  await float.locator('[data-file-picker]').setInputFiles({ name: 'My Report (1).pdf', mimeType: 'application/pdf', buffer: body });
  await expect(float.locator('.attached input')).toHaveValue(/assets\/My-Report--1-\.pdf/, { timeout: WRITE_BUDGET });
  const asset = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', slug, 'assets', 'My-Report--1-.pdf');
  expect(statSync(asset).size).toBe(body.length);
  expect(existsSync(file)).toBe(false);

  // Dropped on the card, with the same name: what is there stays, and the new one gets a counter.
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['second'], 'My Report (1).pdf', { type: 'application/pdf' }));
    return data;
  });
  await float.locator('aside.detail').dispatchEvent('dragover', { dataTransfer: transfer });
  await expect(float.locator('aside.detail')).toHaveClass(/dropping/);
  await float.locator('aside.detail').dispatchEvent('drop', { dataTransfer: transfer });
  await expect(float.locator('.attached input')).toHaveValue(/My-Report--1--2\.pdf/, { timeout: WRITE_BUDGET });
  await expect(float.locator('aside.detail')).not.toHaveClass(/dropping/);
  expect(statSync(asset).size).toBe(body.length);
  await expectAccessible(page, 'the detail with an attached file');
  expect(consoleProblems.get(page)).toEqual([]);
});

test('text, a picture, a sound and a video are attached by their content, and a program is refused in words', async ({ page }) => {
  const slug = `upload-kinds-e2e-${Date.now().toString(36)}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: Upload kinds e2e\nstatus: open\nkind: task\n---\n\nFiles of every kind come here.\n`);
  await pair(page);
  await showList(page);
  await page.getByRole('searchbox', { name: /search/i }).first().fill('Upload kinds e2e');
  await page.locator('button.row', { hasText: 'Upload kinds e2e' }).click();
  const float = taskFloat(page);
  await expect(float).toBeVisible();

  // The start of each file is what the hub reads: a real header, not only a name.
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4d90000000049454e44ae426082',
    'hex',
  );
  const m4a = Buffer.concat([Buffer.from('00000020667479704d344120000000004d34412069736f6d', 'hex'), Buffer.alloc(64)]);
  const webm = Buffer.concat([Buffer.from('1a45dfa39f4286810142f7810142f2810442f381084282847765626d', 'hex'), Buffer.alloc(64)]);
  const kinds = [
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('plain words\n') },
    { name: 'dot.png', mimeType: 'image/png', buffer: png },
    { name: 'memo.m4a', mimeType: 'audio/mp4', buffer: m4a },
    { name: 'clip.webm', mimeType: 'video/webm', buffer: webm },
  ];
  const folder = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', slug);
  const found = (name: string): string[] =>
    existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((p) => p.replace(/\\/g, '/').endsWith(`/${name}`)) : [];
  for (const kind of kinds) {
    await float.locator('[data-file-picker]').setInputFiles(kind);
    await expect(page.getByText('The file is attached: ').filter({ hasText: `/${kind.name}` })).toBeVisible({ timeout: WRITE_BUDGET });
    await expect.poll(() => found(kind.name), { timeout: WRITE_BUDGET, message: JSON.stringify(existsSync(folder) ? readdirSync(folder, { recursive: true }) : []) }).toHaveLength(1);
    expect(statSync(join(folder, found(kind.name)[0]!)).size).toBe(kind.buffer.length);
  }

  // A program is not taken: the page says so in words, not as a code of a failed write.
  await float.locator('[data-file-picker]').setInputFiles({
    name: 'tool.exe',
    mimeType: 'application/octet-stream',
    buffer: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(126)]),
  });
  await expect(page.getByText('The hub takes no file of this type here, or its content is not what its name says: nothing was attached.')).toBeVisible({ timeout: WRITE_BUDGET });
  await expect(page.getByText(/write\.failed/)).toHaveCount(0);
  expect(found('tool.exe')).toEqual([]);
  // The refusal is the hub's answer 415, which the browser logs as a failed resource: that one line is expected.
  expect((consoleProblems.get(page) ?? []).filter((line) => !line.includes('status of 415'))).toEqual([]);
});

test('the test sheet of a task runs from the acceptance view, and says how it ended', async ({ page }) => {
  // No real run: a sheet of a fixture must not start testing.nvim on this machine.
  const posted: unknown[] = [];
  let looks = 0;
  await page.route('**/api/tasks/sheet_run', async (route) => {
    const json = (doc: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(doc) });
    if (route.request().method() === 'POST') {
      posted.push(route.request().postDataJSON());
      return json({ state: 'running', id: (posted[0] as { id: string }).id });
    }
    looks += 1;
    const id = (posted[0] as { id: string }).id;
    return json(looks < 2 ? { state: 'running', id } : { state: 'done', id, code: 1, lines: ['sheet abnahme.sheet: fail at step 2'] });
  });
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('a');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Acceptance');
  const task = page.locator('article.task').first();
  const button = task.getByRole('button', { name: 'Run the test sheet' });
  await button.click();
  await expect(task.locator('.run')).toContainText('The test sheet is running');
  await expect(button).toBeDisabled();
  await expect(task.locator('.run')).toContainText('The test sheet ran red.', { timeout: 10_000 });
  await expect(task.locator('.run pre')).toContainText('fail at step 2');
  await expect(button).toBeEnabled();
  expect(posted).toEqual([{ id: await task.getAttribute('data-task') }]);
  await expectAccessible(page, 'a test sheet that ran');
  expect(consoleProblems.get(page)).toEqual([]);
});

test('an entry of the legend narrows the statistics and the view stays; a second click and the reset take it away', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistics: Overview');
  await page.getByRole('group', { name: 'Cut up by' }).getByRole('button', { name: 'Priority' }).click();
  const open = page.locator('button.figure[data-figure="open"] .n');
  await expect(open).toHaveText(/^\d+$/);
  const all = Number(await open.textContent());
  const entries = page.locator('ul.legend button.entry');
  await expect(entries.nth(1)).toBeVisible();
  const first = entries.nth(0);
  const second = entries.nth(1);
  const n = async (entry: Locator) => Number(await entry.locator('.muted').textContent());
  const [one, two] = [await n(first), await n(second)];

  // By the keyboard: the entry is in the tab order, its name says what it does. The view stays, only its tasks count.
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistics: Overview');
  await expect(open).toHaveText(String(one));
  expect(await first.getAttribute('aria-label')).toMatch(/count only these/);
  // The others stay in the legend, to be added.
  await expect(second).toHaveAttribute('aria-pressed', 'false');
  await second.click();
  await expect(open).toHaveText(String(one + two));
  await expectAccessible(page, 'statistics narrowed by the legend');

  // A second click takes it away, and the reset takes the rest away.
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'false');
  await expect(open).toHaveText(String(one));
  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(open).toHaveText(String(all));
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => localStorage.removeItem('tasks-desktop.stats'));
  expect(consoleProblems.get(page)).toEqual([]);
});

test('the statistics count the open tasks per area, cut up by a field, and a number opens its tasks in the list', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistics: Overview');
  const table = page.getByRole('table', { name: 'The numbers per area' });
  await expect(table).toBeVisible();
  await expectAccessible(page, 'statistics');
  // The headline "open" is the sum of the table: every task is in one row.
  const open = page.locator('button.figure[data-figure="open"] .n');
  await expect(open).toHaveText(/^\d+$/);
  const total = table.locator('tfoot td').first();
  await expect(total).toHaveText((await open.textContent()) ?? '');
  // The effort is the engine's figure for the tasks the filter keeps, with the range of the sizes.
  const effort = page.locator('[data-figure="effort"]');
  await expect(effort.locator('.n')).toHaveText(/^[\d.,]+ d$/);
  await expect(effort).toContainText(/[\d.,]+ to [\d.,]+ d/);
  // A field cuts the areas up; the choice is pressed and outlives a reload.
  const kind = page.getByRole('group', { name: 'Cut up by' }).getByRole('button', { name: 'Kind' });
  await kind.click();
  await expect(kind).toHaveAttribute('aria-pressed', 'true');
  await expect(table.locator('thead th').nth(2)).not.toHaveText('doing');
  await page.reload();
  await expect(page.getByRole('group', { name: 'Cut up by' }).getByRole('button', { name: 'Kind' })).toHaveAttribute('aria-pressed', 'true');
  // The total of an area opens the list with that area chosen, and the list shows only its tasks.
  await page.getByRole('button', { name: /^lib\.nvim: \d+ open tasks - show in the list$/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('List');
  await expect(page.locator('button.row').first()).toBeVisible();
  const filter = JSON.parse((await vaultPref(page, 'filter')) ?? '{}');
  expect(filter.areas).toEqual(['lib.nvim']);
  // A cell sets the field too.
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  await page.getByRole('button', { name: /^lib\.nvim, [^:]+: \d+ - show in the list$/ }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('List');
  const cell = JSON.parse((await vaultPref(page, 'filter')) ?? '{}');
  expect(cell.areas).toEqual(['lib.nvim']);
  expect(cell.fields.kind).toHaveLength(1);
  await page.evaluate(() => localStorage.removeItem('tasks-desktop.stats'));
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a project: its page with goal, rollup, own tasks and the plans by stage, the trail of a plan, and a plan moved to another stage and back', async ({
  page,
}) => {
  const { vault } = state();
  // A project of its own (unique names: the tests share the vault), two plans in it and a task of the project itself.
  const files = [
    [join(vault, 'ALL', 'ROADMAP', 'projects', 'e2e-projekt-p001.md'), `---\ntitle: Projekt p001\nstatus: doing\nareas: [ALL]\nphase_order: [basis, gruppe-a]\ncreated: 2026-11-07\nupdated: 2026-11-07\n---\n\nA project of the browser test.\n`],
    [join(vault, 'nvim-config', 'ROADMAP', 'plans', 'e2e-projplan-a001.md'), `---\ntitle: Projplan a001\nstatus: doing\nareas: [nvim-config]\nproject: ALL/e2e-projekt-p001\nphase: basis\nphase_order: []\ncreated: 2026-11-07\nupdated: 2026-11-07\n---\n\nFirst plan.\n`],
    [join(vault, 'nvim-config', 'ROADMAP', 'plans', 'e2e-projplan-b001.md'), `---\ntitle: Projplan b001\nstatus: planning\nareas: [nvim-config]\nproject: ALL/e2e-projekt-p001\nphase: gruppe-a\nphase_order: []\ncreated: 2026-11-07\nupdated: 2026-11-07\n---\n\nSecond plan.\n`],
    [join(vault, 'nvim-config', 'ROADMAP', 'tasks', 'e2e-projtask-t001.md'), `---\ntitle: Projtask t001\nstatus: open\nkind: task\nplan: nvim-config/e2e-projplan-a001\ncreated: 2026-11-07\nupdated: 2026-11-07\n---\n\nIn the first plan.\n\n## Plan\n\n- [x] 1. one\n- [ ] 2. two\n`],
    [join(vault, 'ALL', 'ROADMAP', 'tasks', 'e2e-projown-o001.md'), `---\ntitle: Projown o001\nstatus: open\nkind: decision\nproject: ALL/e2e-projekt-p001\ncreated: 2026-11-07\nupdated: 2026-11-07\n---\n\nThe project's own.\n\n## Plan\n\n- [x] 1. one\n- [x] 2. two\n- [x] 3. three\n- [ ] 4. four\n- [ ] 5. five\n`],
  ] as const;
  // Finishing a plan moves its file to the Backlog and writes a row into the Backlog's README (and the area's index):
  // what was there before is put back, the finished file is removed.
  const kept = [join(vault, 'nvim-config', 'Backlog', 'README.md'), join(vault, 'nvim-config', 'ROADMAP', 'TASKS.md')].map(
    (path) => [path, existsSync(path) ? readFileSync(path, 'utf8') : null] as const,
  );
  const finishedDir = join(vault, 'nvim-config', 'Backlog', 'FEATURES');
  try {
    for (const [path, text] of files) {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
    await pair(page);
    await chooseView(page, 'View', 'Plan');
    await page.getByRole('combobox', { name: 'Project', exact: true }).selectOption('ALL/e2e-projekt-p001');

    const head = page.getByRole('region', { name: 'Project', exact: true });
    await expect(head.getByRole('heading', { name: 'Projekt p001' })).toBeVisible();
    // The engine's rollup: two plans, none finished; three tasks are open (the plan's, the own one).
    await expect(head).toContainText('Plans 0/2');
    const own = page.getByRole('region', { name: 'Tasks of the project itself' });
    await expect(own).toContainText('Projown o001');
    await expect(own).toContainText('3/5');
    // The plans as cards, by the stages of the project in its order.
    const plans = page.getByRole('region', { name: 'Plans', exact: true });
    await expect(plans.locator('.stage')).toHaveCount(2);
    await expect(plans.locator('.stage').nth(0)).toContainText('Stage basis');
    await expect(plans.locator('.stage').nth(0)).toContainText('Projplan a001');
    await expect(plans.locator('.stage').nth(1)).toContainText('Projplan b001');
    const card = plans.locator('[data-plan="nvim-config/e2e-projplan-a001"]');
    await expect(card).toContainText('Projtask t001');
    await expect(card).toContainText('1/2');
    await expect(card.getByRole('meter')).toHaveAttribute('aria-valuenow', '0');
    expect(await violations(page)).toEqual([]);

    // Into the plan: the trail leads back to the project.
    await card.getByRole('button', { name: 'Projplan a001' }).click();
    const trail = page.getByRole('navigation', { name: 'Where the plan stands' });
    await expect(trail).toContainText('Projekt p001');
    await expect(trail).toContainText('Projplan a001');
    await trail.getByRole('button', { name: 'Projekt p001' }).click();
    await expect(head.getByRole('heading', { name: 'Projekt p001' })).toBeVisible();

    // The second plan to the first stage (plan_set); the toast takes it back (its inverse).
    const second = plans.locator('[data-plan="nvim-config/e2e-projplan-b001"]');
    let answer = nextAnswer(page);
    await second.getByRole('combobox', { name: 'Stage in the project' }).selectOption('basis');
    await answer;
    await expect(plans.locator('.stage')).toHaveCount(1);
    await expect(plans.locator('.stage').nth(0)).toContainText('Projplan b001');
    expect(readFileSync(files[2][0], 'utf8')).toMatch(/^phase: basis$/m);
    answer = nextAnswer(page);
    await page.getByRole('button', { name: 'Undo' }).click();
    await answer;
    await expect(plans.locator('.stage')).toHaveCount(2);
    expect(readFileSync(files[2][0], 'utf8')).toMatch(/^phase: gruppe-a$/m);

    // The project cannot be finished by hand: the engine names what holds it open (its own task, the plan with a task).
    await head.getByRole('button', { name: 'Finish the project …' }).click();
    const projectPanel = head.getByRole('group', { name: 'Finish the project …' });
    await expect(projectPanel).toContainText('Still open, so it cannot be finished:');
    await expect(projectPanel).toContainText('Projown o001');
    await expect(projectPanel.getByRole('button', { name: 'Finish', exact: true })).toHaveCount(0);
    await projectPanel.getByRole('button', { name: 'Cancel' }).click();
    await expect(projectPanel).toHaveCount(0);
    // The plan without tasks does not finish by itself: by hand, after the engine said what happens.
    const empty = plans.locator('[data-plan="nvim-config/e2e-projplan-b001"]');
    await empty.getByRole('button', { name: 'Finish by hand …' }).click();
    const planPanel = empty.getByRole('group', { name: 'Finish by hand …' });
    await expect(planPanel).toContainText('The plan Projplan b001 will be finished');
    answer = nextAnswer(page);
    await planPanel.getByRole('button', { name: 'Finish', exact: true }).click();
    await answer;
    await expect(empty).toHaveCount(0);
    expect(existsSync(files[2][0])).toBe(false);
    expect(readdirSync(finishedDir).some((name) => name.endsWith('_e2e-projplan-b001.md'))).toBe(true);
    expect(await violations(page)).toEqual([]);
    expect(consoleProblems.get(page) ?? []).toEqual([]);
  } finally {
    for (const [path] of files) removeFile(path);
    if (existsSync(finishedDir)) {
      for (const name of readdirSync(finishedDir)) {
        if (name.endsWith('_e2e-projplan-b001.md')) removeFile(join(finishedDir, name));
      }
    }
    for (const [path, text] of kept) {
      if (text === null) removeFile(path);
      else writeFileSync(path, text);
    }
  }
});

test('the plan view finishes the chosen plan by hand, also one in no project; an open task holds a plan open', async ({ page }) => {
  const { vault } = state();
  // Two plans in no project (unique names: the tests share the vault): one without tasks, one with an open task.
  const files = [
    [join(vault, 'nvim-config', 'ROADMAP', 'plans', 'e2e-loneplan-e001.md'), `---\ntitle: Loneplan e001\nstatus: doing\nareas: [nvim-config]\nphase_order: []\ncreated: 2026-11-11\nupdated: 2026-11-11\n---\n\nA plan whose tasks are gone.\n`],
    [join(vault, 'nvim-config', 'ROADMAP', 'plans', 'e2e-loneplan-h001.md'), `---\ntitle: Loneplan h001\nstatus: doing\nareas: [nvim-config]\nphase_order: []\ncreated: 2026-11-11\nupdated: 2026-11-11\n---\n\nA plan with an open task.\n`],
    [join(vault, 'nvim-config', 'ROADMAP', 'tasks', 'e2e-lonetask-h001.md'), `---\ntitle: Lonetask h001\nstatus: open\nkind: task\nplan: nvim-config/e2e-loneplan-h001\ncreated: 2026-11-11\nupdated: 2026-11-11\n---\n\nHolds the plan open.\n`],
  ] as const;
  const kept = [join(vault, 'nvim-config', 'Backlog', 'README.md'), join(vault, 'nvim-config', 'ROADMAP', 'TASKS.md')].map(
    (path) => [path, existsSync(path) ? readFileSync(path, 'utf8') : null] as const,
  );
  const finishedDir = join(vault, 'nvim-config', 'Backlog', 'FEATURES');
  try {
    for (const [path, text] of files) {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
    await pair(page);
    await chooseView(page, 'View', 'Plan');
    const choice = page.getByRole('combobox', { name: 'Plan', exact: true });
    // All plans: nothing to finish.
    await expect(page.getByRole('button', { name: 'Finish the plan …' })).toHaveCount(0);

    // The plan with an open task: the engine names it, no finish is offered.
    await choice.selectOption('nvim-config/e2e-loneplan-h001');
    await page.getByRole('button', { name: 'Finish the plan …' }).click();
    let panel = page.getByRole('group', { name: 'Finish the plan …' });
    await expect(panel).toContainText('Still open, so it cannot be finished:');
    await expect(panel).toContainText('Lonetask h001');
    await expect(panel.getByRole('button', { name: 'Finish', exact: true })).toHaveCount(0);
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel).toHaveCount(0);

    // The plan without tasks: finished by hand, gone from the choice, its file in the Backlog.
    await choice.selectOption('nvim-config/e2e-loneplan-e001');
    await page.getByRole('button', { name: 'Finish the plan …' }).click();
    panel = page.getByRole('group', { name: 'Finish the plan …' });
    await expect(panel).toContainText('The plan Loneplan e001 will be finished');
    expect(await violations(page)).toEqual([]);
    const answer = nextAnswer(page);
    await panel.getByRole('button', { name: 'Finish', exact: true }).click();
    await answer;
    await expect(panel).toHaveCount(0);
    await expect(choice.locator('option[value="nvim-config/e2e-loneplan-e001"]')).toHaveCount(0);
    await expect(choice).toHaveValue('');
    expect(existsSync(files[0][0])).toBe(false);
    expect(readdirSync(finishedDir).some((name) => name.endsWith('_e2e-loneplan-e001.md'))).toBe(true);
    expect(consoleProblems.get(page) ?? []).toEqual([]);
  } finally {
    for (const [path] of files) removeFile(path);
    if (existsSync(finishedDir)) {
      for (const name of readdirSync(finishedDir)) {
        if (name.endsWith('_e2e-loneplan-e001.md')) removeFile(join(finishedDir, name));
      }
    }
    for (const [path, text] of kept) {
      if (text === null) removeFile(path);
      else writeFileSync(path, text);
    }
  }
});

test('the plan view compares the open plans: the engine\'s figures, sorted by a column, and a click opens the plan', async ({ page }) => {
  const { vault } = state();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // Two plans of different size (unique names: the tests share the vault): a001 has three open tasks (S, S, M: 2 days),
  // one of them waiting on another, and one finished today; b001 one open task (L: 3 days) and nothing finished.
  // a001 names a second area, has a target with a due day that has passed (the forecast ends after it) and is doing;
  // b001 is planning and names no area: it is one of its own area (nvim-config), which the choice by area offers.
  const plan = (slug: string, title: string, head = 'status: doing\nareas: [nvim-config]') =>
    [join(vault, 'nvim-config', 'ROADMAP', 'plans', `${slug}.md`), `---\ntitle: ${title}\n${head}\nphase_order: [eins, zwei]\ncreated: 2026-11-11\nupdated: 2026-11-11\n---\n\nA plan to compare.\n`] as const;
  const task = (slug: string, title: string, extra: string) =>
    [join(vault, 'nvim-config', 'ROADMAP', 'tasks', `${slug}.md`), `---\ntitle: ${title}\nstatus: open\nkind: task\n${extra}\ncreated: 2026-11-11\nupdated: 2026-11-11\n---\n\nA task to compare.\n`] as const;
  const files = [
    plan('e2e-cmpplan-a001', 'Cmpplan a001', 'status: doing\nareas: [nvim-config, lib.nvim]\ntarget: nvim-config/e2e-cmptask-a003'),
    plan('e2e-cmpplan-b001', 'Cmpplan b001', 'status: planning'),
    task('e2e-cmptask-a001', 'Cmptask a001', 'effort: S\nvalue: 5\nprio: 2\nplan: nvim-config/e2e-cmpplan-a001\nphase: eins'),
    task('e2e-cmptask-a002', 'Cmptask a002', 'effort: S\nvalue: 2\nprio: 3\nplan: nvim-config/e2e-cmpplan-a001\nphase: zwei\nblocked_by: [nvim-config/e2e-cmptask-a001]'),
    task('e2e-cmptask-a003', 'Cmptask a003', 'effort: M\ndue: 2026-01-05\nplan: nvim-config/e2e-cmpplan-a001\nphase: zwei'),
    task('e2e-cmptask-b001', 'Cmptask b001', 'effort: L\nprio: 1\nplan: nvim-config/e2e-cmpplan-b001\nphase: zwei'),
    [join(vault, 'nvim-config', 'Backlog', 'TASKS', `${today}_e2e-cmpdone-a001.md`), `---\ntitle: Cmpdone a001\nstatus: done\nkind: task\neffort: S\nplan: nvim-config/e2e-cmpplan-a001\ncreated: 2026-11-11\nupdated: 2026-11-11\n---\n\nFinished today.\n`],
  ] as const;
  try {
    for (const [path, text] of files) {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
    await pair(page);
    await chooseView(page, 'View', 'Plan');
    await page.getByRole('group', { name: 'Show the plan as' }).getByRole('button', { name: 'Compare' }).click();
    const table = page.getByRole('table', { name: 'Plans compared' });
    const a = table.locator('tr[data-plan="nvim-config/e2e-cmpplan-a001"]');
    const b = table.locator('tr[data-plan="nvim-config/e2e-cmpplan-b001"]');
    // The figures of the engine.
    await expect(a.locator('[data-col="open"]')).toContainText('3 of 4');
    await expect(a.locator('[data-col="open"]')).toContainText('1 held');
    await expect(a.getByRole('meter')).toHaveAttribute('aria-valuenow', '1');
    await expect(a.locator('[data-col="progress"]')).toContainText(/25\s?%/);
    await expect(a.locator('[data-col="effort"]')).toContainText('2 d');
    await expect(a.locator('[data-col="path"]')).toContainText('1 d');
    await expect(a.locator('[data-col="forecast"]')).toContainText('3–12 weeks');
    await expect(a.locator('[data-col="last_done"]')).toHaveText(today);
    await expect(a.getByRole('rowheader')).toContainText('stage eins of 2');
    await expect(b.locator('[data-col="effort"]')).toContainText('3 d');
    await expect(b.locator('[data-col="forecast"]')).toHaveText('–');
    // Value and prio of the open tasks; the due day of the target against the slow end of the forecast.
    await expect(a.locator('[data-col="value"]')).toContainText('⌀ 3.5');
    await expect(a.locator('[data-col="value"]')).toContainText('sum 7');
    await expect(a.locator('[data-col="value"]')).toContainText('1 without value');
    await expect(a.locator('[data-col="prio"]')).toHaveText('2');
    await expect(a.locator('[data-col="forecast"] [data-late]')).toHaveText('ends after the due day 2026-01-05');
    await expect(b.locator('[data-col="value"]')).toContainText('–');
    await expect(b.locator('[data-col="prio"]')).toHaveText('1');
    await expect(b.locator('[data-late]')).toHaveCount(0);
    // Sorted by the open effort, the largest first: b before a. A click on "Tasks open" sorts by it: a before b.
    const order = async () => {
      const ids = await table.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-plan')));
      return ids.indexOf('nvim-config/e2e-cmpplan-a001') < ids.indexOf('nvim-config/e2e-cmpplan-b001') ? 'a-b' : 'b-a';
    };
    await expect(table.getByRole('columnheader', { name: /Effort open/ })).toHaveAttribute('aria-sort', 'descending');
    expect(await order()).toBe('b-a');
    await table.getByRole('button', { name: 'Tasks open' }).click();
    await expect(table.getByRole('columnheader', { name: /Tasks open/ })).toHaveAttribute('aria-sort', 'descending');
    expect(await order()).toBe('a-b');
    await table.getByRole('button', { name: /Tasks open/ }).click();
    await expect(table.getByRole('columnheader', { name: /Tasks open/ })).toHaveAttribute('aria-sort', 'ascending');
    expect(await order()).toBe('b-a');
    // The best prio first on the first click (1 is best): b before a.
    await table.getByRole('button', { name: 'Best prio' }).click();
    await expect(table.getByRole('columnheader', { name: /Best prio/ })).toHaveAttribute('aria-sort', 'ascending');
    expect(await order()).toBe('b-a');
    // By status: only the plans that are planning; by area: only those that name lib.nvim. The choice is reached with
    // the keyboard, and taking it away brings every plan back.
    const section = page.getByRole('region', { name: 'Plans compared' });
    const choose = async (label: string, option: string) => {
      // From the start of the name: "Plans" is also a word of the hint button of the section.
      const button = section.getByRole('button', { name: new RegExp(`^${label}`) }).first();
      await button.focus();
      await page.keyboard.press('Enter');
      await section.getByRole('group', { name: label }).getByRole('checkbox', { name: option, exact: true }).click();
      await page.keyboard.press('Escape');
    };
    await choose('Status', 'planning');
    await expect(b).toBeVisible();
    await expect(a).toHaveCount(0);
    await choose('Status', 'planning');
    await expect(a).toBeVisible();
    await choose('Areas', 'lib.nvim');
    await expect(a).toBeVisible();
    await expect(b).toHaveCount(0);
    await choose('Areas', 'lib.nvim');
    await expect(b).toBeVisible();
    // A plan that names no area is found by its own area, beside the one that names it.
    await choose('Areas', 'nvim-config');
    await expect(a).toBeVisible();
    await expect(b).toBeVisible();
    await choose('Areas', 'nvim-config');
    // A plan chosen by name does not survive another choice by status: the table shows the plans of that status.
    await choose('Plans', 'Cmpplan a001');
    await expect(b).toHaveCount(0);
    await choose('Status', 'planning');
    await expect(b).toBeVisible();
    await expect(a).toHaveCount(0);
    await choose('Status', 'planning');
    await expect(a).toBeVisible();
    expect(await violations(page)).toEqual([]);
    // axe in both colour schemes (the bars, the warnings, the sort marks).
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the comparison of plans (${scheme})`);
    }
    // The plan opens in the plan view, with its stages.
    await a.getByRole('button', { name: 'Cmpplan a001' }).click();
    await expect(page.getByRole('combobox', { name: 'Plan', exact: true })).toHaveValue('nvim-config/e2e-cmpplan-a001');
    await expect(page.getByRole('group', { name: 'Show the plan as' }).getByRole('button', { name: 'Stages' })).toHaveAttribute('aria-pressed', 'true');
    expect(consoleProblems.get(page) ?? []).toEqual([]);
  } finally {
    for (const [path] of files) removeFile(path);
    await page.evaluate(() => {
      localStorage.removeItem('tasks-desktop.plan-display');
      localStorage.removeItem('tasks-desktop.compare-sort');
    });
  }
});

test('a claimed task carries a mark in the list, the board and the detail, and the filter keeps mine, others\' or none', async ({ page }) => {
  const { vault } = state();
  const until = '2099-01-01T00:00:00Z';
  const task = (slug: string, title: string) =>
    [join(vault, 'nvim-config', 'ROADMAP', 'tasks', `${slug}.md`), `---\ntitle: ${title}\nstatus: doing\nkind: task\ncreated: 2026-11-11\nupdated: 2026-11-11\n---\n\nA task somebody works on.\n`] as const;
  // Where, on which machine and from which chat the other one works, as the engine keeps it.
  const chat = 'b15f4b06-f84b-4cea-b8c6-5b79c47e7039';
  const place = { host: 'E2EPC', role: 'private', where: { repo: 'e2e-repo', branch: 'e2e-branch' }, session: { id: chat, title: 'E2E chat' }, on: 'E2EPOOL' };
  const claim = (slug: string, by: string) =>
    [
      join(vault, '.claims', 'nvim-config', `${slug}.json`),
      JSON.stringify({ by, since: '2026-11-11T08:00:00Z', until, ...(by === 'cdx:e2eother' ? place : {}) }),
    ] as const;
  const files = [
    task('e2e-claimed-m001', 'Claimed m001'),
    task('e2e-claimed-t001', 'Claimed t001'),
    claim('e2e-claimed-m001', 'e2e-me@pc'),
    claim('e2e-claimed-t001', 'cdx:e2eother'),
  ] as const;
  try {
    for (const [path, text] of files) {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
    await pair(page);
    // the name of this browser for claims, set in Options > Behaviour
    const dialog = await openOptions(page, 'behaviour');
    await dialog.getByLabel('My name for claims').fill('e2e-me@pc');
    await dialog.getByLabel('My name for claims').press('Tab');
    await closeOptions(page);
    expect(await page.evaluate(() => localStorage.getItem('tasks-desktop.claim-name'))).toBe('e2e-me@pc');

    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Claimed');
    const rowOf = (title: string) => page.locator('button.row', { hasText: title });
    await expect(rowOf('Claimed m001').locator('[data-claim="own"]')).toHaveText(/mine/);
    await expect(rowOf('Claimed t001').locator('[data-claim="foreign"]')).toHaveText(/cdx:e2eother/);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the claim marks of the list (${scheme})`);
    }
    // the board marks the card the same way
    await chooseView(page, 'View', 'Board');
    await expect(page.locator('[data-claim="foreign"]', { hasText: 'cdx:e2eother' }).first()).toBeVisible();
    await expect(page.locator('[data-claim="own"]').first()).toBeVisible();
    await showList(page);
    // the filter: somebody else's only (among the further filters)
    await page.getByText('More filters', { exact: false }).first().click();
    await page.getByRole('button', { name: /^Claimed/ }).click();
    await page.getByRole('group', { name: 'Claimed' }).getByRole('checkbox', { name: /by somebody else/ }).check();
    await page.keyboard.press('Escape');
    await expect(rowOf('Claimed t001')).toHaveCount(1);
    await expect(rowOf('Claimed m001')).toHaveCount(0);
    // the detail says who and until when
    await rowOf('Claimed t001').click();
    const detail = page.getByTestId('detail-claim');
    await expect(detail).toContainText(/cdx:e2eother · E2EPC \(private\) · e2e-repo, branch e2e-branch · until [^·]+ · runs on E2EPOOL · chat E2E chat/);
    await expect(detail.locator('time')).toHaveAttribute('datetime', '2099-01-01T00:00:00Z');
    await expect(detail.getByRole('button', { name: 'Copy command' })).toHaveAttribute('data-hint', new RegExp(`claude --resume ${chat}`));
    await expectAccessible(page, 'the claim of the detail with its machine and chat');
    expect(consoleProblems.get(page) ?? []).toEqual([]);
  } finally {
    for (const [path] of files) removeFile(path);
    await page.evaluate(() => {
      localStorage.removeItem('tasks-desktop.claim-name');
      localStorage.removeItem('tasks-desktop.filter');
    });
  }
});

test('a claimed task whose file says open shows as doing in the list, the board and the detail, and as open once the claim ran out', async ({ page }) => {
  const { vault } = state();
  const slug = 'e2e-shownclaim-s001';
  const file = join(vault, 'nvim-config', 'ROADMAP', 'tasks', `${slug}.md`);
  const claimFile = join(vault, '.claims', 'nvim-config', `${slug}.json`);
  const claimUntil = (until: string) => JSON.stringify({ by: 'cdx:e2eshown', since: '2026-11-11T08:00:00Z', until });
  try {
    mkdirSync(join(file, '..'), { recursive: true });
    mkdirSync(join(claimFile, '..'), { recursive: true });
    writeFileSync(file, `---\ntitle: Shownclaim s001\nstatus: open\nkind: task\ncreated: 2026-11-11\nupdated: 2026-11-11\n---\n\nClaimed, the file still says open.\n`);
    writeFileSync(claimFile, claimUntil('2099-01-01T00:00:00Z'));
    await pair(page);
    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Shownclaim');
    const row = page.locator('button.row', { hasText: 'Shownclaim s001' });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.tag', { hasText: /^doing$/ })).toHaveCount(1);
    // The detail says what it shows and what the file says (a form writes the file's).
    await row.click();
    await expect(page.getByTestId('detail-status')).toHaveText(/doing\s*\(file: open\)/);
    await closeFloat(page);
    // The board puts the card under doing.
    await chooseView(page, 'View', 'Board');
    await expect(page.locator('[data-column="doing"]').getByText('Shownclaim s001')).toBeVisible();
    await showList(page);

    // The claim runs out: the engine says so, and the task is open again everywhere.
    writeFileSync(claimFile, claimUntil('2026-01-01T00:00:00Z'));
    await expect(row.locator('.tag', { hasText: /^open$/ })).toHaveCount(1, { timeout: 15_000 });
    await expect(row.locator('.tag', { hasText: /^doing$/ })).toHaveCount(0);
    expect(consoleProblems.get(page) ?? []).toEqual([]);
  } finally {
    removeFile(file);
    removeFile(claimFile);
    await page.evaluate(() => localStorage.removeItem('tasks-desktop.filter'));
  }
});

test('the action claim: a row takes a task under my name, the detail gives it back, a claim of somebody else is named and kept', async ({ page }) => {
  const { vault } = state();
  const mineSlug = 'e2e-claimact-m001';
  const theirsSlug = 'e2e-claimact-t001';
  const fileOf = (slug: string) => join(vault, 'nvim-config', 'ROADMAP', 'tasks', `${slug}.md`);
  const claimOf = (slug: string) => join(vault, '.claims', 'nvim-config', `${slug}.json`);
  const text = (title: string) => `---\ntitle: ${title}\nstatus: open\nkind: task\ncreated: 2026-11-11\nupdated: 2026-11-11\n---\n\nA task to claim.\n`;
  try {
    mkdirSync(join(fileOf(mineSlug), '..'), { recursive: true });
    mkdirSync(join(claimOf(theirsSlug), '..'), { recursive: true });
    writeFileSync(fileOf(mineSlug), text('Claimact m001'));
    writeFileSync(fileOf(theirsSlug), text('Claimact t001'));
    writeFileSync(claimOf(theirsSlug), JSON.stringify({ by: 'cdx:e2efrgn', since: '2026-11-11T08:00:00Z', until: '2099-01-01T00:00:00Z' }));
    await pair(page);
    const dialog = await openOptions(page, 'behaviour');
    await dialog.getByLabel('My name for claims').fill('e2e-claimer@pc');
    await dialog.getByLabel('My name for claims').press('Tab');
    await closeOptions(page);
    // The action of the row is a choice in Options > Lists, off as the page comes.
    const lists = await openOptions(page, 'lists');
    const choice = lists.getByRole('group', { name: 'Actions at the end of a row' }).getByRole('checkbox', { name: 'Claim or release the task' });
    await expect(choice).not.toBeChecked();
    await choice.check();
    await closeOptions(page);

    await showList(page);
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Claimact');
    const hostOf = (title: string) => page.locator('.rows .row-host', { hasText: title });
    await expect(hostOf('Claimact m001')).toHaveCount(1);
    await hostOf('Claimact m001').hover();
    // A list has no card and no open detail for `write` to wait on: the answer of the hub is what counts here.
    const answered = nextAnswer(page);
    await hostOf('Claimact m001').getByRole('button', { name: `Claim nvim-config/${mineSlug}` }).click();
    await answered;
    await expect(hostOf('Claimact m001').locator('[data-claim="own"]')).toBeVisible();
    await expect(hostOf('Claimact m001').locator('.tag', { hasText: /^doing$/ })).toHaveCount(1);
    // The claim is no write to the task file.
    expect(readFileSync(fileOf(mineSlug), 'utf8')).toContain('status: open');
    await hostOf('Claimact m001').hover();
    await expect(hostOf('Claimact m001').getByRole('button', { name: `Release the claim on nvim-config/${mineSlug}` })).toBeVisible();
    await expectAccessible(page, 'the claim action of a row');

    // A claim of somebody else: named with its end, not passed over.
    await hostOf('Claimact t001').hover();
    await hostOf('Claimact t001').getByRole('button', { name: `Claim nvim-config/${theirsSlug}` }).click();
    await expect(page.locator('.toast')).toContainText('cdx:e2efrgn until 2099-01-01T00:00:00Z');
    expect(readFileSync(claimOf(theirsSlug), 'utf8')).toContain('cdx:e2efrgn');

    // The detail gives my claim back.
    await open(page, `nvim-config/${mineSlug}`);
    const toggle = page.getByTestId('detail-claim-toggle');
    await expect(toggle).toHaveText('Release the claim');
    // Renewed: it ends later than before, and began when it began.
    const taken = JSON.parse(readFileSync(claimOf(mineSlug), 'utf8')) as { since: string; until: string };
    writeFileSync(claimOf(mineSlug), JSON.stringify({ ...taken, until: new Date(Date.now() + 600_000).toISOString().replace(/\.\d+Z$/, 'Z') }));
    await write(page, () => page.getByTestId('detail-claim-renew').click());
    const renewed = JSON.parse(readFileSync(claimOf(mineSlug), 'utf8')) as { since: string; until: string };
    expect(renewed.since).toBe(taken.since);
    expect(Date.parse(renewed.until)).toBeGreaterThan(Date.now() + 3_600_000);
    await write(page, () => toggle.click());
    await expect(page.getByTestId('detail-claim')).toHaveCount(0);
    await expect(toggle).toHaveText('Claim');
    await expect(page.getByTestId('detail-status')).toHaveText('open');
    await closeFloat(page);
    expect(consoleProblems.get(page) ?? []).toEqual([]);
  } finally {
    for (const slug of [mineSlug, theirsSlug]) {
      removeFile(fileOf(slug));
      removeFile(claimOf(slug));
    }
    await page.evaluate(() => {
      localStorage.removeItem('tasks-desktop.claim-name');
      localStorage.removeItem('tasks-desktop.row-actions');
      localStorage.removeItem('tasks-desktop.filter');
    });
  }
});

test('a view grouped by project: a task stands in the project of its plan or in its own, the group is named by the title of the project', async ({
  page,
}) => {
  const { vault } = state();
  const files = [
    [join(vault, 'ALL', 'ROADMAP', 'projects', 'e2e-projekt-p002.md'), `---\ntitle: Projekt p002\nstatus: doing\nareas: [ALL]\nphase_order: [basis]\ncreated: 2026-11-08\nupdated: 2026-11-08\n---\n\nA project the views group by.\n`],
    [join(vault, 'nvim-config', 'ROADMAP', 'plans', 'e2e-projplan-c002.md'), `---\ntitle: Projplan c002\nstatus: doing\nareas: [nvim-config]\nproject: ALL/e2e-projekt-p002\nphase: basis\nphase_order: []\ncreated: 2026-11-08\nupdated: 2026-11-08\n---\n\nA plan of the project.\n`],
    [join(vault, 'nvim-config', 'ROADMAP', 'tasks', 'e2e-projtask-t002.md'), `---\ntitle: Projtask t002\nstatus: open\nkind: task\nplan: nvim-config/e2e-projplan-c002\ncreated: 2026-11-08\nupdated: 2026-11-08\n---\n\nIn the plan of the project.\n`],
    [join(vault, 'ALL', 'ROADMAP', 'tasks', 'e2e-projown-o002.md'), `---\ntitle: Projown o002\nstatus: open\nkind: task\nproject: ALL/e2e-projekt-p002\ncreated: 2026-11-08\nupdated: 2026-11-08\n---\n\nThe project's own.\n`],
  ] as const;
  try {
    for (const [path, text] of files) {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
    await pair(page);
    const make = page.getByRole('button', { name: 'New view' });
    await openViewsByKey(page, make);
    await make.click();
    const form = page.getByRole('form', { name: 'New view' });
    await form.getByLabel('Name').fill('E2e by project v002');
    await form.getByLabel('Kept in area').selectOption('lib.nvim');
    await form.getByLabel('Group by').selectOption({ label: 'Project' });
    await write(page, () => form.getByRole('button', { name: 'Create view' }).click());
    await expect.poll(() => viewFile('lib.nvim', 'E2e by project v002'), { timeout: WRITE_BUDGET }).not.toBeNull();
    expect(readFileSync(viewFile('lib.nvim', 'E2e by project v002')!, 'utf8')).toContain('group_by: project');
    const open = page.getByRole('region', { name: 'E2e by project v002' });
    // The engine names the project among the values; the page puts the task of its plan and its own task in it.
    const group = open.locator('section[data-group="ALL/e2e-projekt-p002"]');
    await expect(group).toContainText('Projekt p002');
    await expect(group).toContainText('Projtask t002');
    await expect(group).toContainText('Projown o002');
    await expectAccessible(page, 'a view grouped by project');
  } finally {
    for (const [path] of files) removeFile(path);
  }
});

test('a reason parks a task, the overview counts it by reason, and Bring all back sets the tasks of the reason to open', async ({
  page,
}) => {
  test.slow();
  await prepare(page);
  await pair(page);
  const title = 'Waits e2e r001';
  const key = 'e2e-waits-r001';
  await capture(page, title, { keep: true });
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const file = join(dir, readdirSync(dir).find((name) => readFileSync(join(dir, name), 'utf8').includes(`title: ${title}`))!);
  try {
    // A reason typed into the detail parks the task: the engine moves the status with it.
    const field = taskFloat(page).locator('input[data-field="waits_for"]');
    await write(page, async () => {
      await field.fill(key);
      await field.press('Enter');
    });
    await expect.poll(() => readFileSync(file, 'utf8')).toMatch(new RegExp(`^waits_for: ${key}$`, 'm'));
    expect(readFileSync(file, 'utf8')).toMatch(/^status: parked$/m);
    await expect(taskFloat(page).locator('[data-field="status"]')).toHaveValue('parked');
    await closeFloat(page);

    // The overview has a line for the reason, with the number of its tasks and their areas.
    await chooseView(page, 'View', 'Today');
    const tile = page.getByRole('region', { name: 'Parked' });
    const line = tile.locator(`li[data-waits="${key}"]`);
    await expect(line).toContainText('1');
    await expect(line).toContainText('lib.nvim');
    expect(await violations(page)).toEqual([]);

    // Bring all back asks first and says how many tasks of which areas; only the confirmation writes.
    await line.getByRole('button', { name: 'Bring all back …' }).click();
    const confirm = line.getByRole('group', { name: 'Bring all back …' });
    await expect(confirm).toContainText(`Set 1 parked tasks waiting for ${key} to open? Areas: lib.nvim.`);
    // The blocks of the overview are `.card`s that are never dragged: `settled()` does not apply here, the answer does.
    const answer = nextAnswer(page);
    await confirm.getByRole('button', { name: 'Bring back' }).click();
    await answer;
    await expect.poll(() => readFileSync(file, 'utf8')).toMatch(/^status: open$/m);
    expect(readFileSync(file, 'utf8')).not.toContain('waits_for');
    await expect(line).toHaveCount(0);
  } finally {
    // Left in the shared vault it would be one more open task of lib.nvim in the counts of other tests.
    removeFile(file);
  }
});

test('an x in a choice of the filter takes that choice away in one click, and the filter stays cleared after a reload', async ({
  page,
}) => {
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const status = page.getByRole('button', { name: /^Status(: .+)?$/ });
  const clearStatus = page.getByRole('button', { name: 'Remove the selection Status', exact: true });
  // Nothing chosen: no x.
  await expect(clearStatus).toHaveCount(0);
  await status.click();
  await page.getByRole('group', { name: 'Status' }).getByRole('checkbox', { name: 'doing' }).check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Status: doing', exact: true })).toBeVisible();

  // One click on the x empties the choice without opening its popup; the focus is on the button of the choice.
  await clearStatus.click();
  await expect(page.getByRole('button', { name: 'Status', exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Status' })).toHaveCount(0);
  await expect(clearStatus).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Status', exact: true })).toBeFocused();

  // A choice of one value: the bound of a range.
  await page.getByText('More filters', { exact: false }).first().click();
  const prioMin = page.locator('select[data-range="prio-min"]');
  const values = await prioMin.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter((v) => v !== ''));
  expect(values.length).toBeGreaterThan(0);
  await prioMin.selectOption(values[0]!);
  const clearPrio = page.getByRole('button', { name: /^Remove the selection .+: at least$/ });
  await expect(clearPrio).toHaveCount(1);
  expect(await violations(page)).toEqual([]);
  await clearPrio.click();
  await expect(prioMin).toHaveValue('');
  await expect(prioMin).toBeFocused();
  await expect(clearPrio).toHaveCount(0);

  // The filter that is kept is the cleared one.
  await page.reload();
  await showList(page);
  await expect(page.getByRole('button', { name: 'Status', exact: true })).toBeVisible();
  await page.getByText('More filters', { exact: false }).first().click();
  await expect(page.locator('select[data-range="prio-min"]')).toHaveValue('');
  expect(consoleProblems.get(page)).toEqual([]);
});

// The address takes a filter once it has stayed a moment (`FILTER_SETTLE_MS`), and the start reads the address first: a
// reload within that moment brought the filter of before back, and kept it.
test('a filter and an order changed right before a reload are the ones after it', async ({ page }) => {
  await pair(page);
  await showList(page);
  await page.getByRole('button', { name: /^Status(: .+)?$/ }).click();
  await page.getByRole('group', { name: 'Status' }).getByRole('checkbox', { name: 'doing' }).check();
  await page.keyboard.press('Escape');
  const order = page.locator('select[data-sort]');
  await order.selectOption('due');
  const keptInAddress = () => ['filter=', 'sort='].filter((part) => new URL(page.url()).hash.includes(part));
  await expect.poll(keptInAddress).toEqual(['filter=', 'sort=']);

  // The choice is taken away, the order set back and the page reloaded in one turn: no step of the test lies between.
  const loaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Remove the selection Status', exact: true }).evaluate((x: HTMLElement) => {
    x.click();
    const select = document.querySelector<HTMLSelectElement>('select[data-sort]')!;
    select.value = 'default';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    setTimeout(() => location.reload(), 0);
  });
  await loaded;
  await expect(page.getByRole('button', { name: 'Status', exact: true })).toBeVisible();
  await expect(order).toHaveValue('default');
  expect(keptInAddress()).toEqual([]);
  // It is also the one that is kept: the next reload has it too.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Status', exact: true })).toBeVisible();

  // A link says what it says, also right after a change.
  const link = `${new URL(page.url()).origin}/#view=list&filter=${encodeURIComponent('{"statuses":["doing"]}')}`;
  await page.goto('about:blank');
  await page.goto(link);
  await expect(page.getByRole('button', { name: 'Status: doing', exact: true })).toBeVisible();
});

test('repo tiles: groups and tiles are made, an image or a letter, moved with the keys and the mouse, kept, and a tile opens its area and its folder', async ({ page }) => {
  test.slow();
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const root = join(state().config, '..', `tiles-${tag}`);
  const folder = (name: string, files: Record<string, string> = {}): string => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
    return dir;
  };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>';
  // lib.nvim is an area of the vault: its tile opens the tasks of that area.
  const lib = folder('lib.nvim', { 'logo.svg': svg });
  const plain = folder(`plain-${tag}`);
  const hostile = folder(`hostile-${tag}`, { 'logo.svg': '<svg><script>alert(1)</script></svg>' });
  // A folder below REPOS_DIR of the hub of the tests (hub.ts `env`): the form suggests it by its name.
  const suggested = `suggested-${tag}`;
  const below = join(state().config, '..', 'repos', suggested);
  mkdirSync(below, { recursive: true });
  try {
    await pair(page);
    await chooseView(page, 'View', 'Repos');
    const tab = page.getByRole('region', { name: 'Repos', exact: true });
    await expect(tab).toBeVisible();

    for (const title of [`Files ${tag}`, `UI ${tag}`]) {
      await tab.getByLabel('New group', { exact: true }).fill(title);
      await tab.getByRole('button', { name: 'Make the group' }).click();
      await expect(tab.getByRole('heading', { name: title })).toBeVisible();
    }
    const add = async (path: string): Promise<void> => {
      await tab.getByLabel('Folder of the repo').fill(path);
      await tab.getByLabel('Into the group').selectOption({ label: `Files ${tag}` });
      await tab.getByRole('button', { name: 'Add the repo' }).click();
      await expect(tab.locator('button.face', { hasText: path.split(/[\\/]/).pop()! })).toBeVisible();
    };
    await add(lib);
    await add(plain);
    await add(hostile);
    const face = (name: string) => tab.locator('button.face', { hasText: name });
    await expect(face(`hostile-${tag}`)).toBeVisible();
    // An image is read with the session and shown from a blob of the page (an SVG as a background, never an `<img>`
    // that could be opened on its own); no image, or an SVG with a script: a letter.
    await expect(face('lib.nvim').locator('.face-image')).toHaveCSS('background-image', /^url\("blob:/);
    await expect(face('lib.nvim').locator('img')).toHaveCount(0);
    await expect(face(`plain-${tag}`).locator('.initial')).toHaveText('P');
    await expect(face(`hostile-${tag}`).locator('.face-image')).toHaveCount(0);
    // A folder that is no folder is refused, and its words are not said back.
    await tab.getByLabel('Folder of the repo').fill('relative/folder');
    await tab.getByRole('button', { name: 'Add the repo' }).click();
    await expect(tab.getByRole('alert')).toBeVisible();
    await expect(tab.getByRole('alert')).not.toContainText('relative');
    await expectAccessible(page, 'the repo tiles');

    // The keys: Shift with the left key puts plain first in its group, Shift with down into the next group.
    const row = (title: string) =>
      tab.locator('section.group').filter({ has: page.getByRole('heading', { name: title }) }).locator('button.face');
    await face(`plain-${tag}`).focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(row(`Files ${tag}`)).toHaveText([/^P\s*plain/, /lib\.nvim/, /hostile/]);
    await expect(tab.locator('[aria-live="polite"]')).toContainText(`plain-${tag} is now in Files ${tag}, place 1.`);
    await face(`plain-${tag}`).focus();
    await page.keyboard.press('Shift+ArrowDown');
    await expect(row(`UI ${tag}`)).toHaveText([/plain/]);
    // The mouse: hostile onto the row of UI.
    await face(`hostile-${tag}`).locator('..').locator('..').dragTo(tab.locator('section.group').filter({ has: page.getByRole('heading', { name: `UI ${tag}` }) }).locator('ul.row'));
    await expect(row(`UI ${tag}`)).toHaveText([/plain/, /hostile/]);
    // The file of the device holds it, and a reload shows it.
    const file = readFileSync(join(state().config, 'repos.json'), 'utf8');
    expect(file).toContain(`UI ${tag}`);
    expect(file).not.toContain('logo.svg');
    await page.reload();
    await chooseView(page, 'View', 'Repos');
    await expect(row(`UI ${tag}`)).toHaveText([/plain/, /hostile/]);

    // The menu of a tile opens its folder on the machine of the hub (the test writes down what would be opened).
    const log = join(state().config, '..', 'editor.log');
    removeFile(log);
    await tab.getByRole('button', { name: `Menu of plain-${tag}` }).click();
    await tab.getByRole('button', { name: 'Open the folder' }).click();
    await expect.poll(() => logLines(log).join('\n')).toContain(`plain-${tag}`);

    // The folders below REPOS_DIR of the hub are suggested by name (read with the tiles: the reload above saw the new
    // folder); a name of the list is the folder of that name there, and a folder that became a tile is offered no more.
    const field = tab.getByLabel('Folder of the repo');
    const offered = page.locator(`datalist[id="${await field.getAttribute('list')}"] option`);
    await expect(offered.and(page.locator(`[value="${suggested}"]`))).toBeAttached();
    await field.fill(suggested);
    await tab.getByLabel('Into the group').selectOption({ label: `UI ${tag}` });
    await tab.getByRole('button', { name: 'Add the repo' }).click();
    await expect(face(suggested)).toBeVisible();
    await expect(page.locator(`datalist option[value="${suggested}"]`)).toHaveCount(0);
    expect(readFileSync(join(state().config, 'repos.json'), 'utf8')).toContain(suggested);

    // A tile of an area opens the tasks of that area.
    await face('lib.nvim').click();
    await expect(page.getByRole('heading', { level: 1, name: 'List' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Areas/ }).first()).toContainText('lib.nvim');
    // The one refusal above (the folder that is no folder) is a 400 the browser reports; nothing else.
    expect((consoleProblems.get(page) ?? []).filter((m) => !m.includes('status of 400'))).toEqual([]);
  } finally {
    removeFile(root);
    removeFile(below);
  }
});

test('repo status: a tile has a row with its checkout, read again by the button; a hub that does not ask GitHub says so', async ({ page }) => {
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const root = join(state().config, '..', `status-${tag}`);
  const name = `status-repo-${tag}`;
  const repo = join(root, name);
  mkdirSync(repo, { recursive: true });
  // A checkout of its own: inside the folder of the run, git would answer for the checkout around it.
  execFileSync('git', ['init', '-q', repo]);
  try {
    await watchViolations(page);
    await pair(page);
    await chooseView(page, 'View', 'Repos');
    const tab = page.getByRole('region', { name: 'Repos', exact: true });
    await tab.getByLabel('New group', { exact: true }).fill(`Status ${tag}`);
    await tab.getByRole('button', { name: 'Make the group' }).click();
    await expect(tab.getByRole('heading', { name: `Status ${tag}` })).toBeVisible();
    await tab.getByLabel('Folder of the repo').fill(repo);
    await tab.getByLabel('Into the group').selectOption({ label: `Status ${tag}` });
    await tab.getByRole('button', { name: 'Add the repo' }).click();
    await expect(tab.locator('button.face', { hasText: name })).toBeVisible();

    await chooseView(page, 'View', 'Repo status');
    const row = page.locator('tr[data-repo]', { hasText: name });
    // The hub starts git for it: the first answer may take a moment on a busy machine.
    await expect(row).toHaveAttribute('data-local', 'clean', { timeout: WRITE_BUDGET });
    await expect(row).toContainText('clean');
    // The hub of the tests never asks GitHub (TASKS_DESKTOP_NO_GH): said in words, not as an error and not as green.
    await expect(row).toHaveAttribute('data-ci', 'unavailable');
    await expect(row).toContainText('gh is not installed');
    await expect(row.getByRole('link')).toHaveCount(0);
    expect(await violations(page)).toEqual([]);

    // A file appears in the checkout: the button asks git again now (the hub holds an answer for some seconds).
    writeFileSync(join(repo, 'new.txt'), 'x\n');
    await page.getByRole('button', { name: 'Ask again now' }).click();
    await expect(row).toHaveAttribute('data-local', 'dirty', { timeout: WRITE_BUDGET });
    await expect(row).toContainText('1 changed');
    expect(await violations(page)).toEqual([]);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    removeFile(root);
  }
});

/** The eight area colours of the kit (`--area-1` to `--area-8` in appkit-ui's tokens.css) for one scheme, as computed
 *  colours: the page takes them from the kit, not from colours of its own. */
function kitAreaColours(scheme: 'light' | 'dark'): string[] {
  const tokens = readFileSync(new URL('../node_modules/appkit-ui/src/tokens.css', import.meta.url), 'utf8');
  const found = [...tokens.matchAll(/--area-\d:\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/gi)].map((m) => m[scheme === 'light' ? 1 : 2] ?? '');
  expect(found).toHaveLength(8);
  return found.map((hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the list sets the areas apart in ${scheme}: bands in a mixed order, heads when grouped by area, plain rows when off`, async ({ page }) => {
    test.slow();
    await page.emulateMedia({ colorScheme: scheme });
    await pair(page);
    await showList(page);
    const rows = page.locator('.list .rows');
    const heads = rows.getByRole('heading', { level: 2 });

    // The plan's order mixes the areas of this vault: no heads, a band and the area's name on every row.
    const mixed = async (): Promise<void> => {
      await expect(rows).toHaveAttribute('data-areas', 'bands');
      await expect(heads).toHaveCount(0);
      const count = await rows.locator('button.row').count();
      await expect(rows.locator('.line.banded')).toHaveCount(count);
      const firstLib = rows.locator('.line.banded', { has: page.locator('.id', { hasText: /^lib\.nvim\// }) }).first();
      await expect(firstLib.locator('.area')).toContainText('lib.nvim');
      // The same area has the same colour on every row, and the areas differ.
      const bands = await rows.locator('.line.banded').evaluateAll((lines) =>
        lines.map((line) => [line.querySelector('.area')?.getAttribute('data-area') ?? '', getComputedStyle(line).borderLeftColor] as const),
      );
      const byArea = new Map<string, Set<string>>();
      for (const [area, colour] of bands) byArea.set(area, (byArea.get(area) ?? new Set()).add(colour));
      expect(byArea.size).toBeGreaterThan(1);
      for (const colours of byArea.values()) expect(colours.size).toBe(1);
      expect(new Set(bands.map(([, colour]) => colour)).size).toBeGreaterThan(1);
      const kit = kitAreaColours(scheme);
      for (const [, colour] of bands) expect(kit).toContain(colour);
    };
    await mixed();
    await expectAccessible(page, `the list with bands (${scheme})`);
    const idsMixed = await rows.locator('button.row .id').allTextContents();
    await page.locator('select[data-sort]').selectOption('title');
    await expect(rows.locator('[data-stamp]')).toHaveCount(0);
    await mixed();
    await page.locator('select[data-sort]').selectOption('default');
    await expect.poll(() => rows.locator('button.row .id').allTextContents()).toEqual(idsMixed);

    // Grouped by area: one head per area, each a named group with its count; inside an area the order stays.
    await page.getByRole('checkbox', { name: 'By area' }).check();
    await expect(rows).toHaveAttribute('data-areas', 'groups');
    const areas = await rows.locator('.area-group').evaluateAll((groups) => groups.map((g) => g.getAttribute('data-area')));
    expect(areas.length).toBeGreaterThan(1);
    expect(new Set(areas).size).toBe(areas.length);
    await expect(heads).toHaveCount(areas.length);
    const lib = rows.getByRole('group', { name: 'lib.nvim', exact: true });
    const libHead = lib.getByRole('heading', { level: 2 });
    const inLib = await lib.locator('button.row').count();
    await expect(libHead).toContainText(`${inLib} tasks`);
    expect(await lib.locator('button.row .id').allTextContents()).toEqual(idsMixed.filter((id) => id.startsWith('lib.nvim/')));
    // The head stays at the top while its rows scroll, and no row carries a band or the area's name.
    expect(await libHead.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    await expect(rows.locator('.line.banded')).toHaveCount(0);
    await expectAccessible(page, `the list with heads (${scheme})`);
    // j and k go along the rows as they stand: from the first row of the list to the one below it.
    const order = await rows.locator('button.row .id').allTextContents();
    await rows.locator('button.row').first().click();
    await closeFloat(page);
    await page.locator('main').focus();
    await page.keyboard.press('j');
    await expect(rows.locator('button.row[aria-current="true"] .id')).toHaveText(order[1] ?? '');

    // Folding with the keyboard: the rows of the area go, the others stay; the head says so.
    const fold = libHead.getByRole('button');
    await fold.focus();
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Enter');
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(lib.locator('button.row')).toHaveCount(0);
    await expect(libHead).toContainText(`${inLib} tasks`);
    expect(await rows.locator('button.row').count()).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await expect(lib.locator('button.row')).toHaveCount(inLib);
    // A key that selects a task of a folded area shows the area again: the selected row is never hidden.
    const firstGroup = rows.locator('.area-group').first();
    const firstFold = firstGroup.getByRole('heading', { level: 2 }).getByRole('button');
    // What is folded away is neither marked nor selected: no key and no bulk change reaches a row nobody sees.
    await firstGroup.locator('.line').nth(0).getByRole('checkbox').check();
    await expect(page.getByText('1 marked')).toBeVisible();
    // (Folding lib.nvim above took the selection with it; j starts at the first row again.)
    await page.locator('main').focus();
    await page.keyboard.press('j');
    await expect(firstGroup.locator('button.row[aria-current="true"]')).toHaveCount(1);
    await firstFold.click();
    await expect(firstGroup.locator('button.row')).toHaveCount(0);
    await expect(page.getByText('1 marked')).toHaveCount(0);
    await expect(rows.locator('button.row[aria-current="true"]')).toHaveCount(0);
    await page.locator('main').focus();
    await page.keyboard.press('x');
    await expect(page.getByText(/\d+ marked/)).toHaveCount(0);
    // j starts at the first row of the list again, which is in the folded area: the area opens for it.
    await page.keyboard.press('j');
    await expect(firstFold).toHaveAttribute('aria-expanded', 'true');
    await expect(rows.locator('button.row[aria-current="true"] .id')).toHaveText(order[0] ?? '');
    // A row the keys scroll to stops below the head that stays at the top, not under it: the list keeps the room of the
    // head as its scroll padding (d42594b; the rows' own scroll-margin-top is gone).
    await expect(rows).toHaveAttribute('data-areas', 'groups');
    expect(await rows.evaluate((el) => parseFloat(getComputedStyle(el).scrollPaddingTop))).toBeGreaterThan(20);
    // "Mark all shown" takes the rows as they stand: the first area whole before any row of the next.
    await page.getByRole('button', { name: 'Mark all shown' }).click();
    const groupSize = await firstGroup.locator('button.row').count();
    await expect(firstGroup.locator('.line').getByRole('checkbox', { checked: true })).toHaveCount(groupSize);
    // The box of the area says it too.
    await expect(firstGroup.locator('.area-head').getByRole('checkbox')).toBeChecked();
    await page.getByRole('button', { name: 'Clear marks' }).click();
    await page.getByRole('checkbox', { name: 'By area' }).uncheck();
    await mixed();

    // One area alone: neither heads nor bands.
    await page.getByRole('button', { name: /^Areas/ }).click();
    await page.getByRole('group', { name: 'Areas' }).getByRole('checkbox', { name: /^lib\.nvim( \(\d+\))?$/ }).check();
    await page.keyboard.press('Escape');
    await expect(rows).toHaveAttribute('data-areas', 'none');
    await expect(rows.locator('.line.banded')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear all filters' }).click();
    await expect(rows).toHaveAttribute('data-areas', 'bands');

    // Switched off in Options: the list as it was, mixed or grouped, also after a reload.
    await toggleOption(page, 'Separate areas in lists');
    await expect(rows).toHaveAttribute('data-areas', 'none');
    await expect(rows.locator('.line.banded, .area-head, .area')).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'By area' }).check();
    await expect(rows.locator('button.row').first()).toBeVisible();
    await expect(rows.locator('.line.banded, .area-head, .area')).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'By area' }).uncheck();
    await page.reload();
    await showList(page);
    await expect(rows).toHaveAttribute('data-areas', 'none');
    await toggleOption(page, 'Separate areas in lists');
    await expect(rows).toHaveAttribute('data-areas', 'bands');

    // Zebra stripes: every second row on another ground.
    const grounds = () => rows.locator('.line').evaluateAll((lines) => lines.slice(0, 2).map((line) => getComputedStyle(line).backgroundColor));
    const plain = await grounds();
    expect(plain[0]).toBe(plain[1]);
    await toggleOption(page, 'Zebra stripes in lists');
    await expect(rows).toHaveClass(/zebra/);
    const striped = await grounds();
    expect(striped[0]).not.toBe(striped[1]);
    // A marked row keeps the ground of a marked row, on a striped line too.
    const marked = async (n: number): Promise<string> => {
      const line = rows.locator('.line').nth(n);
      await line.getByRole('checkbox').check();
      const ground = await line.evaluate((el) => getComputedStyle(el).backgroundColor);
      await line.getByRole('checkbox').uncheck();
      return ground;
    };
    expect(await marked(1)).toBe(await marked(0));
    await expectAccessible(page, `the list with zebra stripes (${scheme})`);
    await toggleOption(page, 'Zebra stripes in lists');
    expect(consoleProblems.get(page)).toEqual([]);
  });
}

test('the area filter in the top bar: the same filter as the list, in every view, switched on in Options', async ({ page }) => {
  await pair(page);
  await showList(page);
  const bar = page.locator('header.bar');
  await expect(bar.getByRole('button', { name: /^Areas/ })).toHaveCount(0);
  await toggleOption(page, 'Area filter in the top bar');
  const inBar = bar.getByRole('button', { name: /^Areas/ });
  await expect(inBar).toBeVisible();
  // It stands before the state of the connection.
  expect(
    await bar.evaluate((el) => {
      const filter = el.querySelector('.multi');
      const conn = el.querySelector('.conn');
      return filter !== null && conn !== null && (filter.compareDocumentPosition(conn) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    }),
  ).toBe(true);
  const total = await page.locator('.list .rows button.row').count();

  // On the board: choosing an area there narrows the board, with the counts the list's choice has.
  await chooseView(page, 'View', 'Board');
  await expect(page.getByRole('group', { name: 'Board' })).toBeVisible();
  await inBar.click();
  const lib = page.getByRole('group', { name: 'Areas' }).getByRole('checkbox', { name: /^lib\.nvim \(\d+\)$/ });
  const said = Number(/\((\d+)\)$/.exec(((await lib.locator('xpath=..').textContent()) ?? '').trim())?.[1]);
  await lib.check();
  await page.keyboard.press('Escape');
  await expect(inBar).toContainText('lib.nvim');
  await expect(page.locator('.card').first()).toBeVisible();
  for (const id of await page.locator('.card .id').allTextContents()) expect(id).toMatch(/^lib\.nvim\//);
  await expectAccessible(page, 'the board with the area filter in the bar');

  // The list shows the same choice in its own filter, and as many rows as the bar said.
  await showList(page);
  await expect(page.locator('.list .filters').getByRole('button', { name: /^Areas/ })).toContainText('lib.nvim');
  await expect(page.locator('.list .rows button.row')).toHaveCount(said);
  expect(said).toBeLessThan(total);
  // Emptied in the list, the bar is empty too.
  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(inBar).not.toContainText('lib.nvim');
  await expect(page.locator('.list .rows button.row')).toHaveCount(total);

  // It holds after a reload, and goes when switched off.
  await page.reload();
  await expect(page.locator('header.bar').getByRole('button', { name: /^Areas/ })).toBeVisible();
  await toggleOption(page, 'Area filter in the top bar');
  await expect(page.locator('header.bar').getByRole('button', { name: /^Areas/ })).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

/** A folder task's file made in the vault, opened in its float; the paths of its folder. */
async function openAttachTask(page: Page, title: string): Promise<{ float: Locator; dir: string; attached: Locator }> {
  const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, `---\ntitle: ${title}\nstatus: open\nkind: task\n---\n\nSomething is attached to this one.\n`);
  await pair(page);
  await showList(page);
  await page.getByRole('searchbox', { name: /search/i }).first().fill(title);
  await page.locator('button.row', { hasText: title }).click();
  const float = taskFloat(page);
  await expect(float).toBeVisible();
  return { float, dir: join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', slug), attached: float.locator('.attached input') };
}

/** A stream with a moving picture in place of a camera or a screen: a canvas that is drawn on. */
const FAKE_STREAM = `
  window.__fakeStream = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 240;
    const context = canvas.getContext('2d');
    let n = 0;
    const draw = () => {
      n += 1;
      context.fillStyle = n % 2 === 0 ? 'navy' : 'teal';
      context.fillRect(0, 0, 320, 240);
      context.fillStyle = 'white';
      context.fillRect((n * 7) % 300, 100, 20, 20);
    };
    draw();
    const timer = setInterval(draw, 40);
    const stream = canvas.captureStream(25);
    window.__fakeStreams = (window.__fakeStreams ?? 0) + 1;
    window.__lastStream = stream;
    for (const track of stream.getTracks()) {
      const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(timer); window.__fakeStopped = (window.__fakeStopped ?? 0) + 1; stop(); };
    }
    return stream;
  };
`;

test('the hint of the buttons Video and Image goes when their choice opens: with the keyboard first, then the mouse, no entry is under it', async ({
  page,
}) => {
  const { float } = await openAttachTask(page, 'Attach hint over choice');
  const tip = page.locator('#hint-tip');
  for (const [kind, name, first] of [
    ['video', 'Video', 'Upload a video'],
    ['image', 'Image', 'Upload an image'],
  ] as const) {
    const button = float.locator(`details[data-choice="${kind}"] > summary`);
    // The focus comes with Tab: the hint stays while the focus does (the mouse on its way does not take it away).
    await button.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(`Attach ${kind === 'video' ? 'a video' : 'an image'} to this task`);
    await page.keyboard.press('Enter');
    const entries = page.getByRole('group', { name, exact: true }).getByRole('button');
    await expect(entries.first()).toBeVisible();
    await expect(tip).toBeHidden();
    // Each entry is what a press in its middle meets.
    const met = await entries.evaluateAll((all) =>
      all.map((entry) => {
        const box = entry.getBoundingClientRect();
        return entry.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }),
    );
    expect(met).not.toContain(false);
    const chooser = page.waitForEvent('filechooser');
    await entries.filter({ hasText: first }).click();
    await chooser;
    // Closed again the button has its hint back.
    await expect(button).toHaveAttribute('data-hint', /./);
  }
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the detail attaches a file, a video and an image, each into its folder (${scheme}); the hub lets the page use the camera`, async ({ page }) => {
    test.slow();
    await page.emulateMedia({ colorScheme: scheme });
    // The screen: the browser's own choice of a window cannot be driven, so a canvas stands in for what it gives.
    await page.addInitScript(`${FAKE_STREAM}
      navigator.mediaDevices.getDisplayMedia = async () => window.__fakeStream();
    `);
    const { float, dir, attached } = await openAttachTask(page, `Attach kinds ${scheme}`);
    const bar = float.getByRole('group', { name: 'Attach to this task' });
    // The first button opens the file choice at once (no menu); the other two open a choice.
    await expect(bar.locator('button[data-attach="file"]')).toHaveText('Attach file');
    const video = bar.locator('details[data-choice="video"]');
    const image = bar.locator('details[data-choice="image"]');

    // A video from this computer goes to assets/videos, and the link names that folder.
    await video.locator('summary').focus();
    await page.keyboard.press('Enter');
    const videoChoices = page.getByRole('group', { name: 'Video' });
    await expect(videoChoices.getByRole('button')).toHaveText([/^Upload a video\s*$/, /^Record a video/]);
    const chooser = page.waitForEvent('filechooser');
    await videoChoices.getByRole('button', { name: 'Upload a video' }).click();
    const picked = await chooser;
    expect(await picked.element().getAttribute('accept')).toBe('video/*');
    await picked.setFiles({ name: 'Demo Clip.webm', mimeType: 'video/webm', buffer: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('not really a video')]) });
    await expect(attached).toHaveValue('[Demo-Clip.webm](assets/videos/Demo-Clip.webm)', { timeout: WRITE_BUDGET });
    expect(readFileSync(join(dir, 'assets', 'videos', 'Demo-Clip.webm'), 'utf8')).toBe(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('not really a video')]).toString('utf8'));
    await expect(video).not.toHaveAttribute('open', '');

    // Recording needs the camera, which the hub lets its page use (the guard's `with_page_capture`: the page says
    // `camera=(self), microphone=(self)`): the entry can be chosen and names no reason against it. What the browser
    // then asks the person is the matter of the tests below.
    expect(await page.evaluate(() => (document as unknown as { featurePolicy: { allowsFeature(f: string): boolean } }).featurePolicy.allowsFeature('camera'))).toBe(true);
    const policy = (await page.request.get('/')).headers()['permissions-policy'] ?? '';
    expect(policy).toContain('camera=(self)');
    expect(policy).toContain('microphone=(self)');
    await video.locator('summary').click();
    const record = videoChoices.getByRole('button', { name: /^Record a video/ });
    await expect(record).not.toHaveAttribute('aria-disabled', 'true');
    await expect(record).not.toContainText('This hub does not let the page use it');
    await expectAccessible(page, `the choice of the video button (${scheme})`);
    // Escape closes the choice and leaves the float open, with the focus back on the button.
    await record.focus();
    await page.keyboard.press('Escape');
    await expect(video).not.toHaveAttribute('open', '');
    await expect(float).toBeVisible();
    await expect(video.locator('summary')).toBeFocused();

    // An image from this computer goes to assets/images.
    await image.locator('summary').click();
    const imageChoices = page.getByRole('group', { name: 'Image' });
    await expect(imageChoices.getByRole('button')).toHaveText([
      /^Upload an image\s*$/,
      /^Take a photo/,
      /^Take a screenshot\s*$/,
      /^From the clipboard of the hub\s*$/,
    ]);
    await expect(imageChoices.getByRole('button', { name: /^Take a photo/ })).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    await float.locator('[data-image-picker]').setInputFiles({ name: 'photo one.png', mimeType: 'image/png', buffer: png });
    await expect(attached).toHaveValue('![photo-one.png](assets/images/photo-one.png)', { timeout: WRITE_BUDGET });
    expect(readFileSync(join(dir, 'assets', 'images', 'photo-one.png')).equals(png)).toBe(true);

    // A screenshot: one picture of what the browser shares becomes a PNG in assets/screenshots, and the sharing ends.
    await image.locator('summary').click();
    await imageChoices.getByRole('button', { name: 'Take a screenshot' }).click();
    await expect(attached).toHaveValue(/^!\[screenshot-\d{8}-\d{6}\.png\]\(assets\/screenshots\/screenshot-\d{8}-\d{6}\.png\)$/, { timeout: WRITE_BUDGET });
    const shots = readdirSync(join(dir, 'assets', 'screenshots'));
    expect(shots).toHaveLength(1);
    const shot = readFileSync(join(dir, 'assets', 'screenshots', shots[0] ?? ''));
    expect(shot.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    // 320 x 240, the size of what was shared (the IHDR chunk).
    expect([shot.readUInt32BE(16), shot.readUInt32BE(20)]).toEqual([320, 240]);
    expect(await page.evaluate(() => (window as unknown as { __fakeStopped?: number }).__fakeStopped ?? 0)).toBeGreaterThan(0);

    // The first button takes any file and files it by what it is: an image to the images, a document to assets/.
    await float.locator('[data-file-picker]').setInputFiles({ name: 'second.png', mimeType: 'image/png', buffer: png });
    await expect(attached).toHaveValue('![second.png](assets/images/second.png)', { timeout: WRITE_BUDGET });
    await float.locator('[data-file-picker]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('text') });
    await expect(attached).toHaveValue('[notes.txt](assets/notes.txt)', { timeout: WRITE_BUDGET });
    expect(readdirSync(join(dir, 'assets')).sort()).toEqual(['images', 'notes.txt', 'screenshots', 'videos']);
    await expectAccessible(page, `the detail with attached files (${scheme})`);
    expect(consoleProblems.get(page)).toEqual([]);
  });
}

test('a video is recorded and a photo is taken: both are attached, a discarded one is not', async ({ page }) => {
  test.slow();
  // The hub lets the page use the camera; the test stands in for the camera (a canvas that is drawn on), so that the
  // size and the count of the streams are known. The camera of the browser itself is the matter of the tests below.
  await page.addInitScript(`${FAKE_STREAM}
    navigator.mediaDevices.getUserMedia = async () => window.__fakeStream();
  `);
  const { float, dir, attached } = await openAttachTask(page, 'Attach camera');
  const bar = float.getByRole('group', { name: 'Attach to this task' });
  const video = bar.locator('details[data-choice="video"]');
  const image = bar.locator('details[data-choice="image"]');
  const streams = () => page.evaluate(() => {
    const w = window as unknown as { __fakeStreams?: number; __fakeStopped?: number };
    return [w.__fakeStreams ?? 0, w.__fakeStopped ?? 0];
  });

  // A recording that is discarded: the camera goes off, nothing is attached.
  await video.locator('summary').click();
  const record = page.getByRole('group', { name: 'Video' }).getByRole('button', { name: 'Record a video' });
  await expect(record).not.toHaveAttribute('aria-disabled', 'true');
  await record.click();
  const taking = float.getByRole('group', { name: 'Record a video' });
  await expect(taking.getByRole('status')).toContainText('Recording');
  // While something is taken the buttons do not start another.
  await expect(video.locator('summary')).toHaveAttribute('aria-disabled', 'true');
  await expectAccessible(page, 'the detail while a video is recorded');
  await taking.getByRole('button', { name: 'Discard' }).click();
  await expect(taking).toHaveCount(0);
  expect(await streams()).toEqual([1, 1]);
  expect(existsSync(join(dir, 'assets'))).toBe(false);

  // Recorded and stopped: a video file in assets/videos, named by the time it was taken.
  await video.locator('summary').click();
  await record.click();
  await expect(taking.getByRole('status')).toContainText('Recording');
  const stop = taking.getByRole('button', { name: 'Stop and attach' });
  await expect(stop).toBeFocused();
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await expect(attached).toHaveValue(/^\[video-\d{8}-\d{6}\.webm\]\(assets\/videos\/video-\d{8}-\d{6}\.webm\)$/, { timeout: WRITE_BUDGET });
  await expect(taking).toHaveCount(0);
  const clips = readdirSync(join(dir, 'assets', 'videos'));
  expect(clips).toHaveLength(1);
  const clip = readFileSync(join(dir, 'assets', 'videos', clips[0] ?? ''));
  // A WebM file (EBML) with something in it.
  expect(clip.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))).toBe(true);
  expect(clip.length).toBeGreaterThan(200);
  expect(await streams()).toEqual([2, 2]);

  // A photo: the camera is shown, one picture of it becomes a PNG in assets/images.
  await image.locator('summary').click();
  await page.getByRole('group', { name: 'Image' }).getByRole('button', { name: 'Take a photo' }).click();
  const photo = float.getByRole('group', { name: 'Take a photo' });
  await expect(photo.getByRole('status')).toContainText('The camera is on');
  await photo.getByRole('button', { name: 'Take the photo' }).click();
  await expect(attached).toHaveValue(/^!\[photo-\d{8}-\d{6}\.png\]\(assets\/images\/photo-\d{8}-\d{6}\.png\)$/, { timeout: WRITE_BUDGET });
  const photos = readdirSync(join(dir, 'assets', 'images'));
  expect(photos).toHaveLength(1);
  const taken = readFileSync(join(dir, 'assets', 'images', photos[0] ?? ''));
  expect(taken.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
  expect([taken.readUInt32BE(16), taken.readUInt32BE(20)]).toEqual([320, 240]);
  expect(await streams()).toEqual([3, 3]);

  // Closing the float while the camera is on switches it off.
  await image.locator('summary').click();
  await page.getByRole('group', { name: 'Image' }).getByRole('button', { name: 'Take a photo' }).click();
  await expect(photo.getByRole('status')).toContainText('The camera is on');
  await closeFloat(page);
  await expect.poll(streams).toEqual([4, 4]);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a camera that is refused or missing is told, and nothing is attached', async ({ page }) => {
  await page.addInitScript(`
    window.__cameraError = 'NotAllowedError';
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', window.__cameraError); };
    navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException('closed', 'NotAllowedError'); };
  `);
  const { float, dir } = await openAttachTask(page, 'Attach refused');
  const bar = float.getByRole('group', { name: 'Attach to this task' });
  const image = bar.locator('details[data-choice="image"]');
  const choices = page.getByRole('group', { name: 'Image' });
  const told = page.getByRole('alert').filter({ hasText: /camera|could not be taken|nothing was attached/i });
  // The choice of the screen closed without choosing is a change of mind: no error is told (none is shown yet, and
  // none comes), and the buttons work again.
  await image.locator('summary').click();
  await choices.getByRole('button', { name: 'Take a screenshot' }).click();
  await expect(image).not.toHaveAttribute('open', '');
  await page.waitForTimeout(500);
  await expect(told).toHaveCount(0);
  await image.locator('summary').click();
  await choices.getByRole('button', { name: 'Take a photo' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The camera was not allowed' })).toBeVisible();
  await expect(float.locator('[data-taking]')).toHaveCount(0);
  await page.evaluate(() => ((window as unknown as { __cameraError: string }).__cameraError = 'NotFoundError'));
  await image.locator('summary').click();
  await choices.getByRole('button', { name: 'Take a photo' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'No camera was found' })).toBeVisible();
  expect(existsSync(join(dir, 'assets'))).toBe(false);
});

test('a number of Today is a target of the context menu: the tasks it counts are copied, by the mouse and by the keys', async ({ page, context }) => {
  test.slow();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await pair(page);
  await expect(page.locator('button.tile').first()).toBeVisible();
  // What goes to the clipboard is recorded on the way.
  await page.evaluate(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = async (text: string) => {
      w.__copied.push(text);
      return write(text);
    };
  });
  const copied = () => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  const menu = page.getByRole('menu', { name: 'Context menu' });
  /** The ids the panel of a number lists, every group open and every page shown. */
  const listed = async (count: string): Promise<string[]> => {
    const tile = page.locator(`button.tile[data-count="${count}"]`);
    if ((await tile.getAttribute('aria-expanded')) !== 'true') await tile.click();
    const panel = page.locator('#count-panel');
    await expect(panel).toBeVisible();
    await panel.getByRole('radio', { name: 'List', exact: true }).check();
    for (;;) {
      const more = panel.locator('button.more');
      if ((await more.count()) === 0) break;
      await more.first().click();
    }
    const ids = await panel.locator('ul.plain li code').allTextContents();
    await tile.click();
    await expect(panel).toHaveCount(0);
    return ids.sort();
  };

  // The mouse: a right click on "ready" offers the copies (and nothing of a single task), and copies those tasks.
  const ready = page.locator('button.tile[data-count="ready"]');
  const readyIds = await listed('ready');
  expect(readyIds.length).toBeGreaterThan(1);
  await ready.click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Copy as JSON' })).toBeVisible();
  await expect(menu.getByRole('menuitemradio')).toHaveCount(0);
  await expectAccessible(page, 'the context menu of a number of Today');
  await menu.getByRole('menuitem', { name: 'Copy as JSON' }).click();
  await expect(page.getByRole('status').filter({ hasText: /tasks copied/ })).toBeVisible();
  let got = await copied();
  expect(got).toHaveLength(1);
  const ids = (JSON.parse(got[0]!) as { tasks: { id: string }[] }).tasks.map((t) => t.id).sort();
  expect(ids).toEqual(readyIds);
  // The number was not opened by it: the menu is no click.
  await expect(ready).toHaveAttribute('aria-expanded', 'false');

  // The keys: Shift+F10 on another number copies its tasks, not those of the first.
  const doingIds = await listed('doing');
  const doing = page.locator('button.tile[data-count="doing"]');
  await doing.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Copy as Markdown', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await copied()).length).toBe(2);
  got = await copied();
  for (const id of doingIds) expect(got[1]).toContain(id);
  for (const id of readyIds.filter((x) => !doingIds.includes(x))) expect(got[1]).not.toContain(id);

  // Under a filter the number stands for what the filter keeps, as its panel does.
  await showList(page);
  await page.getByRole('button', { name: /^Areas/ }).click();
  await page.getByRole('group', { name: 'Areas' }).getByRole('checkbox', { name: /^cascade\.nvim( \(\d+\))?$/ }).check();
  await page.keyboard.press('Escape');
  await chooseView(page, 'View', 'Today');
  await expect(ready).toBeVisible();
  const narrowed = await listed('ready');
  await ready.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Copy as JSON' }).click();
  await expect.poll(async () => (await copied()).length).toBe(3);
  got = await copied();
  const kept = (JSON.parse(got[2]!) as { tasks: { id: string }[] }).tasks.map((t) => t.id).sort();
  expect(kept).toEqual(narrowed);
  for (const id of kept) expect(id).toMatch(/^cascade\.nvim\//);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a capture that is discarded while the browser still asks does not come back: its camera goes off and the next one is its own', async ({ page }) => {
  test.slow();
  // The browser answers when the test says so, as a person who takes their time with the question.
  await page.addInitScript(`${FAKE_STREAM}
    Object.defineProperty(document, 'featurePolicy', { value: { allowsFeature: () => true } });
    window.__answers = [];
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => window.__answers.push(() => resolve(window.__fakeStream())));
  `);
  const { float, dir } = await openAttachTask(page, 'Attach discarded');
  const bar = float.getByRole('group', { name: 'Attach to this task' });
  const answer = (n: number) => page.evaluate((i) => (window as unknown as { __answers: (() => void)[] }).__answers[i]?.(), n);
  const streams = () => page.evaluate(() => {
    const w = window as unknown as { __fakeStreams?: number; __fakeStopped?: number };
    return [w.__fakeStreams ?? 0, w.__fakeStopped ?? 0];
  });

  // A photo is asked for and discarded before the browser answered; then a video is asked for.
  await bar.locator('details[data-choice="image"] summary').click();
  await page.getByRole('group', { name: 'Image' }).getByRole('button', { name: 'Take a photo' }).click();
  const photo = float.getByRole('group', { name: 'Take a photo' });
  await expect(photo.getByRole('status')).toContainText('Waiting for the camera');
  // While something is taken no other file is chosen: it could not be sent beside it.
  await expect(bar.locator('button[data-attach="file"]')).toBeDisabled();
  await photo.getByRole('button', { name: 'Discard' }).click();
  await expect(photo).toHaveCount(0);
  await bar.locator('details[data-choice="video"] summary').click();
  await page.getByRole('group', { name: 'Video' }).getByRole('button', { name: 'Record a video' }).click();
  const video = float.getByRole('group', { name: 'Record a video' });
  await expect(video.getByRole('status')).toContainText('Waiting for the camera');

  // The answer to the discarded question comes late: its camera goes off at once, and the video still waits for its own.
  await answer(0);
  await expect.poll(streams).toEqual([1, 1]);
  await expect(video.getByRole('status')).toContainText('Waiting for the camera');
  await expect(float.locator('[data-taking]')).toHaveCount(1);
  await answer(1);
  await expect(video.getByRole('status')).toContainText('Recording');
  await expect(page.getByRole('alert').filter({ hasText: /camera|could not be taken|nothing was attached/i })).toHaveCount(0);
  expect(await streams()).toEqual([2, 1]);
  await video.getByRole('button', { name: 'Discard' }).click();
  await expect.poll(streams).toEqual([2, 2]);
  expect(existsSync(join(dir, 'assets'))).toBe(false);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('a machine with a camera and no microphone records without sound, and a recording that ends by itself is attached', async ({ page }) => {
  test.slow();
  await page.addInitScript(`${FAKE_STREAM}
    Object.defineProperty(document, 'featurePolicy', { value: { allowsFeature: () => true } });
    window.__asked = [];
    navigator.mediaDevices.getUserMedia = async (wanted) => {
      window.__asked.push(wanted.audio === true);
      if (wanted.audio) throw new DOMException('no microphone', 'NotFoundError');
      return window.__fakeStream();
    };
  `);
  const { float, dir, attached } = await openAttachTask(page, 'Attach silent');
  const bar = float.getByRole('group', { name: 'Attach to this task' });
  await bar.locator('details[data-choice="video"] summary').click();
  await page.getByRole('group', { name: 'Video' }).getByRole('button', { name: 'Record a video' }).click();
  const taking = float.getByRole('group', { name: 'Record a video' });
  await expect(taking.getByRole('status')).toContainText('Recording');
  // Asked with the sound first, then without it: no "no camera" for a missing microphone.
  expect(await page.evaluate(() => (window as unknown as { __asked: boolean[] }).__asked)).toEqual([true, false]);
  await expect(page.getByRole('alert').filter({ hasText: /camera|could not be taken|nothing was attached/i })).toHaveCount(0);
  await page.waitForTimeout(700);
  // The camera goes away (unplugged): the recorder ends by itself, and what it had is attached, not lost.
  await page.evaluate(() => {
    const stream = (window as unknown as { __lastStream: MediaStream }).__lastStream;
    for (const track of stream.getTracks()) {
      track.stop();
      track.dispatchEvent(new Event('ended'));
    }
  });
  await expect(attached).toHaveValue(/^\[video-\d{8}-\d{6}\.webm\]\(assets\/videos\/video-\d{8}-\d{6}\.webm\)$/, { timeout: WRITE_BUDGET });
  await expect(taking).toHaveCount(0);
  expect(readdirSync(join(dir, 'assets', 'videos'))).toHaveLength(1);
  expect(consoleProblems.get(page)).toEqual([]);
});

/** Go to a view with the `g` chord, pressed again until `ready` shows (the menu may hold the focus). */
async function goByKey(page: Page, letter: string, ready: Locator): Promise<void> {
  await closeFloat(page);
  await expect(async () => {
    if (!(await ready.isVisible())) {
      await page.locator('main').focus();
      await page.keyboard.press('g');
      await page.keyboard.press(letter);
    }
    await expect(ready).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the areas are set apart beside the list too (${scheme}): hits in the text, finished tasks and the inbox carry the band, and none when switched off`, async ({ page }) => {
    test.slow();
    await page.emulateMedia({ colorScheme: scheme });
    // A word that stands only in the text of a task of each area.
    const word = `bandword${scheme}${Date.now().toString(36)}`;
    for (const area of ['lib.nvim', 'cascade.nvim']) {
      writeFileSync(
        join(state().vault, area, 'ROADMAP', 'tasks', `band-text-${scheme}.md`),
        `---\ntitle: Band text ${scheme} ${area}\nstatus: open\nkind: task\n---\n\nThe text holds ${word} and nothing else.\n`,
      );
    }
    await pair(page);
    await showList(page);
    /** Each area has one colour, and two areas two: read from the band of every entry. */
    const colours = async (entries: Locator, areaOf: (el: Locator) => Promise<string>): Promise<Map<string, Set<string>>> => {
      const byArea = new Map<string, Set<string>>();
      for (const entry of await entries.all()) {
        const area = await areaOf(entry);
        const colour = await entry.evaluate((el) => getComputedStyle(el).borderLeftColor);
        byArea.set(area, (byArea.get(area) ?? new Set()).add(colour));
      }
      return byArea;
    };
    const twoColours = (byArea: Map<string, Set<string>>): void => {
      expect([...byArea.keys()].sort()).toEqual(['cascade.nvim', 'lib.nvim']);
      for (const set of byArea.values()) expect(set.size).toBe(1);
      expect(new Set([...byArea.values()].flatMap((set) => [...set])).size).toBe(2);
    };

    // Hits in the text: a band per hit and the area's name before the title.
    const hits = page.locator('section.hits li');
    // The hub reads the texts of new files a moment after the files came: the search is typed again until it has them.
    const search = async (): Promise<void> => {
      await expect(async () => {
        await page.getByPlaceholder('Search id and title').fill('');
        await page.getByPlaceholder('Search id and title').fill(word);
        await expect(hits).toHaveCount(2, { timeout: 2_000 });
      }).toPass({ timeout: 20_000 });
    };
    await search();
    await expect(page.locator('section.hits li.banded')).toHaveCount(2);
    twoColours(await colours(hits, async (el) => (await el.locator('.area').getAttribute('data-area')) ?? ''));
    await expect(hits.first().locator('.area')).toContainText(/nvim/);
    await expectAccessible(page, `hits in the text with bands (${scheme})`);
    await page.getByPlaceholder('Search id and title').fill('');

    // The finished tasks under the list: of all time, both areas of the fixture have some.
    await page.getByText('More filters', { exact: false }).first().click();
    await page.getByLabel('Show finished tasks under the list').check();
    const finished = page.getByRole('region', { name: 'Finished' });
    await finished.getByLabel('Period').selectOption('all');
    const done = finished.locator('ul.plain li[data-area]');
    await expect(done.first()).toBeVisible();
    await expect(finished.locator('li.banded')).toHaveCount(await done.count());
    // The fixture finished tasks in both of its areas; other tests may add more areas, each with its own colour.
    const doneAreas = await colours(done, async (el) => (await el.getAttribute('data-area')) ?? '');
    expect(doneAreas.has('cascade.nvim') && doneAreas.has('lib.nvim')).toBe(true);
    for (const set of doneAreas.values()) expect(set.size).toBe(1);
    expect(doneAreas.get('cascade.nvim')).not.toEqual(doneAreas.get('lib.nvim'));
    await expectAccessible(page, `finished tasks with bands (${scheme})`);
    // One area alone: no band.
    await page.getByRole('button', { name: /^Areas/ }).click();
    await page.getByRole('group', { name: 'Areas' }).getByRole('checkbox', { name: /^cascade\.nvim( \(\d+\))?$/ }).check();
    await page.keyboard.press('Escape');
    await expect(done.first()).toBeVisible();
    await expect(finished.locator('li.banded')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear all filters' }).click();
    await page.getByLabel('Show finished tasks under the list').uncheck();

    // The inbox: the head of each area and its rows carry the band of the area.
    const inbox = page.locator('section.inbox');
    await goByKey(page, 'i', inbox);
    const rows = inbox.locator('button.row');
    await expect(rows.first()).toBeVisible();
    await expect(inbox.locator('button.row.banded')).toHaveCount(await rows.count());
    const heads = inbox.locator('h3.area');
    expect(await heads.count()).toBeGreaterThan(1);
    await expect(inbox.locator('h3.area.banded')).toHaveCount(await heads.count());
    const byRow = await colours(rows, async (el) => ((await el.locator('.id').textContent()) ?? '').split('/')[0] ?? '');
    expect(byRow.size).toBeGreaterThan(1);
    for (const set of byRow.values()) expect(set.size).toBe(1);
    await expectAccessible(page, `the inbox with bands (${scheme})`);

    // Switched off in Options: none of the three carries a band.
    await toggleOption(page, 'Separate areas in lists');
    await expect(inbox.locator('.banded')).toHaveCount(0);
    await showList(page);
    await search();
    await expect(page.locator('section.hits .banded, section.hits .area')).toHaveCount(0);
    await page.getByPlaceholder('Search id and title').fill('');
    await toggleOption(page, 'Separate areas in lists');
    expect(consoleProblems.get(page)).toEqual([]);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`tasks are marked in the board, the plan, the inbox and a view (${scheme}): x and Shift with a click, one marking for all, copied together`, async ({ page, context }) => {
    test.slow();
    await page.emulateMedia({ colorScheme: scheme });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await pair(page);
    await page.evaluate(() => {
      const w = window as unknown as { __copied: string[] };
      w.__copied = [];
      const write = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = async (text: string) => {
        w.__copied.push(text);
        return write(text);
      };
    });
    const copiedIds = async (): Promise<string[]> => {
      const all = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
      return (JSON.parse(all.at(-1) ?? '{"tasks":[]}') as { tasks: { id: string }[] }).tasks.map((t) => t.id).sort();
    };
    const menu = page.getByRole('menu', { name: 'Context menu' });
    const note = page.locator('[data-marks-note]');
    const tabs = (): number => context.pages().length;
    const opened = tabs();

    // The board: Shift+click marks instead of opening; with nothing marked yet it marks that card alone.
    const board = page.getByRole('group', { name: 'Board' });
    await goByKey(page, 'b', board);
    const cards = board.locator('.card');
    await expect(cards.nth(2)).toBeVisible();
    const idOf = async (card: Locator): Promise<string> => (await card.getAttribute('data-card')) ?? '';
    const a = await idOf(cards.nth(0));
    const c = await idOf(cards.nth(2));
    await expect(note.getByRole('status')).toHaveText('');
    await cards.nth(0).click({ modifiers: ['Shift'] });
    await expect(taskFloat(page)).toHaveCount(0);
    await expect(cards.nth(0)).toHaveClass(/marked/);
    await expect(note.getByRole('status')).toHaveText('1 marked');
    // The mark has a word for a screen reader, not only a colour.
    await expect(cards.nth(0).locator('.sr-only', { hasText: 'Marked:' })).toHaveCount(1);
    // Shift+click again: from the card marked last to this one, along the board.
    await cards.nth(2).click({ modifiers: ['Shift'] });
    await expect(board.locator('.card.marked')).toHaveCount(3);
    await expect(note.getByRole('status')).toHaveText('3 marked');
    await expectAccessible(page, `the board with marked cards (${scheme})`);
    // x flips the mark of the selected card (a plain click selects and opens it); marked and selected shows both.
    await selectCard(page, cards.nth(1));
    await page.locator('main').focus();
    await page.keyboard.press('x');
    await expect(board.locator('.card.marked')).toHaveCount(2);
    const both = await cards.nth(0).evaluate((el) => getComputedStyle(el).boxShadow);
    await page.keyboard.press('x');
    await expect(board.locator('.card.marked')).toHaveCount(3);
    expect(await cards.nth(1).evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe(both);
    await page.keyboard.press('x');
    await expect(board.locator('.card.marked')).toHaveCount(2);
    // Ctrl+click opens the card in a new tab, as a link does, and marks nothing.
    const [tab] = await Promise.all([context.waitForEvent('page'), cards.nth(1).click({ modifiers: ['ControlOrMeta'] })]);
    await tab.close();
    await expect(board.locator('.card.marked')).toHaveCount(2);
    // The context menu on a marked card works on the marked ones, and offers no status of one task.
    await cards.nth(0).click({ button: 'right' });
    await expect(menu.getByRole('menuitemradio')).toHaveCount(0);
    await menu.getByRole('menuitem', { name: 'Copy as JSON' }).click();
    await expect.poll(copiedIds).toEqual([a, c].sort());
    // Export takes the marked ones too.
    await page.locator('details.export summary').first().click();
    await expect(page.locator('details.export[open] .popup.placed')).toBeVisible();
    await page.getByRole('group', { name: 'Ways to export' }).getByRole('button', { name: 'Copy as JSON' }).click();
    await expect(page.getByRole('status').filter({ hasText: '2 tasks copied.' })).toBeVisible();
    expect(await copiedIds()).toEqual([a, c].sort());

    // One marking for all views: the list shows the same two as marked, with its bar.
    await note.getByRole('button', { name: 'Change them in the list' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'List' })).toBeVisible();
    await expect(page.locator('.bulk')).toContainText('2 marked');
    await expect(page.locator('.rows').getByRole('checkbox', { checked: true })).toHaveCount(2);
    // Shift+click marks in the list as well (a row that is not marked yet: from the last marked to it).
    const free = page.locator('.rows .line').filter({ has: page.getByRole('checkbox', { checked: false }) }).last();
    await free.locator('button.row').click({ modifiers: ['Shift'] });
    await expect(taskFloat(page)).toHaveCount(0);
    const inList = await page.locator('.rows').getByRole('checkbox', { checked: true }).count();
    expect(inList).toBeGreaterThan(2);

    // The plan: the strip counts the marks this plan draws, and says how many are elsewhere.
    const stages = page.getByRole('region', { name: 'Stages' });
    await goByKey(page, 'p', stages);
    const drawnHere = await stages.locator('li.marked').count();
    await expect(note.getByRole('status')).toHaveText(drawnHere === inList ? `${inList} marked` : `${drawnHere} marked here, ${inList - drawnHere} in other views`);
    await expectAccessible(page, `the plan with marked tasks (${scheme})`);
    // Escape clears the marks (and the selection only after them).
    await page.locator('main').focus();
    await page.keyboard.press('Escape');
    await expect(stages.locator('li.marked')).toHaveCount(0);
    await expect(note.getByRole('status')).toHaveText('');
    // A plan task is marked with Shift+click like the rest.
    await stages.locator('li button.link').first().click({ modifiers: ['Shift'] });
    await expect(stages.locator('li.marked')).toHaveCount(1);
    await expect(taskFloat(page)).toHaveCount(0);
    await page.locator('main').focus();
    await page.keyboard.press('Escape');

    // The inbox: x marks the selected row, Shift+click the range; the context menu copies them.
    const inbox = page.locator('section.inbox');
    await goByKey(page, 'i', inbox);
    const inRows = inbox.locator('button.row');
    await expect(inRows.nth(2)).toBeVisible();
    await inRows.nth(0).click();
    await page.keyboard.press('x');
    await expect(inRows.nth(0)).toHaveClass(/marked/);
    await inRows.nth(2).click({ modifiers: ['Shift'] });
    await expect(inbox.locator('button.row.marked')).toHaveCount(3);
    const inIds = (await inbox.locator('button.row.marked .id').allTextContents()).sort();
    await expectAccessible(page, `the inbox with marked rows (${scheme})`);
    await inRows.nth(1).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Copy as JSON' }).click();
    await expect.poll(copiedIds).toEqual(inIds);
    await note.getByRole('button', { name: 'Clear marks' }).click();
    await expect(inbox.locator('button.row.marked')).toHaveCount(0);
    await expect(page.locator('main')).toBeFocused();

    // A view: its entries are marked the same way.
    await showList(page);
    await page.locator('.rows button.row').first().focus();
    await page.keyboard.press('Shift+F10');
    await page.keyboard.press('l');
    await expect(menu.getByRole('menuitem', { name: 'List', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    const items = page.locator('[data-view-item]');
    await expect(items.nth(1)).toBeVisible();
    await items.nth(0).click({ modifiers: ['Shift'] });
    await items.nth(1).click({ modifiers: ['Shift'] });
    await expect(page.locator('[data-view-item].marked')).toHaveCount(2);
    await expect(taskFloat(page)).toHaveCount(0);
    await expect(note.getByRole('status')).toHaveText('2 marked');
    const viewIds = (await page.locator('[data-view-item].marked .id').allTextContents()).sort();
    await expectAccessible(page, `a view with marked entries (${scheme})`);
    await items.nth(0).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Copy as JSON' }).click();
    await expect.poll(copiedIds).toEqual(viewIds);
    await page.locator('main').focus();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-view-item].marked')).toHaveCount(0);
    // No tab was opened but the one Ctrl+click asked for (closed again).
    expect(tabs()).toBe(opened);
    expect(consoleProblems.get(page)).toEqual([]);
  });
}

test('a meeting: made from the detail of a task, opened on its page, and seen in the task; the palette reads a quick line into the form', async ({
  page,
}) => {
  const meetings = join(state().vault, 'lib.nvim', 'MEETINGS');
  const before = new Set(existsSync(meetings) ? readdirSync(meetings) : []);
  try {
    await watchViolations(page);
    await pair(page);
    await showList(page);
    await open(page, 'lib.nvim/alpha');
    const detail = page.locator('aside.detail');
    await expect(detail.getByRole('heading', { name: 'Meetings', level: 3 })).toBeVisible();

    // The form opens with the task filled in; the engine names the meeting before anything is written.
    await detail.getByRole('button', { name: 'New meeting', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'New meeting' });
    await expect(form).toBeVisible();
    await form.getByLabel('Title', { exact: true }).fill('E2E meeting m001');
    // a day to come, whatever the clock of the run says: the page opens on the preparation
    await form.getByLabel('Date', { exact: true }).fill('2030-11-11');
    await expect(form.getByRole('status').filter({ hasText: 'Will be made as' })).toHaveText(/Will be made as lib\.nvim\/e2e-meeting-m001/);
    expect(existsSync(meetings) ? readdirSync(meetings).filter((f) => !before.has(f)) : []).toEqual([]);
    await form.getByLabel('Place', { exact: true }).fill('Raum 3');
    await form.getByLabel('Address to join').fill('https://teams.microsoft.com/l/meetup-join/e2e');
    await expect(form.getByText('Teams', { exact: false }).first()).toBeVisible();
    await form.getByRole('button', { name: 'Add a participant' }).click();
    await form.getByPlaceholder('Name').fill('Rick');
    await expectAccessible(page, 'the form of a new meeting');
    await form.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(form).toHaveCount(0);

    // Its page opens, on the tab of its time (it is to come: the preparation).
    const meetingPage = page.getByRole('dialog', { name: /E2E meeting m001/ });
    await expect(meetingPage).toBeVisible();
    await expect(meetingPage.getByRole('tab', { name: 'Preparation' })).toHaveAttribute('aria-selected', 'true');
    await expect(meetingPage.getByText('Rick')).toBeVisible();
    await expect(meetingPage.getByRole('link', { name: /Join/ })).toHaveAttribute('href', 'https://teams.microsoft.com/l/meetup-join/e2e');
    await meetingPage.getByRole('tab', { name: 'Preparation' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(meetingPage.getByRole('tab', { name: 'In the meeting' })).toHaveAttribute('aria-selected', 'true');
    await expectAccessible(page, 'the page of a meeting');
    const made = readdirSync(meetings).filter((f) => !before.has(f));
    expect(made).toHaveLength(1);
    await meetingPage.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(meetingPage).toHaveCount(0);

    // The task names it now, among the coming ones; a click opens its page again.
    await expect(detail.getByRole('button', { name: 'E2E meeting m001' })).toBeVisible();
    await detail.getByRole('button', { name: 'E2E meeting m001' }).click();
    await expect(meetingPage).toBeVisible();
    await meetingPage.getByRole('button', { name: 'Close', exact: true }).last().click();
    await closeFloat(page);

    // The quick line: the engine reads it into the form, nothing is saved before "Create".
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette).toBeVisible();
    await page.keyboard.type('24.11. 9:30 90m Palette e2e m002 @Raum_4');
    await palette.getByRole('option', { name: /Meeting from the line/ }).click();
    await expect(form).toBeVisible();
    await expect(form.getByLabel('Title', { exact: true })).toHaveValue('Palette e2e m002');
    await expect(form.getByLabel('Place', { exact: true })).toHaveValue('Raum 4');
    await expect(form.getByLabel('Begins')).toHaveValue('09:30');
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toHaveCount(0);
    expect(readdirSync(meetings).filter((f) => !before.has(f))).toEqual(made);

    expect(await violations(page)).toEqual([]);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    if (existsSync(meetings)) for (const f of readdirSync(meetings)) if (!before.has(f)) removeFile(join(meetings, f));
  }
});

test('the minutes of a meeting: every kind of entry, a line turned into a decision, a follow-up made a task, seen from the task', async ({
  page,
}) => {
  const meetings = join(state().vault, 'lib.nvim', 'MEETINGS');
  mkdirSync(meetings, { recursive: true });
  const before = new Set(readdirSync(meetings));
  const slug = 'minutes-e2e-m003';
  const id = `lib.nvim/${slug}`;
  const file = join(meetings, `${slug}.md`);
  // The page's clock, not the machine's: it starts before midnight inside the meeting (23:30 for 3 h), so the page opens
  // on the tab "In the meeting" at any hour of the run, and it is put past midnight halfway through the lines (the day
  // boundary inside the meeting). The engine stamps the lines with the machine's time (`- HH:MM`, any time matches).
  await page.clock.install({ time: new Date('2026-11-20T23:58:00') });
  writeFileSync(
    file,
    `---\ntitle: Minutes e2e m003\nstatus: planned\ndate: 2026-11-20\ntime: "23:30"\nduration: 3h\ntasks: [lib.nvim/alpha]\n---\n\nA meeting of one browser test.\n`,
  );
  const text = (): string => {
    const folder = join(meetings, slug, `${slug}.md`);
    return readFileSync(existsSync(folder) ? folder : file, 'utf8');
  };
  try {
    await watchViolations(page);
    await pair(page);
    await showList(page);
    await open(page, 'lib.nvim/alpha');
    const detail = page.locator('aside.detail');
    await detail.getByRole('button', { name: 'Minutes e2e m003' }).click();
    const meetingPage = page.getByRole('dialog', { name: /Minutes e2e m003/ });
    await expect(meetingPage.getByRole('tab', { name: 'In the meeting' })).toHaveAttribute('aria-selected', 'true');
    const field = meetingPage.getByPlaceholder('Write a line, Enter adds it');
    await expect(meetingPage.getByText(/A: task · B: decision/)).toBeVisible();

    // Each typed line is one capture: the engine writes it into the minutes with its time, and into its section.
    const lines: [string, RegExp][] = [
      ['Erste Notiz e2e m003', /- \d\d:\d\d Erste Notiz e2e m003/],
      ['A: Folgetask e2e m003', /- \[ \] Folgetask e2e m003/],
      ['B: Beschluss e2e m003', /\n- Beschluss e2e m003/],
      ['Frage e2e m003?', /### Frage e2e m003\?/],
      ['[] Raum e2e m003; Beamer e2e m003', /- \[ \] Raum e2e m003\r?\n- \[ \] Beamer e2e m003/],
      ['! Wichtig e2e m003', /- \d\d:\d\d ! Wichtig e2e m003/],
    ];
    // After each line the page reads the meeting again (and once more when the hub tells of the changed file); a line sent
    // meanwhile is refused ("still being read") and stays in the field, as a person would see. On a busy runner that read
    // is slow (CI runs 45053613177, 46052490671 lost a line so, once at 23:57 locally): here every read of the meeting
    // comes late, so a line sent without waiting is refused each time.
    const isRead = (url: URL) => url.pathname === '/api/tasks/meeting';
    const lateRead = async (route: Route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue().catch(() => undefined);
    };
    await page.route(isRead, lateRead);
    const decision = meetingPage.getByRole('button', { name: '✓ Decision' });
    for (const [n, [typed, written]] of lines.entries()) {
      if (n === 3) {
        await page.clock.fastForward('03:00');
        expect(await page.evaluate(() => new Date().getDate())).toBe(21);
      }
      await field.fill(typed);
      // As a person does: Enter once the page takes a line (the kind buttons are disabled exactly while it refuses one),
      // and again if a read began in between and the line is still in the field. A line taken empties the field.
      await expect(async () => {
        if ((await field.inputValue()) !== '') {
          await expect(decision).toBeEnabled({ timeout: 1_000 });
          await field.press('Enter');
        }
        await expect(field).toHaveValue('', { timeout: 1_000 });
      }).toPass({ timeout: WRITE_BUDGET });
      await expect.poll(text, { timeout: WRITE_BUDGET }).toMatch(written);
    }
    await page.unroute(isRead, lateRead);
    await expect(meetingPage.locator('.lines li.marked')).toContainText('Wichtig e2e m003');

    // A photo and a recording: attached to the meeting (it takes the folder form), then a line of the minutes each.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await expect(meetingPage.getByRole('button', { name: '▣ Photo' })).toBeEnabled();
    await meetingPage.locator('input[type="file"][accept="image/*"]').setInputFiles({ name: 'tafel-e2e.png', mimeType: 'image/png', buffer: png });
    await expect.poll(text, { timeout: 15_000 }).toMatch(/!\[[^\]]*\]\(assets\/images\/tafel-e2e\.png\)/);
    // As a person does: the next recording once the button takes one again (the page reads the meeting after each
    // write; a file handed over meanwhile is refused with "still reading").
    await expect(meetingPage.getByRole('button', { name: '♪ Audio' })).toBeEnabled();
    await meetingPage.locator('input[type="file"][accept="audio/*"]').setInputFiles({ name: 'note-e2e.m4a', mimeType: 'audio/mp4', buffer: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypm4a')]) });
    await expect.poll(text, { timeout: 15_000 }).toMatch(/\[Audio: [^\]]*\]\(assets\/audio\/note-e2e\.m4a\)/);
    await expectAccessible(page, 'the minutes of a meeting');

    // A plain line becomes a decision afterwards, with its time.
    await meetingPage.getByRole('button', { name: 'Make "Erste Notiz e2e m003" a Decision' }).click();
    await expect.poll(text, { timeout: 15_000 }).toMatch(/Beschluss: Erste Notiz e2e m003/);
    await expect.poll(text).toMatch(/## Beschlüsse[\s\S]*- Erste Notiz e2e m003/);

    // The tab Result: a follow-up made a task; the engine writes its id behind the line.
    await meetingPage.getByRole('tab', { name: 'Result' }).click();
    const followups = meetingPage.locator('section[aria-labelledby="meeting-followups"]');
    await expect(followups.getByRole('button', { name: 'Make a task' })).toHaveCount(3);
    await followups.locator('li', { hasText: 'Folgetask e2e m003' }).getByRole('button', { name: 'Make a task' }).click();
    await expect.poll(text, { timeout: 15_000 }).toMatch(/- \[ \] Folgetask e2e m003 -> lib\.nvim\/[a-z0-9-]+/);
    const made = /Folgetask e2e m003 -> (lib\.nvim\/[a-z0-9-]+)/.exec(text())?.[1] ?? '';
    await expect(followups.locator('li', { hasText: 'Folgetask e2e m003' })).toContainText(made);
    await expect(followups.getByRole('button', { name: 'Make a task' })).toHaveCount(2);
    await expectAccessible(page, 'the result of a meeting');
    await meetingPage.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(meetingPage).toHaveCount(0);

    // The follow-up is a task of the list, and the task of the meeting still names it.
    await closeFloat(page);
    await expect(page.locator('button.row', { hasText: made })).toBeVisible({ timeout: 15_000 });
    await open(page, 'lib.nvim/alpha');
    await expect(page.locator('aside.detail').getByRole('button', { name: 'Minutes e2e m003' })).toBeVisible();

    expect(await violations(page)).toEqual([]);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    removeFile(join(meetings, slug));
    removeFile(file);
    for (const f of readdirSync(meetings)) if (!before.has(f)) removeFile(join(meetings, f));
  }
});

test('the whiteboard of a meeting: drawn with a pen, a finger ignored, saved as a board and a line, drawn on again', async ({ page }) => {
  const meetings = join(state().vault, 'lib.nvim', 'MEETINGS');
  mkdirSync(meetings, { recursive: true });
  const before = new Set(readdirSync(meetings));
  const slug = 'board-e2e-m004';
  const file = join(meetings, `${slug}.md`);
  // The page's clock, not the machine's (as the minutes above): it stands inside the meeting (10:00, the meeting 09:30
  // for 3 h), so the page opens on the tab "In the meeting" at any hour of the run. The engine stamps the line of the
  // board with the machine's time (`- HH:MM`, any time matches).
  await page.clock.install({ time: new Date('2026-11-20T10:00:00') });
  writeFileSync(
    file,
    `---\ntitle: Board e2e m004\nstatus: planned\ndate: 2026-11-20\ntime: "09:30"\nduration: 3h\ntasks: [lib.nvim/alpha]\n---\n\nA meeting of one browser test.\n`,
  );
  const boards = join(meetings, slug, 'assets', 'boards');
  const text = (): string => {
    const folder = join(meetings, slug, `${slug}.md`);
    return readFileSync(existsSync(folder) ? folder : file, 'utf8');
  };
  /** A stroke of synthetic pointer events (a pen with pressure, or a finger) across the surface. */
  const stroke = async (surface: Locator, pointerType: 'pen' | 'touch', y: number, pointerId: number): Promise<void> => {
    const box = await surface.boundingBox();
    if (!box) throw new Error('no surface');
    const at = (f: number) => ({ clientX: box.x + box.width * f, clientY: box.y + box.height * y });
    const base = { pointerType, pointerId, isPrimary: true, bubbles: true, button: 0, buttons: 1, pressure: 0.8 };
    await surface.dispatchEvent('pointerdown', { ...base, ...at(0.3) });
    for (const f of [0.35, 0.4, 0.45, 0.5, 0.55, 0.6]) await surface.dispatchEvent('pointermove', { ...base, button: -1, ...at(f) });
    await surface.dispatchEvent('pointerup', { ...base, buttons: 0, pressure: 0, ...at(0.6) });
  };
  try {
    await watchViolations(page);
    await pair(page);
    await showList(page);
    await open(page, 'lib.nvim/alpha');
    await page.locator('aside.detail').getByRole('button', { name: 'Board e2e m004' }).click();
    const meetingPage = page.getByRole('dialog', { name: /Board e2e m004/ });
    await expect(meetingPage.getByRole('tab', { name: 'In the meeting' })).toHaveAttribute('aria-selected', 'true');

    // A new board: a pen draws (and from then on a finger only moves the view).
    await meetingPage.getByRole('button', { name: '✎ Board' }).click();
    const board = page.getByRole('dialog', { name: /^Board board-/ });
    const surface = board.getByRole('img', { name: /page 1 of 1/ });
    await expect(surface).toBeVisible();
    await stroke(surface, 'pen', 0.4, 11);
    await expect(surface.locator('path:not(.rules)')).toHaveCount(1);
    await stroke(surface, 'touch', 0.6, 12);
    await expect(surface.locator('path:not(.rules)')).toHaveCount(1);
    await expectAccessible(page, 'the drawing surface');

    // Closed: saved as a board with its preview, and a line of the minutes shows it.
    await board.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(board).toHaveCount(0);
    await expect.poll(text, { timeout: 15_000 }).toMatch(/- \d\d:\d\d !\[board-[0-9-]+\]\(assets\/boards\/board-[0-9-]+\.svg\)/);
    const name = (/\(assets\/boards\/(board-[0-9-]+)\.svg\)/.exec(text()) ?? [])[1] ?? '';
    const ink = (): { pages: { strokes: { points: number[] }[] }[] } => JSON.parse(readFileSync(join(boards, `${name}.ink.json`), 'utf8'));
    expect(ink().pages[0]?.strokes).toHaveLength(1);
    expect(ink().pages[0]?.strokes[0]?.points[2]).toBe(0.8);
    expect(readFileSync(join(boards, `${name}.svg`), 'utf8')).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[\s\S]*<path d="M/);

    // The board of the line opens again with its stroke; a second one replaces the file on the version read.
    await meetingPage.getByRole('button', { name: `Edit board ${name}` }).click();
    await expect(board).toBeVisible();
    await expect(surface.locator('path:not(.rules)')).toHaveCount(1);
    await expect(board.getByRole('status')).toHaveText('Saved');
    await stroke(surface, 'pen', 0.7, 13);
    await board.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(board).toHaveCount(0);
    await expect.poll(() => ink().pages[0]?.strokes.length, { timeout: 15_000 }).toBe(2);
    expect(readdirSync(boards).sort()).toEqual([`${name}.ink.json`, `${name}.svg`]);

    expect(await violations(page)).toEqual([]);
    expect(consoleProblems.get(page)).toEqual([]);
  } finally {
    removeFile(join(meetings, slug));
    removeFile(file);
    for (const f of readdirSync(meetings)) if (!before.has(f)) removeFile(join(meetings, f));
  }
});

test('the board without dragging: the move bar moves the selected card by click and by key, and the status message says where it went (WCAG 2.5.7, 4.1.3)', async ({
  page,
}) => {
  test.slow();
  await watchViolations(page);
  await pair(page);
  await showList(page);
  const prefix = `Board move e2e r${String(test.info().repeatEachIndex).padStart(3, '0')}`;
  for (const n of [1, 2]) await capture(page, `${prefix} ${n}`);
  await page.getByRole('searchbox', { name: /search/i }).first().fill(prefix);
  await expect(page.locator('.rows .line')).toHaveCount(2);
  await chooseView(page, 'View', 'Board');

  const column = (name: string) => page.getByRole('region', { name, exact: true });
  const titles = (name: string) => column(name).locator('.card .title').allInnerTexts();
  const bar = page.getByRole('group', { name: 'Move the selected card without dragging' });
  await expect(column('open').locator('.card')).toHaveCount(2);
  const first = await titles('open');

  // Nothing selected (the capture selected the task it made; Escape lets go of it): the bar says how to select. The grip
  // is clicked (a click, no drag): it selects and opens nothing.
  await page.keyboard.press('Escape');
  await expect(bar.getByRole('button')).toHaveCount(0);
  await column('open').locator('.card').first().locator('.grip').click();
  await expect(taskFloat(page)).toHaveCount(0);
  await expect(bar.getByText(/^Selected:/)).toBeVisible();

  // One place down, by a click on a button: the engine's order changes and the status message says so.
  await write(page, () => bar.getByRole('button', { name: /Down/ }).click());
  await expect(page.getByRole('status').getByText(/^(Moved ".*" down\.|Saved)/)).toBeVisible();
  await expect.poll(() => titles('open')).toEqual([first[1], first[0]]);

  // One column to the right (parked is the neighbour of open), by a click.
  await write(page, () => bar.getByRole('button', { name: /parked/ }).click());
  await expect(page.getByRole('status').getByText(/^Moved ".*" to the parked column\./)).toBeVisible();
  await expect(column('parked').locator('.card', { hasText: first[0] as string })).toHaveCount(1);

  // The same by keys only: the focus is on the page, Shift+H moves the selected card back to the column before.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await write(page, () => page.keyboard.press('Shift+H'));
  await expect(page.getByRole('status').getByText(/^Moved ".*" to the open column\./)).toBeVisible();
  await expect(column('open').locator('.card', { hasText: first[0] as string })).toHaveCount(1);
  expect(await violations(page)).toEqual([]);
});
