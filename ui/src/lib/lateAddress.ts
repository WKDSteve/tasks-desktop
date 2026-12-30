// A change of the filter (the order, the plan and what else a place keeps) reaches the address a moment after it was made
// (`FILTER_SETTLE_MS`, history.ts). A page left before that writes it as it goes, but a reload goes to the address the
// browser took down when it began: Firefox and WebKit open the one of before (measured 2026-12-25). Chrome does the same
// where the address was written only just before the page went: the reload had begun by then. So the page leaves a note
// for its own reload, in the storage of the tab, which addresses of before stand for the last one.

import type { NavHistory } from 'appkit-ui/nav';

/** The key of the note in the storage of the tab. */
export const LATE_KEY = 'tasks-desktop.lateAddress';

/** The part of the storage of the tab the note uses. */
export type NoteStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** What of the window is read; `sessionStorage` may throw (a browser that keeps nothing for the page). */
export interface LateWindow {
  readonly sessionStorage: NoteStorage;
  readonly location: { pathname: string; search: string; hash: string };
}

/** The history of the tab, and the address its last `replaceState` took away (null: none yet). */
export interface WatchedHistory extends NavHistory {
  readonly replaced: string | null;
}

/** `win.history`, remembering which address was replaced last: a reload that begins at that moment may still open it. */
export function watchReplaced(win: { readonly history: NavHistory; readonly location: { hash: string } }): WatchedHistory {
  let replaced: string | null = null;
  return {
    get replaced() {
      return replaced;
    },
    pushState: (data, unused, url) => win.history.pushState(data, unused, url),
    replaceState(data, unused, url) {
      const before = win.location.hash;
      win.history.replaceState(data, unused, url);
      if (win.location.hash !== before) replaced = before;
    },
  };
}

/**
 * The page goes: `flush` writes what still waits into the address. The note names the addresses of before a reload may
 * still open (the one `flush` changed, and `replaced`, the one written over last) and, at its end, the one that counts.
 */
export function leaveAddress(win: LateWindow, flush: () => void, replaced: string | null = null): void {
  const before = [replaced, win.location.hash];
  flush();
  const to = win.location.hash;
  const from = before.filter((hash) => hash !== null && hash !== to);
  try {
    // A page the browser kept whole and showed again may have left a note before: it is over.
    if (from.length === 0) win.sessionStorage.removeItem(LATE_KEY);
    else win.sessionStorage.setItem(LATE_KEY, JSON.stringify([...from, to]));
  } catch {
    // Nothing is kept: the reload opens the address it has.
  }
}

/**
 * The page starts: a reload that came to the address of before gets the one the page had written last. The note is
 * taken in any case and counts for that one reload, so a link opened later, also the same one, says what it says.
 */
export function takeLateAddress(
  win: LateWindow & { readonly history: { readonly state: unknown; replaceState(data: unknown, unused: string, url: string): void } },
  reloaded: boolean,
): void {
  let note: unknown = null;
  try {
    note = JSON.parse(win.sessionStorage.getItem(LATE_KEY) ?? 'null');
    win.sessionStorage.removeItem(LATE_KEY);
  } catch {
    return;
  }
  if (!reloaded || !Array.isArray(note)) return;
  const from = (note as unknown[]).slice(0, -1);
  const to = (note as unknown[]).at(-1);
  if (typeof to !== 'string' || !to.startsWith('#') || !from.includes(win.location.hash)) return;
  win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}${to}`);
}

/** Whether this page was loaded by a reload. */
export function wasReloaded(performance: Pick<Performance, 'getEntriesByType'>): boolean {
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return entry?.type === 'reload';
}
