// A task in a window of its own: the float of a task can be detached into a new window of the same page, which opens
// at that task. The page has no routes in its address (the places of the tab live in `history.state`); the new window
// is told the task in the fragment, `#task=<id>`, which the page takes out of the address at once (as the pairing
// code: the fragment never reaches a server). The web variant keeps it while the window shows the task alone
// (followRoute.svelte.ts).

/** The longest id the fragment is taken for (an id is an area and a name; nothing real is near this). */
const MAX_ID = 300;

/** The fragment that opens the task `id`. */
export function taskRoute(id: string): string {
  return `#task=${encodeURIComponent(id)}`;
}

/**
 * The fragment `hash` with its task part set to `id`, or taken out for null; the other parts of the fragment stay.
 * Empty when nothing is left.
 */
export function withTaskRoute(hash: string, id: string | null): string {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  const rest = text.split('&').filter((part) => part !== '' && part.split('=')[0] !== 'task');
  const parts = id === null ? rest : [taskRoute(id).slice(1), ...rest];
  return parts.length === 0 ? '' : `#${parts.join('&')}`;
}

/** The task a fragment names, or null (another fragment, a broken one, or an id that cannot be one). */
export function routedTask(hash: string): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  for (const part of text.split('&')) {
    const at = part.indexOf('=');
    if (at < 0 || part.slice(0, at) !== 'task') continue;
    let id: string;
    try {
      id = decodeURIComponent(part.slice(at + 1));
    } catch {
      return null;
    }
    id = id.trim();
    // An id is one line of printable text.
    if (id === '' || id.length > MAX_ID || /[\u0000-\u001f\u007f]/.test(id)) return null;
    return id;
  }
  return null;
}

// "Paste an intent" asked for by another app: `tasks-desktop open --intent` opens the page with `#pair=<code>&intent=1`
// (hub `place.rs`). The page opens the dialog once the list is there; the intent itself is never in an address.

/** Does the fragment ask for "Paste an intent"? */
export function routedIntent(hash: string): boolean {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  return text.split('&').includes('intent=1');
}

/** The fragment `hash` without the part that asks for "Paste an intent"; the other parts stay. Empty when nothing is left. */
export function withoutIntentRoute(hash: string): string {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  const rest = text.split('&').filter((part) => part !== '' && part.split('=')[0] !== 'intent');
  return rest.length === 0 ? '' : `#${rest.join('&')}`;
}

// A view in a new tab: a view of the menu is a link to `#view=<name>` (its context menu opens it in a new tab), and a
// middle click (Ctrl+click, Ctrl+Enter) opens the same page in a new window at that view, with the session of the tab.
// The page reads the place of the address at the start and keeps it there (history.ts).

/** The views a fragment may name (the `View` of app.svelte.ts). */
const VIEWS = ['today', 'list', 'board', 'plan', 'workorder', 'inbox', 'abnahme', 'decisions', 'cross', 'tree', 'meetings', 'contacts', 'lists', 'calendar', 'taskcalendar', 'timeline', 'worktime', 'reminders', 'stats', 'statsareas', 'statshistory', 'statsfigures', 'machines', 'done', 'views', 'repos', 'repostatus', 'paths', 'pathmap', 'competences', 'badges', 'rewards', 'evidence', 'learn', 'learnnext', 'learncards', 'learnstats', 'learntime', 'learnnotes', 'reports', 'references', 'lookup', 'brief'] as const;
export type RoutedView = (typeof VIEWS)[number];
/** Every view of the page (the history takes its places from this list too). */
export const ROUTED_VIEWS: readonly RoutedView[] = VIEWS;

/** The fragment that opens the view `view`. */
export function viewRoute(view: RoutedView): string {
  return `#view=${view}`;
}

/** The views whose content can stand alone in a window: the document, without the menu, the rail and the list. */
const ALONE = ['paths', 'reports', 'references', 'lookup'] as const;
export const standsAlone = (view: string): boolean => (ALONE as readonly string[]).includes(view);

/** The fragment that opens one document of `view` alone: `key` names it in the place of the page (history.ts). */
export function documentRoute(view: (typeof ALONE)[number], what: { path?: string; report?: string; file?: string; item?: string }): string {
  const parts = Object.entries(what).filter(([, value]) => value !== undefined && value !== '');
  return `#${[`view=${view}`, ...parts.map(([name, value]) => `${name}=${encodeURIComponent(value as string)}`), 'alone=1'].join('&')}`;
}

/** Does the fragment ask for the document alone? */
export function routedAlone(hash: string): boolean {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  return text.split('&').includes('alone=1');
}

/** The fragment that opens learning path `id` in the view of the paths (read back by history.ts, `routePlace`). */
export function pathRoute(id: string): string {
  return `#view=paths&path=${encodeURIComponent(id)}`;
}
