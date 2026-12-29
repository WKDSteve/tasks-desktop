// Learning paths (concept "Lernplan" 11.3): a tree of learning points, each ticked as learned, seen (looked at, not
// done), dropped (not applicable) or blocked, and a point can become a task of its own. The engine reads the tree
// (`tasks.path`: a flat list in document order), counts the progress and derives the state of a parent; it writes a
// point (`node_set`) and makes a task of it (`promote`). This file only turns that list into what the view draws (which
// points are shown when parents are folded, the text of a label, the parts of a progress bar) and the person's choice
// into the operation the engine takes. It decides no rule (WEB-13): which state a point may take, whether a reason is
// enough, whether a parent is closed is the engine's.

import type { Op } from './api';
import type { LevelsSpec, PathEntry, PathLevel, PathNode, PathOptional, PathProgress } from './contract';
import { badLink, parseList } from './fields';

/** The state of a learning point that has a mark of its own (a leaf). */
export type PointState = NonNullable<PathNode['state']>;

/** The four states the person sets by hand besides `open`, in the order of the menu. */
export const MENU_STATES: readonly PointState[] = ['learned', 'seen', 'dropped', 'blocked'];

/**
 * The states that are written with a text beside them: the reason of `seen` and `dropped`, the key a blocked point
 * waits for (the engine writes both as `– Grund: …`). The engine refuses `seen` and `dropped` without one; the page asks
 * for it before it sends, so the person is not refused after the fact.
 */
export function needsReason(state: PointState): boolean {
  return state === 'seen' || state === 'dropped' || state === 'blocked';
}

/** The longest reason the page sends (one line; the engine judges the rest). */
export const REASON_MAX = 300;

/** A reason as one line, trimmed; null when nothing is left. */
export function cleanReason(text: string): string | null {
  const line = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return line === '' ? null : [...line].slice(0, REASON_MAX).join('');
}

/** The name a point is told by in an operation: its key, or `#<index>` where it has none (the engine's rule). */
export function pointRef(node: Pick<PathNode, 'key' | 'index'>): string {
  return node.key !== undefined && node.key !== '' ? node.key : `#${node.index}`;
}

/** A point with a mark of its own the person can change here: a leaf, not promoted, with a state the engine knows. */
export function isMarkable(node: Pick<PathNode, 'children' | 'promoted' | 'state'>): boolean {
  return node.children === 0 && node.promoted === undefined && node.state !== undefined;
}

/**
 * The points that are shown, in document order: a point is hidden when one of its parents is folded (`folded` holds
 * the `index` of each folded point). The list of the engine names each parent before its children.
 */
export function visiblePoints<N extends Pick<PathNode, 'index' | 'parent'>>(nodes: readonly N[], folded: ReadonlySet<number>): N[] {
  const hidden = new Set<number>();
  const shown: N[] = [];
  for (const node of nodes) {
    const parent = node.parent;
    if (parent !== undefined && (hidden.has(parent) || folded.has(parent))) {
      hidden.add(node.index);
      continue;
    }
    shown.push(node);
  }
  return shown;
}

/** The indices of every point that has children: what "fold all" folds. */
export function parentIndices(nodes: readonly Pick<PathNode, 'index' | 'children'>[]): number[] {
  return nodes.filter((n) => n.children > 0).map((n) => n.index);
}

/**
 * A name of each point (by `index`) that stays the same when the path is read again after a change elsewhere in the
 * file: its key, or, without one, its label with the number of earlier keyless points of the same label. An index or a
 * line moves when a point is added above; this does not. What the view holds across a read (folded points, the field
 * being written) is held by this name.
 */
export function pointIds(nodes: readonly Pick<PathNode, 'index' | 'key' | 'label'>[]): Map<number, string> {
  const ids = new Map<number, string>();
  const seen = new Map<string, number>();
  for (const node of nodes) {
    if (node.key !== undefined && node.key !== '') {
      ids.set(node.index, `key:${node.key}`);
      continue;
    }
    const label = node.label.trim();
    const n = seen.get(label) ?? 0;
    seen.set(label, n + 1);
    ids.set(node.index, `label:${n}:${label}`);
  }
  return ids;
}

/** The indices of the points named in `ids` (see `pointIds`); a name no point has any more is left out. */
export function indicesOf(byIndex: ReadonlyMap<number, string>, ids: ReadonlySet<string>): Set<number> {
  const out = new Set<number>();
  for (const [index, id] of byIndex) if (ids.has(id)) out.add(index);
  return out;
}

// A Markdown link as the engine reads the `link` and `image` of a point (`target_at` in tasks.nvim's lernbaum.lua),
// the same rule on both sides: a text without `[` or `]`, not empty for a link (an image may have none); the target as
// CommonMark allows it without `<…>`, no blanks and parentheses balanced one level deep
// (`https://de.wikipedia.org/wiki/Prozess_(Informatik)`; a target that ends at its first `)` would open the wrong page
// and leave a stray `)` in the text); then `)`, or blanks, a title in `"…"` or `'…'` and `)`. A blank is one of Lua's
// `%s` (space, tab, line breaks, `\v`, `\f`), not JavaScript's `\s`: a no-break space (U+00A0) is part of a target there.
const TARGET = String.raw`((?:[^() \t\n\v\f\r]|\([^() \t\n\v\f\r]*\))+)`;
const CLOSE = String.raw`(?:[ \t\n\v\f\r]+(?:"[^"]*"|'[^']*'))?[ \t\n\v\f\r]*\)`;
const LINK_LABEL = new RegExp(String.raw`^\[([^\[\]]+)\]\(` + TARGET + CLOSE + '$');
const IMAGE_LABEL = new RegExp(String.raw`^!\[([^\[\]]*)\]\(` + TARGET + CLOSE + '$');

/** The name of the file an image target names (its last segment). */
const fileOf = (target: string): string => target.split('/').pop() ?? target;

// An image inside a label: `![alt](target)`, the target as `TARGET`.
const INNER_IMAGE = new RegExp(String.raw`!\[([^\[\]]*)\]\(` + TARGET + CLOSE, 'g');

/**
 * A label with its images taken out, each left as its alternative text (or its file's name): the engine looks for the
 * link of a point the same way (`links_of`), so a linked image (`[![Logo](assets/logo.png)](https://…)`) is a link
 * whose text is the image, and an image inside the text of a link (`[siehe ![x](a.png) hier](…)`) leaves the link whole.
 */
function withoutImages(label: string): string {
  return label.replace(INNER_IMAGE, (_whole, alt: string, target: string) => (alt !== '' ? alt : fileOf(target)));
}

/**
 * The text of a label as the view shows it: a label that is one Markdown link shows the link's text (the link itself
 * is `link`, opened by its own control), one that is an image its alternative text or the file's name. An image
 * elsewhere in the label stands as its alternative text. Everything else is the label as written: untrusted text,
 * drawn as text, never as markup.
 */
export function labelText(node: Pick<PathNode, 'label'>): string {
  const label = node.label.trim();
  const image = IMAGE_LABEL.exec(label);
  if (image) return image[1] !== '' ? image[1]! : fileOf(image[2]!);
  const plain = withoutImages(label);
  const link = LINK_LABEL.exec(plain);
  if (link) return link[1]!;
  // Links inside a longer label (`Lesen: [3.1 Prozess](…#page=132) · …`): their text, never their targets.
  return plain.replace(INNER_LINK, (_whole, text: string) => text);
}

// A Markdown link inside a label: `[text](target)`, the target as `TARGET` (an image `![…](…)` is no such link).
const INNER_LINK = new RegExp(String.raw`(?<!!)\[([^\[\]]+)\]\(` + TARGET + CLOSE, 'g');

/** The most links of a point shown in its row; with more they are folded under their count. */
export const POINT_LINKS_SHOWN = 4;

/** One link inside the label of a point: its text, its target as written, the address the page opens (only `http:`/`https:`). */
export interface PointLink {
  text: string;
  target: string;
  href: string | null;
}

/**
 * A label with links inside a longer text (a reading point with the pages of a book) split for the row: the text
 * without the links (what stood only between them, blanks and `·`, `,`, `|`, `;`, is left out), and the links in the
 * order written. `null` for a label without such links, and for one that is a single link or image as a whole (that
 * is `labelText` and `link`).
 */
export function pointLinks(node: Pick<PathNode, 'label'>): { text: string; links: PointLink[] } | null {
  const whole = node.label.trim();
  if (IMAGE_LABEL.test(whole)) return null;
  const label = withoutImages(whole);
  if (LINK_LABEL.test(label)) return null;
  const links: PointLink[] = [];
  const texts: string[] = [];
  let at = 0;
  for (const found of label.matchAll(INNER_LINK)) {
    texts.push(label.slice(at, found.index));
    links.push({ text: found[1]!, target: found[2]!, href: openableLink(found[2]!) });
    at = found.index + found[0].length;
  }
  if (links.length === 0) return null;
  texts.push(label.slice(at));
  const text = texts
    .map((part) => part.trim())
    .filter((part) => !/^[\s·,|;]*$/.test(part))
    .join(' ');
  return { text, links };
}

/**
 * The points that begin an optional subtree (`optional: true`, capability `optional_points`) and whose parent is not
 * optional: the view says "optional" once there, the points below are only shown muted. Which points are optional is
 * the engine's; without the capability the set is empty.
 */
export function optionalRoots(nodes: readonly Pick<PathNode, 'index' | 'parent' | 'optional'>[]): Set<number> {
  const optional = new Set(nodes.filter((n) => n.optional === true).map((n) => n.index));
  return new Set(nodes.filter((n) => n.optional === true && (n.parent === undefined || !optional.has(n.parent))).map((n) => n.index));
}

/** The figures of the optional points of a path, apart from its progress: learned of the ones that count (not dropped), and the XP earned there. */
export function optionalFigures(optional: PathOptional): { learned: number; of: number; xp?: number } {
  const of = optional.progress.total - optional.progress.dropped;
  return { learned: optional.progress.learned, of, ...(optional.xp ? { xp: optional.xp.earned } : {}) };
}

/** Where a link of a point leads that the page does not open: a file (its name, the page of a book), or an address. */
export type LocalTarget = { kind: 'file'; file?: string; page?: number } | { kind: 'address'; address: string };

// A scheme (`mailto:`, `tel:`, `ftp:`): an address, no file. A drive letter (`C:\`) is no scheme.
const SCHEME = /^[a-z][a-z0-9+.-]+:/i;

/**
 * Where a link of a point leads that the page does not open, said in words next to the chip, not only on hover: for a
 * file beside the vault its name (the query `?…` left out) and, for `#page=N` (a book, also among other parameters,
 * `#page=12&zoom=50`), the page; a target with only `#page=N` names the page alone; a target with a scheme is an
 * address, named as written.
 */
export function localTarget(target: string): LocalTarget {
  if (SCHEME.test(target)) return { kind: 'address', address: target };
  const hash = target.indexOf('#');
  const path = (hash < 0 ? target : target.slice(0, hash)).replace(/\?.*$/, '');
  const raw = hash < 0 ? null : new URLSearchParams(target.slice(hash + 1)).get('page');
  const page = raw !== null && /^\d+$/.test(raw) ? Number(raw) : undefined;
  const name = path.split(/[\\/]/).pop() ?? '';
  let file: string | undefined = name === '' ? undefined : name;
  if (file !== undefined) {
    try {
      file = decodeURIComponent(file);
    } catch {
      // a name with a stray `%` stays as written
    }
  }
  return { kind: 'file', ...(file !== undefined ? { file } : {}), ...(page !== undefined ? { page } : {}) };
}

/** A link of a point the page opens: an absolute `http:` or `https:` address, as parsed; anything else is not opened. */
export function openableLink(url: string | undefined): string | null {
  if (url === undefined) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
}

/** One part of a progress bar. */
export interface ProgressPart {
  kind: 'learned' | 'seen' | 'dropped' | 'open';
  n: number;
  /** Its share of the leaves, 0 to 1 (for the width only). */
  share: number;
}

/**
 * The parts of a progress bar, the engine's counts apart: learned, seen, dropped, open (a blocked point is counted as
 * open, and the engine names it once more as `blocked`). Parts without a point are left out.
 */
export function progressParts(progress: PathProgress): ProgressPart[] {
  const total = progress.total;
  const kinds: ProgressPart['kind'][] = ['learned', 'seen', 'dropped', 'open'];
  return kinds
    .map((kind) => ({ kind, n: progress[kind], share: total > 0 ? progress[kind] / total : 0 }))
    .filter((part) => part.n > 0);
}

/** The state a click on the mark of a point sets: an open point is learned, any other is open again. */
export function clickedState(state: PointState): PointState {
  return state === 'open' ? 'learned' : 'open';
}

const match = (etag: string | undefined): { if_match?: string } => (etag ? { if_match: etag } : {});

/**
 * The operation that gives point `node` of path `id` the state `state` (with its reason), on the version read; `ack`
 * when the person confirmed closing a point under `{safety}` (capability `path_marks`).
 */
export function stateOp(
  id: string,
  etag: string | undefined,
  node: Pick<PathNode, 'key' | 'index'>,
  state: PointState,
  reason?: string,
  ack = false,
): Op {
  return {
    op: 'node_set',
    id,
    point: pointRef(node),
    state,
    ...(reason !== undefined ? { reason } : {}),
    ...(ack ? { ack: true as const } : {}),
    ...match(etag),
  };
}

/** Whether giving `node` the state `state` closes a point under `{safety}`: the engine wants `ack`, the page asks first. */
export function closesSafety(node: Pick<PathNode, 'safety'>, state: PointState): boolean {
  return node.safety === true && (state === 'learned' || state === 'seen');
}

/** The operation that writes the note of point `node` (`""` removes it), on the version read (capability `node_note`). */
export function noteOp(id: string, etag: string | undefined, node: Pick<PathNode, 'key' | 'index'>, note: string): Op {
  return { op: 'node_set', id, point: pointRef(node), note, ...match(etag) };
}

/**
 * The operation that writes the result (the `**Ergebnis:**` line of the exercise block) of point `node` and, when given,
 * its state in the same call (capability `node_result`): the engine writes the proof first, so one call closes the point.
 */
export function resultOp(
  id: string,
  etag: string | undefined,
  node: Pick<PathNode, 'key' | 'index'>,
  result: string,
  state?: PointState,
): Op {
  return { op: 'node_set', id, point: pointRef(node), ...(state !== undefined ? { state } : {}), result, ...match(etag) };
}

/** The largest XP of one point the engine takes (`lernbaum.MAX_XP`). */
export const XP_MAX = 100000;

/**
 * What the XP field holds: a whole number from 0 to `XP_MAX` (digits, spaces around them allowed), `'clear'` for an empty
 * field (the point has no XP then), or `null` for anything else (said, never sent).
 */
export function parseXp(text: string): number | 'clear' | null {
  const t = text.trim();
  if (t === '') return 'clear';
  if (!/^\d{1,6}$/.test(t)) return null;
  const n = Number(t);
  return n <= XP_MAX ? n : null;
}

/** The operation that writes the XP of point `node` (`'clear'` removes them), on the version read (capability `xp`). */
export function xpOp(id: string, etag: string | undefined, node: Pick<PathNode, 'key' | 'index'>, xp: number | 'clear'): Op {
  return { op: 'node_set', id, point: pointRef(node), ...(xp === 'clear' ? { xp_clear: true as const } : { xp }), ...match(etag) };
}

/** The operation that marks the reward of level `ref` (its number or `done`) granted or not (capability `path_reward`). */
export function rewardOp(id: string, etag: string | undefined, ref: string, given: boolean): Op {
  return { op: 'path_reward', id, level: ref, given, ...match(etag) };
}

/** The share of the possible XP earned, 0..100, for a bar (none possible: 0). */
export function xpPercent(xp: { earned: number; possible: number } | undefined): number {
  if (!xp || xp.possible <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((xp.earned * 100) / xp.possible)));
}

/**
 * Whether a text has the heading of the learning points (`## Lernpunkte` / `## Learning points`): the page asks the engine
 * for the tree of a task only then. The engine reads the tree (a heading inside a code fence is text to it, and the
 * section then stays away); this only decides whether to ask.
 */
export function hasLearnSection(body: string): boolean {
  return /^##\s+(Lernpunkte|Learning points)\s*$/im.test(body);
}

/**
 * The text of a path above its learning points (the why, the self check): the body of the file up to the heading
 * `## Lernpunkte` / `## Learning points`, which the engine reads as the start of the tree (a file without it has no
 * tree, its whole body is text). Like the engine, a line inside a code fence is text, whatever it looks like. `cut`:
 * the body went on after the heading, so the text is whole; false when the body ended inside the text (a body the
 * engine cut short ends there).
 */
export function pathProse(body: string): { text: string; cut: boolean } {
  const lines = body.split(/\r?\n/);
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (fence !== null) {
      if (line.trimStart().startsWith(fence)) fence = null;
      continue;
    }
    const opens = /^\s*(```|~~~)/.exec(line);
    if (opens) {
      fence = opens[1]!;
      continue;
    }
    if (/^##\s+(Lernpunkte|Learning points)\s*$/i.test(line)) return { text: lines.slice(0, i).join('\n').trim(), cut: true };
  }
  return { text: body.trim(), cut: false };
}

/** The operation that makes point `node` of the path or task `container` a task of its own. */
export function promoteOp(container: string, etag: string | undefined, node: Pick<PathNode, 'key' | 'index'>): Op {
  return { op: 'promote', container, point: pointRef(node), ...match(etag) };
}

/** The operation that takes the promotion of point `node` back (the engine refuses it while the task holds work of its own). */
export function unpromoteOp(container: string, etag: string | undefined, node: Pick<PathNode, 'key' | 'index'>): Op {
  return { op: 'unpromote', container, point: pointRef(node), ...match(etag) };
}

/** A note as the engine takes it: lines kept, the ends of lines as `\n`, trailing space of the whole trimmed. */
export function cleanNote(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
}

// ── the levels of a path, as a form (capability `path_levels`) ──

/** One level as the form holds it: what is typed, as text, before the engine judges it. */
export interface LevelRow {
  threshold: string;
  unit: 'xp' | 'percent';
  name: string;
  badge: string;
  reward: string;
  given: boolean;
}

/** The line for the whole path in the form: whether there is one, its reward and whether that was granted. */
export interface DoneRow {
  on: boolean;
  reward: string;
  given: boolean;
}

/** The most levels the engine writes (`lernlevel.MAX_LEVELS`). */
export const LEVELS_MAX = 20;
/** The longest name and reward of a level the engine takes (`lernlevel.MAX_NAME`, `MAX_REWARD`). */
export const LEVEL_NAME_MAX = 80;
export const LEVEL_REWARD_MAX = 200;

/** The form of the levels a path has (`tasks.path` `levels`, in file order), the line for the whole path apart. */
export function levelRows(levels: readonly PathLevel[] | undefined): { rows: LevelRow[]; done: DoneRow } {
  const rows: LevelRow[] = [];
  let done: DoneRow = { on: false, reward: '', given: false };
  for (const level of levels ?? []) {
    if (level.kind === 'done') {
      done = { on: true, reward: level.reward ?? '', given: level.given };
      continue;
    }
    rows.push({
      threshold: level.threshold !== undefined ? String(level.threshold) : '',
      unit: level.kind,
      name: level.name ?? '',
      badge: level.badge ?? '',
      reward: level.reward ?? '',
      given: level.given,
    });
  }
  return { rows, done };
}

/** A new level for the form: the next threshold above the last one of XP (or 50 XP for the first). */
export function nextRow(rows: readonly LevelRow[]): LevelRow {
  const last = rows.findLast((r) => r.unit === 'xp' && /^\d+$/.test(r.threshold.trim()));
  const threshold = last ? String(Number(last.threshold.trim()) + 50) : '50';
  return { threshold, unit: 'xp', name: '', badge: '', reward: '', given: false };
}

/** The pictures a badge may be: the files of the path below `assets/badges/` (png, jpg, jpeg, webp, svg), sorted. */
export function badgeFiles(assets: readonly string[] | undefined): string[] {
  return (assets ?? []).filter((file) => /^assets\/badges\/[^\s]+\.(png|jpe?g|webp|svg)$/i.test(file) && !file.includes('..')).sort();
}

/**
 * The operation that writes the levels of path `id` as the form holds them, on the version read; or the row whose
 * threshold is no whole number (said, never sent). Every other rule (thresholds that rise, the length of a name, a
 * badge below `assets/badges/`) is the engine's, which refuses with its reason.
 */
export function levelsOp(id: string, etag: string | undefined, rows: readonly LevelRow[], done: DoneRow): Op | { invalid: number } {
  const list: LevelsSpec['list'] = [];
  for (const [i, row] of rows.entries()) {
    const t = row.threshold.trim();
    if (!/^\d{1,6}$/.test(t) || Number(t) < 1) return { invalid: i };
    const name = row.name.trim();
    const badge = row.badge.trim();
    const reward = row.reward.trim();
    list.push({
      threshold: Number(t),
      unit: row.unit,
      ...(name ? { name } : {}),
      ...(badge ? { badge } : {}),
      ...(reward ? { reward, ...(row.given ? { given: true } : {}) } : {}),
    });
  }
  const levels: LevelsSpec = { list };
  if (done.on) {
    const reward = done.reward.trim();
    levels.done = reward ? { reward, ...(done.given ? { given: true } : {}) } : {};
  }
  return { op: 'path_levels', id, levels, ...match(etag) };
}

/**
 * The operation that sets the XP of the task a point was promoted to (`xp:` in its frontmatter; `'clear'` removes it):
 * a `set` on the task, not `node_set`, since the task owns the XP of its point (capability `xp`).
 */
export function taskXpOp(task: string, etag: string | undefined, xp: number | 'clear'): Op {
  return { op: 'set', id: task, patch: { xp: xp === 'clear' ? null : xp }, ...match(etag) };
}

// ── the head of a path, as a form (capability `path_set`) ──

/** What the form of a path's head holds: the texts as typed (lists comma separated). */
export interface HeadForm {
  title: string;
  status: PathStatus;
  /** The id of the project the path belongs to, or empty. */
  project: string;
  /** The id of the plan the path is part of (capability `path_plan`), or empty. */
  plan: string;
  /** Its stage in that plan, or without a plan in the project (capability `path_plan`), or empty. */
  phase: string;
  areas: string;
  /** The tags of the path (capability `path_tags`), comma separated; empty where the engine does not say them. */
  tags: string;
  links: string;
  /** An emoji, a file below `assets/` or a word of the icon words, or empty. */
  icon: string;
  /** A picture below `assets/`, or empty. */
  cover: string;
  /** The day the path is aimed at (capability `path_due`), `YYYY-MM-DD`, or empty. */
  due: string;
}

export type PathStatus = 'planning' | 'doing' | 'parked';
/** The states a path is changed to by hand (a path is finished with `path_close`, not by a status). */
export const PATH_STATUSES: readonly PathStatus[] = ['planning', 'doing', 'parked'];

/** The head of path `entry` as the form starts from it (what the engine read). */
export function headForm(entry: Pick<PathEntry, 'title' | 'status' | 'project' | 'plan' | 'phase' | 'areas' | 'tags' | 'links' | 'icon' | 'cover' | 'due'>): HeadForm {
  return {
    title: entry.title,
    status: entry.status === 'doing' || entry.status === 'parked' ? entry.status : 'planning',
    project: entry.project ?? '',
    plan: entry.plan ?? '',
    phase: entry.phase ?? '',
    areas: (entry.areas ?? []).join(', '),
    tags: (entry.tags ?? []).join(', '),
    links: (entry.links ?? []).join(', '),
    icon: entry.icon?.value ?? '',
    cover: entry.cover ?? '',
    due: entry.due ?? '',
  };
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The `path_set` that turns the head `before` into what the form holds, on the version read: only the keys that changed
 * are sent (none: `null`, nothing to write), an emptied field removes its key (`null`), a title cannot be removed (a
 * blank one is `{ blankTitle }`, said, never sent). A link the person added that is no web address is named, never sent
 * (`{ badLink }`); every other rule (a project that does not exist, an
 * icon that is none, a cover that is no picture of the path) is the engine's, which refuses with its reason.
 */
export function headOp(
  id: string,
  etag: string | undefined,
  before: HeadForm,
  form: HeadForm,
): Op | { badLink: string } | { blankTitle: true } | null {
  const patch: Record<string, unknown> = {};
  const title = form.title.trim();
  if (title === '') return { blankTitle: true };
  if (title !== before.title) patch['title'] = title;
  if (form.status !== before.status) patch['status'] = form.status;
  const project = form.project.trim();
  if (project !== before.project) patch['project'] = project === '' ? null : project;
  if (form.plan !== before.plan) patch['plan'] = form.plan === '' ? null : form.plan;
  if (form.phase !== before.phase) patch['phase'] = form.phase === '' ? null : form.phase;
  const areas = parseList(form.areas);
  if (!sameList(areas, parseList(before.areas))) patch['areas'] = areas.length > 0 ? areas : null;
  // an engine that does not say the tags leaves both sides empty, so nothing is sent for a field that is not shown
  const tags = parseList(form.tags);
  if (!sameList(tags, parseList(before.tags))) patch['tags'] = tags.length > 0 ? tags : null;
  const links = parseList(form.links);
  const had = parseList(before.links);
  // only what the person added is judged: a link the file already holds is the engine's to keep (it tolerates the faults
  // a file had before), and it must not stop a change of the title
  const badOne = badLink(links.filter((l) => !had.includes(l)));
  if (badOne !== null) return { badLink: badOne };
  if (!sameList(links, had)) patch['links'] = links.length > 0 ? links : null;
  const icon = form.icon.trim();
  if (icon !== before.icon) patch['icon'] = icon === '' ? null : icon;
  const cover = form.cover.trim();
  if (cover !== before.cover) patch['cover'] = cover === '' ? null : cover;
  if (form.due !== before.due) patch['due'] = form.due === '' ? null : form.due;
  if (Object.keys(patch).length === 0) return null;
  return { op: 'path_set', id, patch, ...match(etag) };
}
