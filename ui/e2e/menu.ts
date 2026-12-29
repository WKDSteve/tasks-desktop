// The menu bar from the tests: the tab View shows the view that is shown as its `current` ("View, current: Today"), so
// it is found by the start of its name, and a view of another tab (Plan, Check) or of the submenu More is chosen where it is.
import type { Locator, Page } from '@playwright/test';

/**
 * Where a view of the page is in the menu bar (English and German names): the tab Plan or Check, or the tab View with
 * its submenu More. A view not named here is a daily view of the tab View. Tests name the view and say 'View' as they
 * always did; `chooseFromMenu` finds the real place.
 */
const PLAN = ['Plan', 'Planen'];
// The English name is Review, not Check: a tab that starts with c takes the letter of the shortcut for a new task.
const CHECK = ['Review', 'Prüfen'];
const MORE = ['More', 'Mehr'];
const WHERE: Record<string, { tab: string[]; sub?: string[] }> = {
  Plan: { tab: PLAN },
  'Project tree': { tab: PLAN },
  'Projekt-Baum': { tab: PLAN },
  Connections: { tab: PLAN },
  Verbindungen: { tab: PLAN },
  Acceptance: { tab: CHECK },
  Abnahme: { tab: CHECK },
  Statistics: { tab: CHECK },
  Statistik: { tab: CHECK },
  Finished: { tab: CHECK },
  Erledigt: { tab: CHECK },
  'Saved views': { tab: ['View', 'Ansicht'], sub: MORE },
  'Gespeicherte Ansichten': { tab: ['View', 'Ansicht'], sub: MORE },
  Repos: { tab: ['View', 'Ansicht'], sub: MORE },
  'Repo status': { tab: ['View', 'Ansicht'], sub: MORE },
  Repostatus: { tab: ['View', 'Ansicht'], sub: MORE },
};

/**
 * The views that are inner tabs of a page (`ui/src/lib/viewFamilies.ts`), by their English and German names: the entry of
 * the menu that leads to the page, then the tab in it.
 */
const INNER: Record<string, string[]> = {
  ...Object.fromEntries(['Overview', 'Überblick', 'Areas', 'Bereiche', 'History', 'Verlauf', 'Figures', 'Kennzahlen'].map((v) => [v, ['Statistics', 'Statistik']])),
  ...Object.fromEntries(['Calendar', 'Kalender', 'Task calendar', 'Tasks-Kalender', 'Timeline', 'Zeitleiste'].map((v) => [v, ['Time', 'Zeit']])),
  ...Object.fromEntries(['Evidence', 'Nachweise', 'Notes & sources', 'Notizen & Quellen'].map((v) => [v, ['Knowledge', 'Wissen']])),
};

/** The strip of the inner tabs of the page. */
export const innerTabs = (page: Page): Locator => page.locator('main nav.family');

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The tab of the bar named `name` (or one of several names), with or without the word of its `current`. */
export const menuTab = (page: Page, name: string | string[]): Locator =>
  page.getByRole('menuitem', { name: new RegExp(`^(${[name].flat().map(escape).join('|')})(,|$)`) });

/** A submenu of the open menu, with or without the word of its `current`. */
export const submenu = (page: Page, name: string | string[]): Locator =>
  page.getByRole('menuitem', { name: new RegExp(`^(${[name].flat().map(escape).join('|')})(,|$)`) });

/** Open the menu `menu` and choose the view `item`, in the tab and the submenu it sits in (`WHERE`). */
export async function chooseFromMenu(page: Page, menu: string, item: string): Promise<void> {
  const family = INNER[item];
  const entry = family?.[0] ?? item;
  const place = menu === 'View' || menu === 'Ansicht' ? WHERE[entry] : undefined;
  await menuTab(page, place?.tab ?? menu).click();
  const radio = page.getByRole('menuitemradio', { name: family ? new RegExp(`^(${family.join('|')})$`) : item, exact: true });
  // A view of a submenu is not in the page until the submenu is open; one that stands alone (a submenu with one view
  // left is a plain entry, as Repos in the web variant) is there at once.
  if (place?.sub !== undefined && (await radio.count()) === 0) await submenu(page, place.sub).click();
  await radio.click();
  if (family) await innerTabs(page).getByRole('link', { name: item, exact: true }).click();
}

/** Open the submenu Export of the tab View: what the view shown draws, as a file, on the clipboard or on paper. */
export async function openExportMenu(page: Page): Promise<void> {
  await menuTab(page, 'View').click();
  await submenu(page, 'Export').click();
}
