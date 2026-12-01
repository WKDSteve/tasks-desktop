// The references of a report as the Markdown reader of the kit asks for them (`ParseOptions.refs` of appkit-ui): the
// engine's table (`tasks.report` `refs`: the raw string as it stands in the text, its kind and target, only targets that
// exist, WEB-13) is looked up by the raw string the reader found in a code span, a word or a link address. Each kind
// gets a route of this page, so a middle click opens it in a new tab; a plain click is the page's (`targetOf`).

import type { RefTarget } from 'appkit-ui/markdown';
import type { ReportRef } from './contract';
import { viewOfKind } from './docViews';
import { taskRoute } from './route';

/** What a click on a reference opens. */
export type RefAction =
  | { kind: 'task'; id: string; done: boolean }
  | { kind: 'report'; id: string }
  | { kind: 'file'; path: string }
  | { kind: 'rule'; id: string };

/** The fragment that opens the report or reference work `id` in its view (a reference work is `<area>/ref/<name>`). */
export function reportRoute(id: string): string {
  const view = /^[^/]+\/ref\//.test(id) ? 'references' : 'reports';
  return `#view=${view}&report=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
}

/** The view a report id is read in. */
export function viewOfReport(id: string): ReturnType<typeof viewOfKind> {
  return viewOfKind(/^[^/]+\/ref\//.test(id) ? 'reference' : 'report');
}

/**
 * The page of a commit on GitHub, as the engine gave it (`url`, only for a repository `commit-links.json` of the vault
 * names): an address of `github.com` that ends in the commit, else null. The page builds no address itself (WEB-13); it
 * only refuses one that is not GitHub's.
 */
export function commitUrl(ref: ReportRef): string | null {
  if (ref.kind !== 'commit' || typeof ref.url !== 'string') return null;
  return /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}\/commit\/[0-9a-f]{7,40}$/.test(ref.url)
    ? ref.url
    : null;
}

/** What the reference `ref` opens in the page, or null for one it does not follow (a commit opens GitHub instead). */
export function actionOf(ref: ReportRef): RefAction | null {
  if (ref.kind === 'task' && ref.target) return { kind: 'task', id: ref.target, done: ref.done === true };
  if (ref.kind === 'report' && ref.target) return { kind: 'report', id: ref.target };
  if (ref.kind === 'file' && ref.target) return { kind: 'file', path: ref.target };
  if (ref.kind === 'rule' && ref.target) return { kind: 'rule', id: ref.target };
  return null;
}

/**
 * The route of an action: the place a new tab opens. A file is the report it stands in with `&file=<path>` (the file
 * view of the concept, K4; until it is built, the new tab shows the report); a rule is the report with its float open
 * (`&rule=<ID>`).
 */
function routeOf(action: RefAction, report: string): string {
  if (action.kind === 'task') return taskRoute(action.id);
  if (action.kind === 'report') return reportRoute(action.id);
  if (action.kind === 'rule') return `${reportRoute(report)}&rule=${encodeURIComponent(action.id)}`;
  return `${reportRoute(report)}&file=${encodeURIComponent(action.path).replace(/%2F/gi, '/')}`;
}

/**
 * The text of a rule without its first heading when that heading names the rule (`` #### `ABC-12` - Title ``): the
 * float says id and title in its own head already.
 */
export function ruleBody(text: string, id: string): string {
  const lines = text.replace(/^\n+/, '').split('\n');
  const first = lines[0] ?? '';
  if (/^#{1,6}\s/.test(first) && first.includes(id)) return lines.slice(1).join('\n').replace(/^\n+/, '');
  return text;
}

/**
 * The table of a report as the reader's `refs`: the raw string to the kind and the route; null for what the engine did
 * not list (a typo stays text). `actions` gets each route's action, for the plain click. A commit with its address on
 * GitHub is an external target: the reader draws it as a link to a new tab, the page is not asked.
 */
export function refsOf(
  refs: readonly ReportRef[],
  report: string,
): { refs: (raw: string) => RefTarget | null; action: (href: string) => RefAction | null } {
  const byRaw = new Map<string, { target: RefTarget; action: RefAction }>();
  const byHref = new Map<string, RefAction>();
  const external = new Map<string, RefTarget>();
  for (const ref of refs) {
    const url = commitUrl(ref);
    if (url !== null) {
      if (!external.has(ref.raw)) external.set(ref.raw, { kind: 'commit', href: url, external: true });
      continue;
    }
    const action = actionOf(ref);
    if (action === null || byRaw.has(ref.raw)) continue;
    const href = routeOf(action, report);
    byRaw.set(ref.raw, { target: { kind: action.kind, href }, action });
    if (!byHref.has(href)) byHref.set(href, action);
  }
  return {
    refs: (raw) => byRaw.get(raw)?.target ?? external.get(raw) ?? null,
    action: (href) => byHref.get(href) ?? null,
  };
}
