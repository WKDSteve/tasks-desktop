// What the tab Lists does with the app: read the entries a filter lets through (every page, for an export), make an
// entry (and the first list, when the vault has none yet), take a picture off the clipboard. It lives beside the view
// (not in `app.svelte.ts`) so the start of the page does not carry it. The rules of the lists (the `#tags` of a line,
// the filter, the order) are the engine's (WEB-13): the page sends what was typed and shows what comes back.

import type { App } from './app.svelte';
import type { ChecklistQuery, Op } from './api';
import type { ChecklistEntry } from './contract';
import type { Lang } from './i18n';

/** The pages (100 entries each) an export reads at most. */
export const CHECKLIST_PAGES = 20;

/** The filter of the tab as the person set it; empty fields filter nothing. */
export interface ChecklistFilter {
  q: string;
  tag: string;
  since: string;
  until: string;
  state: 'all' | 'open' | 'done';
}

export const NO_CHECKLIST_FILTER: ChecklistFilter = { q: '', tag: '', since: '', until: '', state: 'all' };

/** The question of `checklist` for list `id` and `filter`: only the fields that filter something. */
export function checklistQuery(id: string, filter: ChecklistFilter, page: { limit?: number; offset?: number } = {}): ChecklistQuery {
  const q = filter.q.trim();
  return {
    id,
    ...(q !== '' ? { q } : {}),
    ...(filter.tag !== '' ? { tag: filter.tag } : {}),
    ...(filter.since !== '' ? { since: filter.since } : {}),
    ...(filter.until !== '' ? { until: filter.until } : {}),
    ...(filter.state !== 'all' ? { state: filter.state } : {}),
    ...page,
  };
}

/** Whether `filter` filters anything. */
export function filtering(filter: ChecklistFilter): boolean {
  return filter.q.trim() !== '' || filter.tag !== '' || filter.since !== '' || filter.until !== '' || filter.state !== 'all';
}

/** Every entry of list `id` that `filter` lets through, all pages (an export); `total` is the engine's count. */
export async function checklistAll(
  app: App,
  id: string,
  filter: ChecklistFilter,
  signal?: AbortSignal,
): Promise<{ items: ChecklistEntry[]; matching: number }> {
  const items: ChecklistEntry[] = [];
  let matching = 0;
  let offset: number | undefined = 0;
  for (let page = 0; page < CHECKLIST_PAGES && offset !== undefined; page += 1) {
    const answer = await app.env.hub.checklist(checklistQuery(id, filter, { limit: 100, offset }), signal);
    items.push(...answer.items);
    matching = answer.matching;
    offset = answer.next_offset;
  }
  return { items, matching };
}

/**
 * The id of the first list of a vault, made when the first entry is typed into a vault without one: a fixed id per
 * language (the slug of its name), so the entry can be added in the same request.
 */
export function firstListId(lang: Lang): string {
  return lang === 'de' ? '_list-schnellliste' : '_list-quick-list';
}

/**
 * The operations that add an entry with `title` to list `list`; with `list` null, the first list (`firstTitle`) is made
 * in the same request. `title` goes as typed: its `#words` become tags in the engine.
 */
export function addOps(list: string | null, title: string, firstTitle: string, lang: Lang): { ops: Op[]; list: string } {
  const target = list ?? firstListId(lang);
  const ops: Op[] = [];
  if (list === null) ops.push({ op: 'checklist_new', title: firstTitle, id: target });
  ops.push({ op: 'entry_add', list: target, title });
  return { ops, list: target };
}

/** How long after the last change of an open entry's fields they are written by themselves (a pause in typing). */
export const AUTOSAVE_MS = 800;

/** The tags typed into the field of an entry: words apart by blanks or commas, a leading `#` dropped, each once. */
export function tagsOfInput(text: string): string[] {
  const out: string[] = [];
  for (const word of text.split(/[\s,]+/)) {
    const tag = word.replace(/^#+/, '').toLowerCase();
    if (tag !== '' && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/** The first picture among the files of a paste (a screenshot copied, an image copied in a browser); null: none. */
export function pastedImage(data: Pick<DataTransfer, 'files'> | null): File | null {
  for (const file of Array.from(data?.files ?? [])) {
    if (file.type.startsWith('image/')) return file;
  }
  return null;
}

/** The name a pasted picture gets as a file: the browser names every one `image.png`. */
export function pastedName(file: File, at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const ext = file.type === 'image/jpeg' ? 'jpg' : (file.type.split('/')[1] ?? 'png').replace(/[^a-z0-9]/g, '') || 'png';
  return `pasted-${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.${ext}`;
}

/** The part of a list an entry stands in: the favorites on top (`entry_favorite`) or the others below them. */
function part(entry: Pick<ChecklistEntry, 'favorite'>): boolean {
  return entry.favorite === true;
}

/** The entry a nested one stands under (`parent` of the tree the engine gives, capability `entry_nest`); '' at the top. */
function parentOf(entry: Pick<ChecklistEntry, 'parent'>): string {
  return entry.parent ?? '';
}

/**
 * The write that moves entry `id` one place up (-1) or down (+1) among its siblings shown (the entries under the same
 * parent; in a list without nesting, all of them): before the one above it, or after the one below it. Null at the
 * edge of its siblings shown, at the edge of its part (a favorite stays among the favorites, the engine refuses a move
 * across), or for an id that is not shown. The order itself is the engine's (capability `entry_order`): the page names
 * the neighbour, the engine finds the rank; the children of a moved entry go along in the tree.
 */
export function stepOp(
  entries: readonly Pick<ChecklistEntry, 'id' | 'etag' | 'favorite' | 'parent'>[],
  id: string,
  delta: -1 | 1,
): Op | null {
  const at = entries.findIndex((e) => e.id === id);
  const moved = entries[at];
  if (at < 0 || !moved) return null;
  let next: (typeof entries)[number] | undefined;
  for (let i = at + delta; i >= 0 && i < entries.length; i += delta) {
    const e = entries[i];
    if (e && parentOf(e) === parentOf(moved)) {
      next = e;
      break;
    }
  }
  if (!next || part(next) !== part(moved)) return null;
  return delta < 0
    ? { op: 'entry_move', id, before: next.id, if_match: moved.etag }
    : { op: 'entry_move', id, after: next.id, if_match: moved.etag };
}

/**
 * The write that puts entry `id` before or after entry `target` (a drop); null when nothing would change, `target`
 * stands in the other part (the favorites and the others) or under another parent (a drop moves among siblings; the
 * nesting changes with `nestOp`).
 */
export function dropOp(
  entries: readonly Pick<ChecklistEntry, 'id' | 'etag' | 'favorite' | 'parent'>[],
  id: string,
  target: string,
  place: 'before' | 'after',
): Op | null {
  const from = entries.findIndex((e) => e.id === id);
  const to = entries.findIndex((e) => e.id === target);
  const moved = entries[from];
  const other = entries[to];
  if (from < 0 || to < 0 || id === target || !moved || !other || part(other) !== part(moved)) return null;
  if (parentOf(other) !== parentOf(moved)) return null;
  // Already there: right before the entry below it, right after the entry above it.
  if ((place === 'before' && to === from + 1) || (place === 'after' && to === from - 1)) return null;
  return place === 'before'
    ? { op: 'entry_move', id, before: target, if_match: moved.etag }
    : { op: 'entry_move', id, after: target, if_match: moved.etag };
}

/**
 * The write that nests entry `id` one level in (`in`: under the nearest entry above it with the same parent) or takes it
 * one level out (`out`: under its parent's parent, or to the top). Null when there is nothing above it at its level, it
 * stands at the top already, or the id is not shown. The rules (a loop, the deepest level) are the engine's
 * (capability `entry_nest`): what it refuses is said, not guessed here.
 */
export function nestOp(
  entries: readonly Pick<ChecklistEntry, 'id' | 'etag' | 'parent'>[],
  id: string,
  way: 'in' | 'out',
): Op | null {
  const at = entries.findIndex((e) => e.id === id);
  const entry = entries[at];
  if (at < 0 || !entry) return null;
  if (way === 'out') {
    if (entry.parent === undefined) return null;
    const up = entries.find((e) => e.id === entry.parent);
    return { op: 'entry_set', id, parent: up ? parentOf(up) : '', if_match: entry.etag };
  }
  for (let i = at - 1; i >= 0; i -= 1) {
    const e = entries[i];
    if (e && parentOf(e) === parentOf(entry)) return { op: 'entry_set', id, parent: e.id, if_match: entry.etag };
  }
  return null;
}

/** What can be done to the entries chosen at once (the selection of the tab Lists). */
export type BulkAction =
  | { kind: 'delete' }
  | { kind: 'done'; done: boolean }
  | { kind: 'favorite'; favorite: boolean }
  | { kind: 'relist'; list: string };

/** The most operations in one request (the engine's limit). */
export const OPS_PER_REQUEST = 100;

/**
 * The requests that do `action` to the entries `ids` (in the order of `entries`, ids not shown left out), at most
 * `OPS_PER_REQUEST` operations each. An entry that is already as asked (ticked, a favorite, in that list) gets no
 * operation. Each goes on the version shown (`if_match`): an entry changed elsewhere meanwhile is refused, not
 * overwritten.
 */
export function bulkOps(
  entries: readonly Pick<ChecklistEntry, 'id' | 'etag' | 'done' | 'favorite'>[],
  ids: ReadonlySet<string>,
  action: BulkAction,
): Op[][] {
  const ops: Op[] = [];
  for (const e of entries) {
    if (!ids.has(e.id)) continue;
    if (action.kind === 'delete') ops.push({ op: 'entry_delete', id: e.id, if_match: e.etag });
    else if (action.kind === 'done') {
      if ((e.done !== undefined) !== action.done) ops.push({ op: 'entry_set', id: e.id, done: action.done, if_match: e.etag });
    } else if (action.kind === 'favorite') {
      if (part(e) !== action.favorite) ops.push({ op: 'entry_set', id: e.id, favorite: action.favorite, if_match: e.etag });
    } else if (!e.id.startsWith(`${action.list}/`)) {
      ops.push({ op: 'entry_relist', id: e.id, list: action.list, if_match: e.etag });
    }
  }
  const out: Op[][] = [];
  for (let at = 0; at < ops.length; at += OPS_PER_REQUEST) out.push(ops.slice(at, at + OPS_PER_REQUEST));
  return out;
}

/**
 * The ids from `from` to `to` (both included) in the order of `entries`, for a click with Shift that chooses a run of
 * entries; only `to` when `from` is not shown.
 */
export function idsBetween(entries: readonly Pick<ChecklistEntry, 'id'>[], from: string | null, to: string): string[] {
  const a = from === null ? -1 : entries.findIndex((e) => e.id === from);
  const b = entries.findIndex((e) => e.id === to);
  if (b < 0) return [];
  if (a < 0) return [to];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return entries.slice(lo, hi + 1).map((e) => e.id);
}
