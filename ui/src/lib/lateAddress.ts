// A change of the filter (the order, the plan and what else a place keeps) reaches the address a moment after it was made
// (`FILTER_SETTLE_MS`, history.ts). A page left before that writes it as it goes, but a reload goes to the address the
// browser took down when it began: Firefox and WebKit open the one of before (measured 2026-12-25). So the page leaves a
// note for its own reload, in the storage of the tab, which address stands for which.

/** The key of the note in the storage of the tab. */
export const LATE_KEY = 'tasks-desktop.lateAddress';

/** The part of the storage of the tab the note uses. */
export type NoteStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** What of the window is read; `sessionStorage` may throw (a browser that keeps nothing for the page). */
export interface LateWindow {
  readonly sessionStorage: NoteStorage;
  readonly location: { pathname: string; search: string; hash: string };
}

/** The page goes: `flush` writes what still waits into the address; where that changed it, the note says so. */
export function leaveAddress(win: LateWindow, flush: () => void): void {
  const from = win.location.hash;
  flush();
  const to = win.location.hash;
  try {
    // A page the browser kept whole and showed again may have left a note before: it is over.
    if (from === to) win.sessionStorage.removeItem(LATE_KEY);
    else win.sessionStorage.setItem(LATE_KEY, JSON.stringify([from, to]));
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
  const [from, to] = note as unknown[];
  if (typeof to !== 'string' || !to.startsWith('#') || from !== win.location.hash) return;
  win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}${to}`);
}

/** Whether this page was loaded by a reload. */
export function wasReloaded(performance: Pick<Performance, 'getEntriesByType'>): boolean {
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return entry?.type === 'reload';
}
