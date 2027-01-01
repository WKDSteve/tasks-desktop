// The frame of the page from the tests: an area in the rail, a tab of it, a view under "More", an inner tab; and the
// menu bar, which holds actions only (`ui/src/lib/shellAreas.ts` says which view stands where).
import { expect, type Locator, type Page } from '@playwright/test';

export type Area = 'tasks' | 'plan' | 'review' | 'office' | 'lists' | 'documents' | 'learning';

/** The tabs of each area by their names, English and German: a test names a view in either, whatever the page speaks. */
const TABS: Record<Area, string[][]> = {
  tasks: [['Today', 'Heute'], ['List', 'Liste'], ['Board'], ['Inbox', 'Eingang'], ['Saved views', 'Gespeicherte Ansichten'], ['Repos'], ['Repo status', 'Repo-Status']],
  plan: [['Plan'], ['Working order', 'Arbeitsreihenfolge'], ['Project tree', 'Projekt-Baum'], ['Connections', 'Verbindungen']],
  review: [
    ['Acceptance', 'Abnahme'],
    ['Decisions', 'Entscheidungen'],
    ['Statistics', 'Statistik'],
    ['Machines', 'Rechner'],
    ['Finished', 'Erledigt'],
    ['Short report (experimental)', 'Kurzbericht (experimentell)'],
  ],
  office: [['Time', 'Zeit'], ['Meetings'], ['Worktime', 'Arbeitszeit'], ['Reminders', 'Erinnerungen'], ['Contacts', 'Kontakte']],
  lists: [['Lists', 'Listen']],
  documents: [['Reports'], ['Reference works', 'Nachschlagewerke'], ['Look up', 'Nachschlagen']],
  learning: [['Knowledge', 'Wissen'], ['Learning paths', 'Lernpfade']],
};

/** The views that are inner tabs of a page (`ui/src/lib/viewFamilies.ts`), by the tab that leads to the page. */
const INNER: Record<string, string[][]> = {
  Statistics: [['Overview', 'Überblick'], ['Areas', 'Bereiche'], ['History', 'Verlauf'], ['Figures', 'Kennzahlen']],
  Time: [['Calendar', 'Kalender'], ['Task calendar', 'Tasks-Kalender'], ['Timeline', 'Zeitleiste']],
  Knowledge: [['Evidence', 'Nachweise'], ['Notes & sources', 'Notizen & Quellen']],
};

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const oneOf = (names: string | string[]): RegExp => new RegExp(`^(${[names].flat().map(escape).join('|')})$`);

/** The entry of an area in the rail. */
export const railItem = (page: Page, area: Area): Locator => page.locator(`[data-rail="${area}"]`);

/** The strip of the tabs of the area shown. */
export const viewTabs = (page: Page): Locator => page.getByRole('tablist');

/** A field of the status bar (`vault`, `hub`, `claims`, ...), with its popover while that is open. */
export const statusField = (page: Page, id: string): Locator => page.locator(`footer [data-status="${id}"]`);

/** The tab of a view in the strip. */
export const viewTab = (page: Page, name: string | string[]): Locator => viewTabs(page).getByRole('tab', { name: oneOf(name) });

/** The button of the views that are rarely needed, beside the tabs. */
export const moreViews = (page: Page): Locator => page.locator('[data-pop="more-views"] > button');

/** The strip of the inner tabs of the page. */
export const innerTabs = (page: Page): Locator => page.locator('main nav.family');

/** The menu of the bar named `name` (or one of several names). */
export const menuTab = (page: Page, name: string | string[]): Locator => page.getByRole('menuitem', { name: oneOf(name) });

/** Go to an area: nothing to press when it is the one shown. */
export async function goToArea(page: Page, area: Area): Promise<void> {
  const entry = railItem(page, area);
  if ((await entry.getAttribute('aria-current')) === null) await entry.click();
}

/**
 * Go to the view `item` by its name, in English or German: the area in the rail, the tab (or the entry under "More"),
 * the inner tab. Without `area` the area is looked up in `TABS`; the views of the learning plans need it named.
 */
export async function goTo(page: Page, item: string, area?: Area): Promise<void> {
  // the learning plans have an overview of their own, a tab
  const family = area === 'learning' && item === 'Overview' ? undefined : Object.keys(INNER).find((tab) => INNER[tab]!.some((names) => names.includes(item)));
  const wanted = family ?? item;
  const at = area ?? (Object.keys(TABS) as Area[]).find((a) => TABS[a].some((names) => names.includes(wanted))) ?? 'learning';
  const names = TABS[at].find((all) => all.includes(wanted)) ?? [wanted];
  await goToArea(page, at);
  await viewTabs(page).waitFor();
  const tab = viewTab(page, names);
  if ((await tab.count()) > 0) await tab.click();
  else {
    await moreViews(page).click();
    await page.locator('[data-pop="more-views"]').getByRole('link', { name: oneOf(names) }).click();
  }
  if (family) await innerTabs(page).getByRole('link', { name: oneOf(INNER[family]!.find((all) => all.includes(item))!) }).click();
}

export type SideSection = 'views' | 'filters' | 'areas' | 'tags' | 'plans' | 'projects' | 'warnings' | 'period' | 'cut' | 'month' | 'show' | 'people' | 'narrow' | 'lists';

/** A section of the side bar of an area. */
export const sideSection = (page: Page, id: SideSection): Locator => page.locator(`[data-surface="side"] [data-section="${id}"]`);

/** The side bar with the section `id` open: nothing is pressed for what stands open already. */
export async function openSide(page: Page, id: SideSection): Promise<Locator> {
  const section = sideSection(page, id);
  await expect(section).toBeAttached();
  const open = page.locator('[data-shell-open="side"]');
  // A window that just got wide may still have the button of the narrow page: it can go away before it is pressed.
  await expect(async () => {
    if (await open.isVisible()) await open.click({ timeout: 1000 });
    await expect(section).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  if ((await section.getAttribute('open')) === null) await section.locator('summary').first().click();
  await expect(section).toHaveAttribute('open', '');
  return section;
}

/** Tick areas in the side bar, beside those ticked already. */
export async function tickAreas(page: Page, ...areas: string[]): Promise<void> {
  const section = await openSide(page, 'areas');
  for (const area of areas) await section.getByRole('checkbox', { name: new RegExp(`^${escape(area)}( \\(\\d+\\))?$`) }).check();
}

/** The button at the end of the tabs that exports what the view shown draws: as a file, on the clipboard or on paper. */
export const exportButton = (page: Page): Locator => page.locator('[data-pop="export"] > button');

/** The entries of that button while it is open. */
export const exportEntries = (page: Page): Locator => page.getByRole('group', { name: 'Ways to export' });

/** Export what the view shown draws, by the name of the entry. */
export async function exportAs(page: Page, name: string): Promise<void> {
  await exportButton(page).click();
  await exportEntries(page).getByRole('button', { name, exact: true }).click();
}

/** Open "View options" (nothing to press when it is open): how the view shown groups, orders and draws. */
export async function openViewOptions(page: Page): Promise<Locator> {
  const button = page.locator('[data-pop="view-options"] > button');
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  return page.getByRole('group', { name: /^(View options|Ansichtsoptionen)$/ });
}

/** Do something in "View options" and close it again. */
export async function inViewOptions(page: Page, act: (options: Locator) => Promise<unknown>): Promise<void> {
  const options = await openViewOptions(page);
  await act(options);
  await page.locator('[data-pop="view-options"] > button').press('Escape');
  await expect(options).toHaveCount(0);
}

type PlanDisplay = 'Stages' | 'Graph' | 'Compare';
const planDisplay = (options: Locator, as: PlanDisplay): Locator =>
  options.getByRole('group', { name: 'Show the plan as' }).getByRole('button', { name: as });

/** Show the plan as its stages, as a graph or as the comparison. */
export const showPlanAs = (page: Page, as: PlanDisplay): Promise<void> => inViewOptions(page, (options) => planDisplay(options, as).click());

/** The plan is shown as `as`. */
export const expectPlanAs = (page: Page, as: PlanDisplay): Promise<void> =>
  inViewOptions(page, (options) => expect(planDisplay(options, as)).toHaveAttribute('aria-pressed', 'true'));

/** Choose the zoom of the timeline. */
export const zoomTimeline = (page: Page, zoom: string): Promise<void> =>
  inViewOptions(page, (options) => options.locator('select[data-timeline-zoom]').selectOption(zoom).then(() => undefined));

/** Choose the order of the list. */
export const setOrder = (page: Page, order: string | { label: string }): Promise<void> =>
  inViewOptions(page, (options) => options.locator('select[data-sort]').selectOption(order));

/** The order of the list is `order`. */
export const expectOrder = (page: Page, order: string): Promise<void> =>
  inViewOptions(page, (options) => expect(options.locator('select[data-sort]')).toHaveValue(order));

/** The row of the plan `id` in the side bar of the area Plan ('': every task). */
export const planRow = (page: Page, id: string): Locator => sideSection(page, 'plans').locator(`[data-side-row="${id}"]`);

/** The plan view shows the plan `id` ('': none of them, every task). */
export async function expectPlan(page: Page, id: string): Promise<void> {
  if (id === '') await expect(page.locator('[data-plan-shown]')).toHaveCount(0);
  else await expect(page.locator(`[data-plan-shown="${id}"]`)).toBeVisible();
}

/** Show the plan `id` with its row in the side bar ('': every task). A plan just written may still be on its way. */
export async function choosePlan(page: Page, id: string): Promise<void> {
  await openSide(page, 'plans');
  const row = planRow(page, id);
  await expect(row).toBeAttached({ timeout: 15_000 });
  await row.click();
  await expectPlan(page, id);
}

/** Show the page of the project with this title, with its row in the side bar. */
export async function chooseProject(page: Page, title: string): Promise<void> {
  const row = (await openSide(page, 'projects')).getByRole('button', { name: title, exact: true });
  await expect(row).toHaveCount(1, { timeout: 20_000 });
  await row.click();
}

/** Show the checklist `id` with its row in the side bar. */
export async function chooseList(page: Page, id: string): Promise<void> {
  await (await openSide(page, 'lists')).locator(`[data-side-row="${id}"]`).click();
  await expect(page.locator(`[data-lists-shown="${id}"]`)).toBeVisible();
}

/** See that the calendar shows its layer "Time" (side bar, "Show"; in a narrow window a drawer, closed again). */
export async function showTimes(page: Page): Promise<void> {
  const section = sideSection(page, 'show');
  await expect(section).toBeAttached({ timeout: 30_000 });
  const drawer = await page.locator('[data-shell-open="side"]').isVisible();
  await (await openSide(page, 'show')).locator('[data-calendar-time]').check();
  if (!drawer) return;
  await page.keyboard.press('Escape');
  await expect(section).toBeHidden();
}

/**
 * Close the open `menu` with Escape. A hint that stands over one of its entries takes the first press for itself, and
 * whether one stands by then is a matter of its delay: the second press comes only where the menu is still there.
 */
export async function escapeMenu(page: Page, menu: Locator): Promise<void> {
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  // What the press did is drawn.
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done))));
  if ((await menu.count()) > 0) {
    await expect(page.locator('#hint-tip')).toBeHidden();
    await page.keyboard.press('Escape');
  }
  await expect(menu).toHaveCount(0);
}
