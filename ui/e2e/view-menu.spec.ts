import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { type Area, exportButton, goTo, goToArea, innerTabs, inViewOptions, menuTab, moreViews, openViewOptions, railItem, viewTab, viewTabs, statusField } from './menu';
import { closeOptions, openOptions, setOption, toggleOption } from './options';

// The areas Tasks, Plan and Review of the rail against the real hub and engine: their tabs, the rare views under "More",
// the keys of the areas and of the views, the menu bar with actions only, the export, and the theme and the tiles in
// Options. Which view is offered where is viewTabMenu.ts and shellAreas.ts (unit tests).

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

/**
 * The ids of a question that the hub's rule refuses (`valid_task_id` in crates/tasks-hub/src/server/routes.rs): area
 * and slug of ASCII letters, digits, `.`, `_` and `-`, the slug 1 to 128 long and not starting with a dot.
 */
function refusedIds(ids: readonly unknown[]): unknown[] {
  return ids.filter((id) => typeof id !== 'string' || !/^[A-Za-z0-9._-]+\/(?!\.)[A-Za-z0-9._-]{1,128}$/.test(id) || id.startsWith('.'));
}

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()} (${m.location().url})`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  // A refused question of the estimate (seen once under four workers, tasks-desktop/view-menu-spec-ts-400-from-api-
  // tasks-estimate-under-four): the hub's reason and the ids its rule refuses, so that a red run names its cause.
  page.on('response', (r) => {
    if (r.status() !== 400 || !r.url().includes('/api/tasks/estimate')) return;
    let ids: unknown[] = [];
    try {
      ids = (JSON.parse(r.request().postData() ?? '{}') as { ids?: unknown[] }).ids ?? [];
    } catch {
      // not JSON: the hub's reason says so
    }
    void r.text().then(
      (why) => problems.push(`estimate 400: ${why}; refused ids: ${JSON.stringify(refusedIds(ids).slice(0, 5))}`),
      () => problems.push('estimate 400 (no body)'),
    );
  });
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  // The menu bar is there before the page is ready, and until then it takes no key: the state of the connection is
  // drawn only once it does.
  await expect(statusField(page, 'hub')).toBeVisible();
  return problems;
}

test('the ids the hub refuses in a question of the estimate are found as its rule finds them', () => {
  expect(refusedIds(['lib.nvim/a-b', 'A_1/x.y', 'a/' + 'x'.repeat(128)])).toEqual([]);
  expect(refusedIds(['bad area/x', 'Über/x', 'a/.x', '.a/x', 'a/b/c', 'a/' + 'x'.repeat(129), 'a/', 7])).toHaveLength(8);
});

test('the rail and the tabs: the daily views, the rare ones under More, a view of Review, their links', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  // The menu bar has actions only.
  await expect(page.getByRole('menubar').getByRole('menuitem')).toHaveText(['Work', 'Project', 'Options', 'Help']);
  await expect(page.locator('[data-rail]')).toHaveCount(7);
  await expect(railItem(page, 'tasks')).toHaveAttribute('aria-current', 'page');
  const tabs = viewTabs(page).getByRole('tab');
  await expect(tabs).toHaveText(['Today', 'List', 'Board', 'Inbox']);
  await expect(viewTab(page, 'List')).toHaveAttribute('aria-selected', 'true');
  // The saved views are named so, and stand under More with the repos.
  await moreViews(page).click();
  const more = page.locator('[data-pop="more-views"]');
  await expect(more.getByRole('link', { name: 'Saved views', exact: true })).toHaveAttribute('href', /#view=views/);
  await page.keyboard.press('Escape');
  await expect(more.getByRole('link')).toHaveCount(0);
  await expect(moreViews(page)).toBeFocused();

  // Review: its views are links to their places, and the view shown is the tab chosen.
  await goToArea(page, 'review');
  await expect(page).toHaveURL(/#view=abnahme/);
  await expect(tabs).toHaveText(['Acceptance', 'Decisions', 'Statistics', 'Machines', 'Finished']);
  await expect(viewTab(page, 'Finished')).toHaveAttribute('href', /#view=done/);
  await viewTab(page, 'Statistics').click();
  await expect(page).toHaveURL(/#view=stats$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistics: Overview');
  await expect(railItem(page, 'tasks')).not.toHaveAttribute('aria-current');
  await expectAccessible(page, 'the rail and the tabs of Review');
  expect(problems).toEqual([]);
});

// A window of a phone's width (375 px): the popup beside the tabs stays inside it, and a view is chosen with the mouse.
test('More in a window of 375 px: the popup stays inside the window and an entry is chosen with the mouse', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const problems = await pair(page, '/#view=list');
  await moreViews(page).click();
  const link = page.locator('[data-pop="more-views"]').getByRole('link', { name: 'Repos', exact: true });
  await expect(link).toBeVisible();
  const entry = await link.boundingBox();
  expect(entry!.x).toBeGreaterThanOrEqual(0);
  expect(entry!.x + entry!.width).toBeLessThanOrEqual(375);
  // the pointer itself, not a click that scrolls the entry into view first
  await page.mouse.click(entry!.x + entry!.width / 2, entry!.y + entry!.height / 2);
  await expect(page).toHaveURL(/#view=repos$/);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
  await expect(viewTab(page, 'Repos')).toHaveAttribute('aria-selected', 'true');
  await expectAccessible(page, 'the frame in a narrow window');
  expect(problems).toEqual([]);
});

test('a wide window: the menu Project and the popup of More stand under what opened them, inside the window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await pair(page, '/#view=list');
  const under = async (opener: Locator, popup: Locator): Promise<void> => {
    await opener.click();
    await expect(popup).toBeVisible();
    const [from, to] = [(await opener.boundingBox())!, (await popup.boundingBox())!];
    expect(to.y).toBeGreaterThanOrEqual(from.y + from.height - 1);
    expect(to.x).toBeGreaterThanOrEqual(0);
    expect(to.x + to.width).toBeLessThanOrEqual(1280);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
  };
  await under(page.locator('button.mb-trigger[data-for="project"]'), page.locator('[role="menu"][data-menu="project"]'));
  await under(moreViews(page), page.locator('[data-pop="more-views"] ul'));
});

test('g 1 to g 7 go to the areas, each on the view left there last', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await viewTab(page, 'Board').click();
  for (const [digit, view, area] of [
    ['2', 'plan', 'plan'],
    ['3', 'abnahme', 'review'],
    ['4', 'calendar', 'office'],
    ['5', 'lists', 'lists'],
    ['6', 'reports', 'documents'],
    ['7', 'learn', 'learning'],
    ['1', 'board', 'tasks'],
  ] as const) {
    await page.locator('main').focus();
    await page.keyboard.press('g');
    await page.keyboard.press(digit);
    await expect(page).toHaveURL(new RegExp(`#view=${view}$`));
    await expect(railItem(page, area)).toHaveAttribute('aria-current', 'page');
  }
  expect(problems).toEqual([]);
});

test('a chord typed right after pairing is taken, also when the first answers of the hub are slow', async ({ page }) => {
  await page.route('**/api/tasks/**', async (route) => {
    await new Promise((done) => setTimeout(done, 1_500));
    await route.continue().catch(() => undefined);
  });
  await pair(page, '/#view=list');
  await page.keyboard.press('g');
  await page.keyboard.press('t');
  await expect(page).toHaveURL(/#view=tree/);
});

test('g t, g c and g d go to the project tree, the connections and the finished tasks', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  for (const [letter, view, heading] of [
    ['t', 'tree', 'Project tree'],
    ['c', 'cross', 'Connections'],
    ['d', 'done', 'Finished'],
  ] as const) {
    await page.locator('main').focus();
    await page.keyboard.press('g');
    await page.keyboard.press(letter);
    await expect(page).toHaveURL(new RegExp(`#view=${view}`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    // the letter was the chord's: `c` alone makes a new task
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect(problems).toEqual([]);
});

test('Plan and Review: the hint of a tab names the keys that go to its view, while the keys are on', async ({ page }) => {
  await pair(page, '/#view=list');
  const hintOf = async (area: Area, view: string): Promise<string> => {
    await goToArea(page, area);
    await viewTab(page, view).hover();
    const tip = page.locator('#hint-tip');
    await expect(tip).toBeVisible();
    const text = (await tip.textContent()) ?? '';
    await page.mouse.move(0, 400);
    await expect(tip).toBeHidden();
    return text;
  };
  expect(await hintOf('plan', 'Plan')).toContain('Key: g p');
  expect(await hintOf('review', 'Acceptance')).toContain('Key: g a');
  expect(await hintOf('plan', 'Project tree')).toContain('Key: g t');
  expect(await hintOf('plan', 'Connections')).toContain('Key: g c');
  expect(await hintOf('review', 'Finished')).toContain('Key: g d');
  expect(await hintOf('review', 'Statistics')).toContain('Key: g s');
  // A view no key goes to names none.
  expect(await hintOf('review', 'Decisions')).not.toContain('Key:');
  // With the single keys off the chord does nothing, and the hint does not offer it.
  await toggleOption(page, 'Keys');
  expect(await hintOf('plan', 'Plan')).not.toContain('Key:');
});

test('Review: the statistics are one tab, their views inner tabs, each with its cards and its link', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await goToArea(page, 'review');
  await viewTab(page, 'Statistics').click();
  await expect(page).toHaveURL(/#view=stats$/);
  const strip = innerTabs(page);
  await expect(strip.getByRole('link')).toHaveText(['Overview', 'Areas', 'History', 'Figures']);
  await strip.getByRole('link', { name: 'Areas' }).click();
  await expect(page).toHaveURL(/#view=statsareas/);
  await expect(strip.getByRole('link', { name: 'Areas' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistics: Areas');
  await expect(viewTab(page, 'Statistics')).toHaveAttribute('aria-selected', 'true');
  const cards = page.locator('.stats [data-card]');
  await expect(cards).toHaveCount(3);
  await expect(page.locator('.stats [data-card="chart"]')).toBeVisible();
  await expect(page.locator('.stats [data-card="table"]')).toBeVisible();
  await expect(page.locator('.stats [data-card="sums"]')).toBeVisible();
  await expectAccessible(page, 'statistics: areas');
  // Another view of the family, by the keys: the cards change, the filter bar stays.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#view=statsfigures/);
  await expect(strip.getByRole('link', { name: 'Figures' })).toBeFocused();
  await expect(cards).toHaveCount(1);
  await expect(page.locator('.stats [data-card="figures"]')).toBeVisible();
  // The overview has every card, as the statistics had before.
  await page.goto('/#view=stats');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistics: Overview');
  await expect(cards).toHaveCount(6);
  expect(problems).toEqual([]);
});

test('Export and View options stand at the end of the tabs, and only where the view has them', async ({ page }) => {
  await pair(page, '/#view=list');
  const options = page.locator('[data-pop="view-options"] > button');
  await expect(exportButton(page)).toBeVisible();
  // The order chosen there is the one of the list, and the box stays open for the next choice.
  const box = await openViewOptions(page);
  await expect(box.getByLabel('By area')).toBeVisible();
  await expectAccessible(page, 'View options of the list');
  await box.locator('select[data-sort]').selectOption('title');
  await expect(box).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(options).toBeFocused();
  await expect.poll(() => new URL(page.url()).hash).toContain('sort=title');
  // The menu Project has the actions of the vault and no export any more.
  await menuTab(page, 'Project').click();
  await expect(page.getByRole('menu', { name: 'Project' }).getByRole('menuitem', { name: /CSV|Print/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The board: its columns under View options.
  await goTo(page, 'Board');
  await expect((await openViewOptions(page)).getByText('All columns')).toBeVisible();
  await page.keyboard.press('Escape');
  // Today has neither: an export from there would take the list, which is not shown.
  await goTo(page, 'Today');
  await expect(options).toHaveCount(0);
  await expect(exportButton(page)).toHaveCount(0);
  await goTo(page, 'List');
  await inViewOptions(page, (o) => o.locator('select[data-sort]').selectOption('default'));
});

test('Options: the kinds of options open a dialog on their tab, the tiles only on Today', async ({ page }) => {
  await pair(page, '/#view=list');
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  const options = page.getByRole('menu', { name: 'Options' });
  for (const name of ['Language ...', 'Appearance ...', 'Lists ...', 'Behaviour ...', 'Hub ...', 'Messages ...', 'Defaults ...']) {
    await expect(options.getByRole('menuitem', { name, exact: true })).toBeVisible();
  }
  // The switches themselves are in the dialog, not in the menu.
  await expect(options.getByRole('menuitemradio', { name: 'Dark' })).toHaveCount(0);
  await expect(options.getByRole('group', { name: 'Overview “Today”' })).toHaveCount(0);
  await expect(options.getByRole('menuitem', { name: /Reset the order of the tiles/ })).toHaveCount(0);
  await options.getByRole('menuitem', { name: 'Appearance ...', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Options' });
  await expect(dialog.getByRole('tab', { name: 'Appearance' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByRole('checkbox', { name: 'Separate areas in lists' })).toBeVisible();
  await dialog.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectAccessible(page, 'the dialog Options in the dark theme');
  // The tabs are walked with the arrow keys, and each shows its own switches.
  await dialog.getByRole('tab', { name: 'Appearance' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('tab', { name: 'Lists' })).toBeFocused();
  await expect(dialog.getByRole('checkbox', { name: 'Zebra stripes in lists' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('tab', { name: 'Behaviour' })).toBeFocused();
  await expect(dialog.getByRole('checkbox', { name: 'Keys', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  // the state of the hub and the new start of its engine (not pressed: the hub of the tests is shared, hub-restart.spec)
  await expect(dialog.getByRole('tab', { name: 'Hub' })).toBeFocused();
  await expect(dialog.getByTestId('options-hub').getByRole('definition').nth(1)).toHaveText('Ready');
  await expect(dialog.getByRole('button', { name: 'Restart engine' })).toBeVisible();
  await expectAccessible(page, 'the tab Hub of the dialog Options in the dark theme');
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('tab', { name: 'Messages' })).toBeFocused();
  await expect(dialog.getByLabel('Messages at the bottom right go away')).toHaveValue('0');
  await expect(dialog.getByRole('checkbox', { name: 'Error messages stay until closed' })).toBeChecked();
  await page.keyboard.press('End');
  await expect(dialog.getByRole('tab', { name: 'Defaults' })).toBeFocused();
  await expect(dialog.getByLabel('Open on')).toBeVisible();
  await expectAccessible(page, 'the tab Defaults of the dialog Options');
  await page.keyboard.press('Home');
  await expect(dialog.getByRole('radio', { name: 'English' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await toggleOption(page, 'Light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  // The density of the rows (Options > Lists): compact is lower than normal and still a target of 24 px.
  const row = page.locator('button.row').first();
  const normal = (await row.boundingBox())!.height;
  await setOption(page, 'lists', 'Compact');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect.poll(async () => (await row.boundingBox())!.height).toBeLessThan(normal);
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  await setOption(page, 'lists', 'Roomy');
  await expect.poll(async () => (await row.boundingBox())!.height).toBeGreaterThan(normal);
  await setOption(page, 'lists', 'Normal');
  // The form of the dates (Options > Appearance): each choice shows an example, the choice is kept.
  await setOption(page, 'look', /^Day, month, year \(\d{2}\.\d{2}\.\d{4}\)$/);
  expect(await page.evaluate(() => localStorage.getItem('tasks-desktop.date-format'))).toBe('dmy');
  await setOption(page, 'look', /^As the vault writes them \(\d{4}-\d{2}-\d{2}\)$/);
  await expect(page.locator('html')).not.toHaveAttribute('data-density', /./);

  await viewTab(page, 'Today').click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Options' }).getByRole('menuitem', { name: /Reset the order of the tiles/ })).toBeVisible();
  await expect(page.getByRole('menu', { name: 'Options' }).getByRole('menuitem', { name: /Show hidden tiles/ })).toBeVisible();
});

test('a message stands at the bottom right (in the float of a task at the left) and goes away after the time chosen in Options > Messages', async ({
  page,
}) => {
  const problems = await pair(page, '/#view=list');
  const width = page.viewportSize()!.width;
  const toast = page.locator('.toast');
  // The tests keep messages until closed (fixtures.ts): first the place, then the time of the page.
  // The key waits for a page that is ready (its keys are bound once the list came): pressed again until the form is
  // there, as in app.spec (on a loaded runner the first press came too early).
  const capture = page.getByRole('dialog', { name: 'New task' });
  await expect(async () => {
    if (!(await capture.isVisible())) await page.keyboard.press('c');
    await expect(capture).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await capture.getByLabel('Title').fill(`Toast at the right e2e ${Date.now()}`);
  await capture.locator('select').first().selectOption('lib.nvim');
  await capture.getByRole('button', { name: 'Create', exact: true }).click();
  // The new task opens in its float: there the message stands at the bottom left, the right holds its buttons (Done).
  const float = page.locator('dialog.peek[open]');
  await expect(float).toBeVisible({ timeout: 15_000 });
  await expect(float.locator('.toast')).toBeVisible();
  const inFloat = (await float.locator('.toast').boundingBox())!;
  expect(inFloat.x).toBeLessThan(width / 3);
  await float.locator('button[data-close]').click();
  await expect(float).toHaveCount(0);
  // On the page it stands at the right edge (1rem from it).
  await expect(toast).toBeVisible();
  const box = (await toast.boundingBox())!;
  expect(Math.abs(width - (box.x + box.width) - 16)).toBeLessThan(4);
  expect(box.x).toBeGreaterThan(width / 3);

  // Three seconds chosen: it goes away by itself (the dialog draws it inside while open, the page again after).
  const dialog = await openOptions(page, 'messages');
  const time = dialog.getByLabel('Messages at the bottom right go away');
  await expect(time).toHaveValue('0');
  await time.selectOption('3');
  await closeOptions(page);
  expect(await page.evaluate(() => localStorage.getItem('tasks-desktop.toast-hide'))).toBe('3');
  await expect(toast).toHaveCount(0, { timeout: 8_000 });

  await page.evaluate(() => localStorage.setItem('tasks-desktop.toast-hide', '0'));
  expect(problems).toEqual([]);
});

// Every address and key from before the views were merged still leads to its view, now an inner tab of its page.
test('the addresses of the merged views open the page on their inner tab', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  for (const [view, label, heading] of [
    ['stats', 'Overview', 'Statistics: Overview'],
    ['statsareas', 'Areas', 'Statistics: Areas'],
    ['statshistory', 'History', 'Statistics: History'],
    ['statsfigures', 'Figures', 'Statistics: Figures'],
    ['calendar', 'Calendar', 'Time: Calendar'],
    ['taskcalendar', 'Task calendar', 'Time: Task calendar'],
    ['timeline', 'Timeline', 'Time: Timeline'],
    ['evidence', 'Evidence', 'Knowledge: Evidence'],
    ['learnnotes', 'Notes & sources', 'Knowledge: Notes & sources'],
  ] as const) {
    await page.goto(`/#view=${view}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    await expect(innerTabs(page).locator('[aria-current="page"]')).toHaveText(label);
  }
  // Badges and rewards are one page without a strip; the address of the rewards goes down to them.
  await page.goto('/#view=rewards');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Badges');
  await expect(innerTabs(page)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Badges' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Rewards' })).toBeInViewport();
  // The key of the task calendar, and Back to the page before.
  await page.locator('main').focus();
  await page.keyboard.press('g');
  await page.keyboard.press('k');
  await expect(page).toHaveURL(/#view=taskcalendar/);
  // A phone's width: the strip wraps inside the window.
  await page.setViewportSize({ width: 320, height: 700 });
  const wide = await innerTabs(page).evaluate((el) => [...el.querySelectorAll('a')].every((a) => a.getBoundingClientRect().right <= innerWidth));
  expect(wide).toBe(true);
  await expectAccessible(page, 'the inner tabs, narrow');
  expect(problems).toEqual([]);
});

test('Keys and help stands last in the status bar of every view and shows the keys of the one that is open', async ({ page }) => {
  await pair(page, '/#view=list');
  const help = statusField(page, 'help');
  const places: number[] = [];
  for (const [view, words] of [['List', 'j / k move, o opens'], ['Board', 'h / l change the column'], ['Inbox', 'Priority']] as const) {
    await goTo(page, view);
    await expect(page.locator('footer [data-status]').last()).toHaveAttribute('data-status', 'help');
    const button = help.getByRole('button', { name: 'Keys and help' });
    places.push(Math.round((await button.boundingBox())!.x));
    await button.click();
    await expect(help).toContainText(`Keys of ${view}`);
    await expect(help).toContainText(words);
    await expect(help).toContainText('Palette: find a task or a command');
    await expect(help).toContainText('Areas: 1 Tasks, 2 Plan');
    // Above its button, not over it: a second click closes it.
    const box = (await help.getByRole('group').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await button.boundingBox())!.y);
    if (view === 'Board') await expectAccessible(page, 'the overview of the keys');
    await page.keyboard.press('Escape');
    await expect(help).not.toContainText(`Keys of ${view}`);
  }
  expect(new Set(places).size).toBe(1);
  await help.getByRole('button', { name: 'Keys and help' }).click();
  await help.getByRole('button', { name: 'Documentation ...' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
