// The frame of the page from the tests: an area in the rail, a tab of it, a view under "More", an inner tab; and the
// menu bar, which holds actions only (`ui/src/lib/shellAreas.ts` says which view stands where).
import type { Locator, Page } from '@playwright/test';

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

/** Open the menu that exports what the view shown draws: as a file, on the clipboard or on paper. */
export async function openExportMenu(page: Page): Promise<void> {
  await menuTab(page, ['Project', 'Projekt']).click();
}
