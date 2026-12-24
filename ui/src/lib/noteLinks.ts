// The links of the note of a calendar entry. The note is untrusted Markdown of a day file (`<area>/TIME/<date>.md`,
// `<area>/STUDY/<date>.md`), so a relative link counts from that folder. The engine lists no references for a note (as
// it does for a report): the page tells the kind of the target by the place of the file in the vault and opens it where
// that kind is shown. A link to anything else (a file beside them, a way out of the vault) stays text. An address with
// `https://` standing as a word of the text is a link too; `[...](https://...)` is the reader's own.

import type { RefTarget, RefWhere } from 'appkit-ui/markdown';
import { reportRoute } from './reportRefs';
import { pathRoute, taskRoute, viewRoute } from './route';

export type NoteTarget =
  /** `done`: the link names the file in the Backlog. */
  | { kind: 'task'; id: string; done: boolean }
  | { kind: 'meeting' | 'contact' | 'path' | 'plan' | 'project' | 'report'; id: string };

/** `link`, seen from the folder `dir` of the vault, as a path of the vault; null for a target that is none or leaves it. */
export function vaultPath(dir: string, link: string): string | null {
  const file = link.split('#')[0] ?? '';
  // a scheme (`mailto:`, `C:`), an absolute path, a path with `\` or a sign no file name has
  if (file === '' || /^([a-z][a-z0-9+.-]*:|\/)/i.test(file) || /[\\\u0000-\u001f\u007f]/.test(file)) return null;
  const out = dir.split('/').filter((part) => part !== '');
  for (const part of file.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') out.push(part);
    else if (out.pop() === undefined) return null;
  }
  return out.join('/');
}

const PLACES: readonly { at: RegExp; kind: Exclude<NoteTarget['kind'], 'task' | 'report'> | 'task' }[] = [
  { at: /^ROADMAP\/tasks\/(.+)$/, kind: 'task' },
  { at: /^ROADMAP\/plans\/(.+)$/, kind: 'plan' },
  { at: /^ROADMAP\/projects\/(.+)$/, kind: 'project' },
  { at: /^ROADMAP\/paths\/(.+)$/, kind: 'path' },
  { at: /^MEETINGS\/(.+)$/, kind: 'meeting' },
  { at: /^CONTACTS\/(.+)$/, kind: 'contact' },
];

/** The name of an item by its file: `<slug>.md`, or `<slug>/<slug>.md` once something was attached to it. */
function slugOf(file: string): string | null {
  const m = /^(?:([^/]+)\/)?([^/]+)\.md$/.exec(file);
  return m?.[2] === undefined || (m[1] !== undefined && m[1] !== m[2]) ? null : m[2];
}

/** What the file `path` of the vault is, or null for one the page shows nowhere. */
export function targetOfFile(path: string): NoteTarget | null {
  const cut = path.indexOf('/');
  if (cut <= 0) return null;
  const area = path.slice(0, cut);
  const rest = path.slice(cut + 1);
  for (const { at, kind } of PLACES) {
    const file = at.exec(rest)?.[1];
    if (file === undefined) continue;
    const slug = slugOf(file);
    if (slug === null) return null;
    return kind === 'task' ? { kind, id: `${area}/${slug}`, done: false } : { kind, id: `${area}/${slug}` };
  }
  const finished = /^Backlog\/(?:TASKS|FEATURES)\/(.+)$/.exec(rest)?.[1];
  if (finished !== undefined) {
    const slug = slugOf(finished)?.replace(/^\d{4}-\d\d-\d\d_/, '') ?? '';
    return slug === '' ? null : { kind: 'task', id: `${area}/${slug}`, done: true };
  }
  const document = /^ROADMAP\/(reports|nachschlagewerke)\/([^/]+)\.md$/.exec(rest);
  if (document === null || document[2] === 'README') return null;
  return { kind: 'report', id: document[1] === 'reports' ? `${area}/${document[2]}` : `${area}/ref/${document[2]}` };
}

/** The fragment a target opens at in a new tab: its own where the page has one, else the view that lists its kind. */
function routeOf(target: NoteTarget): string {
  if (target.kind === 'task') return taskRoute(target.id);
  if (target.kind === 'report') return reportRoute(target.id);
  if (target.kind === 'path') return pathRoute(target.id);
  const id = encodeURIComponent(target.id);
  if (target.kind === 'plan') return `${viewRoute('plan')}&plan=${id}`;
  // no route of their own: the part after the view only keeps two links apart
  if (target.kind === 'project') return `${viewRoute('plan')}&project=${id}`;
  return target.kind === 'meeting' ? `${viewRoute('meetings')}&meeting=${id}` : `${viewRoute('contacts')}&contact=${id}`;
}

/**
 * The links of a note of area `area` as the reader asks for them (`ParseOptions.refs`), and the target of a route for
 * the plain click. `opens` says whether the page can show a target; one it cannot stays text.
 */
export function noteRefs(
  area: string,
  opens: (target: NoteTarget) => boolean,
): { refs: (raw: string, where: RefWhere) => RefTarget | null; target: (href: string) => NoteTarget | null } {
  const byHref = new Map<string, NoteTarget>();
  return {
    refs: (raw, where) => {
      if (where === 'text') return /^https:\/\/\S/i.test(raw) ? { kind: 'web', href: raw, external: true } : null;
      if (where !== 'link' || area === '') return null;
      const path = vaultPath(`${area}/TIME`, raw);
      const target = path === null ? null : targetOfFile(path);
      if (target === null || !opens(target)) return null;
      const href = routeOf(target);
      byHref.set(href, target);
      return { kind: target.kind, href };
    },
    target: (href) => byHref.get(href) ?? null,
  };
}

/** The text of a note for the reader: a line typed on its own stays one (Markdown would join it to the line before). */
export function noteLines(note: string): string {
  return note.replace(/(\S)[ \t]*\r?\n(?=[ \t]*\S)/g, '$1  \n');
}
