// Back and Forward in the browser: the view and the open task are the places of the page, and each place the
// person reaches is an entry of the history of the tab (the kit's `installNav`). The state sits in
// `history.state`; the view and the open task are also in the fragment of the address (`#view=list&open=<id>`), so
// that a reload, a copied address and a link opened in a new tab show the same place. A window of one task keeps its
// own fragment (`#task=<id>`, route.ts): while the page is one, the address is left to it.
//
// The filter of the list belongs to a place too: each entry keeps the filter its place had when it was left, Back and
// Forward set it again. A change of the filter is no step of its own: it is written into the entry of the place
// (a moment after the last change, so that typing in the search box does not write at every key). It is in the
// address as well (`&filter=...`, while it is short enough): a copied link and a new tab show the same filter.
//
// The same holds for the plan chosen in the plan view, the order of the list and the field and order of the
// statistics: kept with the place, set again by Back and Forward, no step of their own. A link needs the plan and the
// order (`&plan=...`, `&sort=...`); the field of the statistics is kept in the entry only. A value the page does not
// know (an order of a newer page, a field gone) leaves the state as it is.

import { installNav, type Nav, type NavAddress, type NavHistory, type NavWindow } from 'appkit-ui/nav';
import type { Route } from 'appkit-ui/route';
import type { View } from './app.svelte';
import { filterOfText, filterText, type Filter } from './filter';
import { parseSort, type SortWord } from './sort';
import { STAT_DIMS, STAT_SORTS, type StatDim, type StatSort } from './stats';
import { ROUTED_VIEWS, type RoutedView } from './route';

const VIEWS: readonly string[] = ROUTED_VIEWS;
// The views of the page and those a route and the history take are one list: a view missing here would be a place
// that Back skips (it was, for three of them).
const sameViews: [View] extends [RoutedView] ? ([RoutedView] extends [View] ? true : never) : never = true;
void sameViews;

/** The route of a place: its view, and the task open in it. Whether it is looked at in the popup is not kept. */
export function placeRoute(place: Place): Route {
  return {
    view: place.view,
    ...(place.selectedId !== null ? { open: place.selectedId } : {}),
    // The open task fills the page (a tab of its own).
    ...(place.selectedId !== null && place.full ? { full: '1' } : {}),
    // A filter with nothing on is no part of the address (an address without one keeps the filter the page has).
    ...(place.filter !== undefined && place.filter !== '{}' ? { filter: place.filter } : {}),
    // The plan view of all plans and the plan's order are what a page shows without a word: no part of the address.
    ...(place.plan !== undefined && place.plan !== '' ? { plan: place.plan } : {}),
    ...(place.sort !== undefined && place.sort !== 'default' ? { sort: place.sort } : {}),
    // The learning path shown: a link (a box of the competence map opened in a new tab) names it.
    ...(place.view === 'paths' && place.path !== undefined && place.path !== '' ? { path: place.path } : {}),
    // The document read in the tab Documents: a link (a reference middle-clicked into a new tab) names it.
    ...((place.view === 'reports' || place.view === 'references') && place.report !== undefined && place.report !== ''
      ? { report: place.report }
      : {}),
    // ...and the rule open in its float over it
    ...((place.view === 'reports' || place.view === 'references') && place.rule !== undefined && place.rule !== ''
      ? { rule: place.rule }
      : {}),
    // ...and the file of it shown in the reader (a file a reference names, or one of the folders beside it)
    ...((place.view === 'reports' || place.view === 'references') && place.file !== undefined && place.file !== ''
      ? { file: place.file }
      : {}),
    // The entry read in Look up.
    ...(place.view === 'lookup' && place.item !== undefined && place.item !== '' ? { item: place.item } : {}),
  };
}

/** The place a route names, or null (no view, or a name that is no view). */
export function routePlace(route: Record<string, string>): Place | null {
  const view = route.view;
  if (view === undefined || !VIEWS.includes(view)) return null;
  return {
    view: view as View,
    selectedId: route.open ?? null,
    ...(route.open !== undefined && route.full === '1' ? { full: true as const } : {}),
    ...(route.filter !== undefined ? { filter: route.filter } : {}),
    ...(route.plan !== undefined ? { plan: route.plan } : {}),
    ...(route.sort !== undefined ? { sort: route.sort } : {}),
    ...(route.path !== undefined ? { path: route.path } : {}),
    ...(route.report !== undefined ? { report: route.report } : {}),
    // a link to a document names its rule when the float is open; one without names none (the float is closed)
    ...(route.report !== undefined || route.rule !== undefined ? { rule: route.rule ?? '' } : {}),
    // the same for the file shown in the reader
    ...(route.report !== undefined || route.file !== undefined ? { file: route.file ?? '' } : {}),
    ...(route.item !== undefined ? { item: route.item } : {}),
  };
}

/**
 * The address of the page as the history keeps it; `solo`: the page is a window of one task now; `alone`: it shows one
 * document alone, which the address says too (a reload stays it).
 */
export function placeAddress(location: NavAddress<Place>['location'], solo: () => boolean, alone: () => boolean = () => false): NavAddress<Place> {
  return {
    location,
    toRoute: (place) => (solo() ? null : { ...placeRoute(place), ...(alone() ? { alone: '1' } : {}) }),
    fromRoute: routePlace,
  };
}

/**
 * Where the person is: a view, the task that is open in it (if any), and whether that task is looked at in the popup
 * over the view. `peek` is there only when it is true: a place without it is one from before the popup.
 */
export interface Place {
  view: View;
  selectedId: string | null;
  peek?: true;
  /** The open task fills the page in place of the view (a pinned tab). There only when it is true. */
  full?: true;
  /** The filter of the list at this place (`filterText`); missing in a place from before it was kept: left as it is. */
  filter?: string;
  /** The plan chosen in the plan view (`''`: every task); missing: left as it is. */
  plan?: string;
  /** The order of the list (a word of `SORTS`); missing or a word this page does not know: left as it is. */
  sort?: string;
  /** The field and the order of the statistics, `<dim>:<sort>`; missing or unknown: left as it is. */
  stats?: string;
  /** The learning path shown in the view of the paths; missing: left as it is. */
  path?: string;
  /** The document read in the tab Documents; missing: left as it is. */
  report?: string;
  /** The rule open in its float over that document ('': none); missing: left as it is. */
  rule?: string;
  /** The file of that document shown in the reader, relative to the vault ('': none); missing: left as it is. */
  file?: string;
  /** The entry read in Look up; missing: left as it is. */
  item?: string;
}

/** What a place keeps besides where it is: the filter, the plan, the order, the statistics. */
type Kept = Required<Pick<Place, 'filter' | 'plan' | 'sort' | 'stats' | 'path' | 'report' | 'rule' | 'file' | 'item'>>;
const KEPT = ['filter', 'plan', 'sort', 'stats', 'path', 'report', 'rule', 'file', 'item'] as const;

function keptOf(app: HistoryApp): Kept {
  return {
    filter: filterText(app.filter),
    plan: app.planChoice,
    sort: app.sort,
    stats: `${app.statsDim}:${app.statsSort}`,
    path: app.pathChoice,
    report: app.reportChoice,
    rule: app.ruleChoice,
    file: app.reportFileChoice,
    item: app.lookupChoice,
  };
}

/** The field and order of the statistics `text` names, or null for a text this page does not know. */
function statsOf(text: string): { dim: StatDim; sort: StatSort } | null {
  const [dim = '', sort = ''] = text.split(':');
  if (!(STAT_DIMS as readonly string[]).includes(dim) || !(STAT_SORTS as readonly string[]).includes(sort)) return null;
  return { dim: dim as StatDim, sort: sort as StatSort };
}

export function isPlace(value: unknown): value is Place {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.view === 'string' &&
    VIEWS.includes(v.view) &&
    (v.selectedId === null || typeof v.selectedId === 'string') &&
    (v.peek === undefined || v.peek === true) &&
    (v.full === undefined || v.full === true) &&
    KEPT.every((key) => v[key] === undefined || typeof v[key] === 'string')
  );
}

/** What the history needs of the app. */
export interface HistoryApp {
  view: View;
  selectedId: string | null;
  /** The open task is looked at in the popup over the view. */
  peeking: boolean;
  /** The open task fills the page in place of the view (`openTaskFull`). */
  readonly full?: boolean;
  /** The filter of the list: kept with the place, set again by Back and Forward. */
  filter: Filter;
  /** The plan chosen in the plan view, the order of the list, the field and order of the statistics: kept the same way. */
  planChoice: string;
  /** The learning path chosen in the view of the paths: kept the same way. */
  pathChoice: string;
  /** The document read in the tab Documents: kept the same way. */
  reportChoice: string;
  /** The rule open in its float over it: kept the same way. */
  ruleChoice: string;
  /** The file of it shown in the reader: kept the same way. */
  reportFileChoice: string;
  /** The entry read in Look up: kept the same way. */
  lookupChoice: string;
  sort: SortWord;
  setSort(word: SortWord): void;
  statsDim: StatDim;
  statsSort: StatSort;
  setStats(dim: StatDim, sort: StatSort): void;
  tasks: readonly { id: string }[];
  setView(view: View): void;
  /** Whether the view changed by a fall back of the start (a view this engine cannot show) since the last call. */
  takeFallBack?(): boolean;
  select(id: string | null): void;
  /**
   * The task of a place is not in the list: when the list is not read yet it is opened once it is (true). Called with
   * `null` for a place that waits for no task. A page without it leaves such a place as the view alone.
   */
  awaitOpen?(id: string | null, full?: boolean): boolean;
  peek(id: string): void;
  openTaskFull?(id: string): void;
  closePeek(): void;
}

export interface AppHistory {
  /** The app may have changed its place or what it keeps: record it. Called whenever the view, the selection, the filter, the plan, the order or the statistics changed. */
  sync(): void;
  /** The page goes: write what still waits for its moment into the entry of the place, now. */
  flush(): void;
  stop(): void;
}

/** How long the filter has to stay before it is written into the entry of the place. */
export const FILTER_SETTLE_MS = 400;

/** The timers the history waits with (the window's; a test gives its own). */
export interface HistoryTimers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const windowTimers: HistoryTimers = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** The same place, what it keeps aside. */
function samePlace(a: Place, b: Place): boolean {
  return a.view === b.view && a.selectedId === b.selectedId && a.peek === b.peek && a.full === b.full;
}

/** The same place keeps the same filter, plan, order and statistics. */
function sameKept(a: Place, b: Place): boolean {
  return KEPT.every((key) => a[key] === b[key]);
}

/** Set what `place` keeps; a value missing (an older entry) or one this page does not know leaves the state as it is. */
function applyKept(app: HistoryApp, place: Place): void {
  if (place.filter !== undefined && place.filter !== filterText(app.filter)) app.filter = filterOfText(place.filter);
  if (place.plan !== undefined && place.plan !== app.planChoice) app.planChoice = place.plan;
  if (place.path !== undefined && place.path !== app.pathChoice) app.pathChoice = place.path;
  if (place.report !== undefined && place.report !== app.reportChoice) app.reportChoice = place.report;
  if (place.rule !== undefined && place.rule !== app.ruleChoice) app.ruleChoice = place.rule;
  if (place.file !== undefined && place.file !== app.reportFileChoice) app.reportFileChoice = place.file;
  if (place.item !== undefined && place.item !== app.lookupChoice) app.lookupChoice = place.item;
  if (place.sort !== undefined) {
    const word = parseSort(place.sort);
    if ((word !== 'default' || place.sort === 'default') && word !== app.sort) app.setSort(word);
  }
  if (place.stats !== undefined) {
    const stats = statsOf(place.stats);
    if (stats && (stats.dim !== app.statsDim || stats.sort !== app.statsSort)) app.setStats(stats.dim, stats.sort);
  }
}

export function installAppHistory(
  app: HistoryApp,
  win: NavWindow & { history: NavHistory },
  address?: NavAddress<Place>,
  timers: HistoryTimers = windowTimers,
): AppHistory {
  let last: Place | null = null;
  /** A link's task is awaited: when it opens, the entry of the link takes it (it is no new step). */
  let waiting = false;
  /** A change of the filter waiting to be written into the entry of the place. */
  let settling: unknown = null;
  const settle = (): void => {
    if (settling === null) return;
    timers.clearTimeout(settling);
    settling = null;
  };
  const nav: Nav<Place> = installNav<Place>({
    history: win.history,
    window: win,
    isState: isPlace,
    ...(address ? { address } : {}),
    restore(place) {
      // A filter still waiting belongs to the entry that is left: it is not written into the one come to.
      settle();
      app.setView(place.view);
      // The view the page went to: another one where it could not show the place's (the history of the statistics
      // without the engine's series). The entry then takes that view.
      const view = app.view;
      // A task that is gone cannot be opened: the place is the view alone, and takes the entry it came from.
      const open = place.selectedId !== null && app.tasks.some((t) => t.id === place.selectedId);
      app.select(open ? place.selectedId : null);
      // A link with a task the list does not have yet (it is being read): the task opens when the list is there.
      const awaiting = !open && place.selectedId !== null && (app.awaitOpen?.(place.selectedId, place.full === true) ?? false);
      if (!awaiting) app.awaitOpen?.(null);
      waiting = awaiting;
      // Back closes the popup of the place it leaves, Forward opens it again.
      const peek = open && place.peek === true;
      if (peek && place.selectedId !== null) app.peek(place.selectedId);
      else app.closePeek();
      const full = open && place.full === true;
      if (full && place.selectedId !== null) app.openTaskFull?.(place.selectedId);
      // What the place keeps; a place from before a state was kept leaves that state as it is.
      applyKept(app, place);
      const kept = keptOf(app);
      last = { view, selectedId: open ? place.selectedId : null, ...(peek ? { peek: true as const } : {}), ...(full ? { full: true as const } : {}), ...kept };
      if (view !== place.view || (!open && place.selectedId !== null) || KEPT.some((key) => place[key] !== kept[key])) nav.record(last, { replace: true });
    },
  });
  /** Write a change still waiting into the entry of its place. */
  const flush = (): void => {
    if (settling === null || last === null) return;
    settle();
    nav.record(last, { replace: true });
  };
  return {
    sync() {
      // A view the start fell back from is no place the person went to: its entry takes the view shown instead.
      const fellBack = app.takeFallBack?.() ?? false;
      const now: Place = {
        view: app.view,
        selectedId: app.selectedId,
        ...(app.peeking && app.selectedId !== null ? { peek: true as const } : {}),
        ...(app.full && app.selectedId !== null ? { full: true as const } : {}),
        ...keptOf(app),
      };
      if (last !== null && samePlace(last, now)) {
        if (sameKept(last, now)) {
          // The same place: the kit puts the address back where another part of the page changed it (a window of one
          // task that becomes a page of views). A filter still waiting is written when its moment has passed.
          if (settling === null) nav.record(now);
          return;
        }
        // Only what the place keeps changed: its entry takes it, once it has stayed a moment.
        last = now;
        settle();
        settling = timers.setTimeout(() => {
          settling = null;
          if (last !== null) nav.record(last, { replace: true });
        }, FILTER_SETTLE_MS);
        return;
      }
      // Another place: the entry left keeps the filter it had last.
      flush();
      // The open task vanished by itself (finished, moved away): that place is left, not a new step.
      const vanished =
        last !== null &&
        last.selectedId !== null &&
        now.selectedId === null &&
        last.view === now.view &&
        !app.tasks.some((t) => t.id === last?.selectedId);
      const arrived = waiting && now.selectedId !== null && last !== null && last.view === now.view;
      if (arrived || now.selectedId === null) waiting = waiting && now.selectedId === null;
      nav.record(now, vanished || fellBack || arrived ? { replace: true } : undefined);
      last = now;
    },
    flush,
    stop: () => {
      settle();
      nav.stop();
    },
  };
}
