// Bulk changes: a set of marked tasks and the one batch that changes them all.

import type { TaskEntry } from './contract';

/**
 * The most operations the hub takes in one request (`OPS_MAX` of the hub). Marks have no such limit: a write of more
 * goes out in packets (`packetsOf`), and a copy or an export writes nothing.
 */
export const BULK_MAX = 100;

/** `id` marked or unmarked. */
export function toggleMark(marks: readonly string[], id: string): string[] {
  return marks.includes(id) ? marks.filter((m) => m !== id) : [...marks, id];
}

/** The marks of the tasks that are still there, in the order they were made; `keep` stays although the list lacks it. */
export function pruneMarks(
  marks: readonly string[],
  tasks: readonly TaskEntry[],
  keep?: ReadonlySet<string>,
): string[] {
  const ids = new Set(tasks.map((t) => t.id));
  return marks.filter((m) => ids.has(m) || keep?.has(m) === true);
}

/** Mark every id in `ids`, keeping what is marked. */
export function markAll(marks: readonly string[], ids: readonly string[]): string[] {
  return [...new Set([...marks, ...ids])];
}

/** Take the marks off `ids`, keeping the others in their order. */
export function unmarkAll(marks: readonly string[], ids: readonly string[]): string[] {
  const gone = new Set(ids);
  return marks.filter((id) => !gone.has(id));
}

/**
 * Everything from `from` to `to` in `order` (what a view shows, in the order it shows it), both ends with it, whichever
 * comes first. An end the order does not hold gives `to` alone (the anchor scrolled out of the view, or the view
 * changed).
 */
export function rangeOf(order: readonly string[], from: string, to: string): string[] {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  return a === -1 || b === -1 ? [to] : order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/**
 * A write cut into requests the hub takes: `MOVE_MAX` moves (they are slow) or `BULK_MAX` other changes each, in the
 * order given. Only changes of tasks that are there (`set`, `move_area`) stand alone and can be cut; anything else stays
 * one request, whatever its size, so the hub refuses it as a whole rather than the page doing half of it.
 */
export function packetsOf<T extends { op: string }>(ops: readonly T[]): T[][] {
  if (!ops.every((o) => o.op === 'set' || o.op === 'move_area')) return [[...ops]];
  const size = ops.some((o) => o.op === 'move_area') ? MOVE_MAX : BULK_MAX;
  if (ops.length <= size) return [[...ops]];
  const out: T[][] = [];
  for (let i = 0; i < ops.length; i += size) out.push(ops.slice(i, i + size));
  return out;
}

/** The files of other tasks an operation wrote to, each with its version before and after (`move_versions`). */
interface Wrote {
  n: number;
  versions?: readonly { id: string; etag_before: string; etag_after: string }[];
}

/**
 * `ops` with the versions the answered operations left: moving a task rewrites the files that name it or link to it, so
 * an operation of a later request would carry the version before, and fail as a conflict of the write with itself. Only
 * a version the engine says it wrote over is replaced: a file somebody else changed meanwhile stays a conflict. An
 * engine that names no versions changes nothing here.
 */
export function carryVersions<T extends { op: string }>(ops: readonly T[], answered: readonly Wrote[]): T[] {
  const wrote = new Map<string, { etag_before: string; etag_after: string }[]>();
  for (const r of answered.toSorted((a, b) => a.n - b.n)) {
    for (const v of r.versions ?? []) wrote.set(v.id, [...(wrote.get(v.id) ?? []), v]);
  }
  if (wrote.size === 0) return [...ops];
  return ops.map((op) => {
    const { id, if_match } = op as { id?: unknown; if_match?: unknown };
    if (typeof id !== 'string' || typeof if_match !== 'string') return op;
    let etag = if_match;
    for (const v of wrote.get(id) ?? []) if (v.etag_before === etag) etag = v.etag_after;
    return etag === if_match ? op : { ...op, if_match: etag };
  });
}

/** Whether a key press in a field of the bar means "apply" (Enter, but not the Enter that ends an IME composition). */
export function isApplyKey(event: { key: string; isComposing?: boolean }): boolean {
  return event.key === 'Enter' && event.isComposing !== true;
}

/** Tags to put on and to take off every marked task (what a task has otherwise stays). */
export interface TagEdit {
  add: readonly string[];
  remove: readonly string[];
}

/** The tags of a task after `edit`, or null when they stay as they are (removed first, then added, order kept). */
export function editedTags(current: readonly string[] | undefined, edit: TagEdit): string[] | null {
  const now = current ?? [];
  const drop = new Set(edit.remove);
  const next = now.filter((tag) => !drop.has(tag));
  for (const tag of edit.add) if (!next.includes(tag)) next.push(tag);
  return next.length === now.length && next.every((tag, i) => tag === now[i]) ? null : next;
}

/**
 * One `set` for each marked task that still changes, each with the version of the file that was shown, so a file
 * changed since is a conflict of its own and never overwritten. `tags` is worked out for each task from the tags it
 * has (none left is `null`, which takes the key away); a task that has what was asked for already is left out.
 */
export function bulkSetOps(
  tasks: readonly TaskEntry[],
  marks: readonly string[],
  patch: Record<string, unknown>,
  tags?: TagEdit,
): { op: 'set'; id: string; patch: Record<string, unknown>; if_match?: string }[] {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const ops: { op: 'set'; id: string; patch: Record<string, unknown>; if_match?: string }[] = [];
  for (const id of marks) {
    const task = byId.get(id);
    if (!task) continue;
    const own: Record<string, unknown> = { ...patch };
    if (tags) {
      const next = editedTags(task.tags, tags);
      if (next !== null) own.tags = next.length === 0 ? null : next;
    }
    if (Object.keys(own).length === 0) continue;
    ops.push({ op: 'set', id, patch: own, ...(task.etag ? { if_match: task.etag } : {}) });
  }
  return ops;
}

/**
 * The most moves in one request; more go out one request after the other (`packetsOf`). A move rewrites several files
 * and asks the vault who names the task. Measured 2026-10-18 with `tools/measure-bulk-move.lua` against the real engine, in a new vault of 650 open tasks
 * (each moved task named by three others), one request: 10 moves 7.9 s, 50 moves 9.5 s, 100 moves 12.0 s. That is
 * about 7.5 s for reading the vault (cold) and 45 ms for a move. The hub gives one engine call 30 s (past them the
 * answer is `outcome_unknown`): the moves are not what uses it up, the size of the vault is (a vault ten times as
 * large would spend the 30 s on reading alone, whatever the number of moves). Half of `BULK_MAX` keeps the moves
 * themselves well inside. The limit is the page's: the hub lets `OPS_MAX` (100) operations through, so another
 * client may send more.
 */
export const MOVE_MAX = 50;

/**
 * A move across data classes is told. A class that is not known (the areas are not read yet, or the hub does not know
 * the area) counts as a change and is written `?`: the safeguard must not fall silent because it has nothing to
 * compare.
 */
export function classChange(from: string | undefined, to: string | undefined): { from: string; to: string } | null {
  if (from !== undefined && to !== undefined && from === to) return null;
  return { from: from ?? '?', to: to ?? '?' };
}

/**
 * What the answer of a dry run belongs to: the marked tasks and the version of each. A marked task that was changed
 * since is another question; a change of any other task only moves the count of the places that follow, which the
 * real run reckons again.
 */
export function marksKeyOf(marks: readonly string[], tasks: readonly TaskEntry[]): string {
  const etag = new Map(tasks.map((t) => [t.id, t.etag ?? ''] as const));
  return marks.map((id) => `${id}@${etag.get(id) ?? ''}`).join('\n');
}

/** One `move_area` of the bulk bar. */
export interface MoveOp {
  op: 'move_area';
  id: string;
  to_area: string;
  if_match?: string;
}

/**
 * One `move_area` for each marked task that is not in `toArea` already, each with the version of the file that was
 * shown. A batch is not all-or-nothing: each move stands alone, a task that changed meanwhile fails alone.
 */
export function bulkMoveOps(tasks: readonly TaskEntry[], marks: readonly string[], toArea: string): MoveOp[] {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const ops: MoveOp[] = [];
  for (const id of marks) {
    const task = byId.get(id);
    if (!task || task.area === toArea || task.status === 'done') continue;
    ops.push({ op: 'move_area', id, to_area: toArea, ...(task.etag ? { if_match: task.etag } : {}) });
  }
  return ops;
}

/** What the dry run said about one move of the bulk bar. */
export interface MoveCheck {
  id: string;
  /** The id after the move; empty when the engine refused it. */
  newId: string;
  /** Why it cannot be made (the engine's words); empty when it can. */
  reasons: string[];
  /** Places that name the old id and will name the new one. */
  references: number;
  /** The tasks and plans that name the old id (the engine's report): their files are rewritten by the move. */
  namedBy: string[];
}

/**
 * The answer of the dry run, one line per move in the order of `ops`. An entry that names no move is a refusal (its
 * message is the reason); one that is missing from the answer is told as refused with no reason. Two moves to the same
 * new id cannot both be made: the engine says so within one request, and this says it for those of two requests
 * (`packetsOf`), in the engine's words.
 */
export function moveChecks(
  ops: readonly MoveOp[],
  results: readonly {
    n: number;
    move?: { new_id: string; conflicts: { message: string }[]; references: { id?: string; path?: string }[] };
    error?: { message?: string };
  }[],
): MoveCheck[] {
  const byN = new Map(results.map((r) => [r.n, r] as const));
  const taken = new Map<string, string>();
  return ops.map((op, i) => {
    const entry = byN.get(i + 1);
    const move = entry?.move;
    if (!move) return { id: op.id, newId: '', reasons: [entry?.error?.message ?? ''], references: 0, namedBy: [] };
    const reasons = move.conflicts.map((c) => c.message);
    const first = taken.get(move.new_id);
    if (reasons.length === 0) {
      if (first === undefined) taken.set(move.new_id, op.id);
      else reasons.push(`${move.new_id} is the target of another move of this request (${first})`);
    }
    return {
      id: op.id,
      newId: move.new_id,
      reasons,
      references: move.references.length,
      namedBy: move.references.flatMap((r) => (typeof r.id === 'string' ? [r.id] : [])),
    };
  });
}

/**
 * The moves in the order they can all be made. Moving a task rewrites the files of the tasks that name it, so a marked
 * task that names another marked one would carry a version that is gone when its own move comes: it goes first (its
 * move rewrites nothing of its own). Otherwise the order of `ops` stays. Where tasks name each other in a circle no
 * order helps: the rest goes in the order of `ops`. An engine with `move_versions` follows its own writes and needs no
 * order; with an older one the task whose file changed fails alone (a conflict, told).
 */
export function moveOrder<T extends { id: string }>(ops: readonly T[], checks: readonly MoveCheck[]): T[] {
  const inBatch = new Set(ops.map((o) => o.id));
  const namedBy = new Map(checks.map((c) => [c.id, c.namedBy.filter((id) => inBatch.has(id) && id !== c.id)] as const));
  const left = [...ops];
  const done = new Set<string>();
  const out: T[] = [];
  while (left.length > 0) {
    let i = left.findIndex((o) => (namedBy.get(o.id) ?? []).every((id) => done.has(id)));
    if (i < 0) i = 0;
    const next = left.splice(i, 1)[0] as T;
    out.push(next);
    done.add(next.id);
  }
  return out;
}

/** One entry of the answer to a batch of moves, as far as the way back needs it. */
interface MoveAnswer extends Wrote {
  ok: boolean;
  outcome?: string;
  inverse?: { op: string; id: string; to_area?: string; if_match?: string };
  rewritten?: { id: string }[];
}

/**
 * The way back from a batch of moves: the engine's inverse of each move that was made, in an order they can all be
 * made in (a task that names another goes first, as on the way there). The version an inverse carries is the one its
 * request left; when a move of a later request wrote to that file, the engine names the version after it
 * (`carryVersions`). An engine that names none (before `move_versions`) leaves the page without it: that inverse goes
 * without a version rather than fail as a conflict of the batch with itself. Undefined when a made move has no inverse.
 */
export function moveUndo(results: readonly MoveAnswer[]): MoveOp[] | undefined {
  const made = results.filter((r) => r.ok && r.outcome === 'moved').sort((a, b) => a.n - b.n);
  const back: MoveOp[] = [];
  const checks: MoveCheck[] = [];
  for (const [k, r] of made.entries()) {
    const inv = r.inverse;
    if (!inv || inv.op !== 'move_area' || typeof inv.to_area !== 'string') return undefined;
    const later = made.slice(k + 1);
    const unknown = later.some(
      (m) => (m.rewritten ?? []).some((w) => w.id === inv.id) && !(m.versions ?? []).some((v) => v.id === inv.id),
    );
    const op: MoveOp = {
      op: 'move_area',
      id: inv.id,
      to_area: inv.to_area,
      ...(inv.if_match && !unknown ? { if_match: inv.if_match } : {}),
    };
    back.push(...carryVersions([op], later));
    const namedBy = (r.rewritten ?? []).map((w) => w.id);
    checks.push({ id: inv.id, newId: '', reasons: [], references: namedBy.length, namedBy });
  }
  return back.length > 0 ? moveOrder(back, checks) : undefined;
}

/**
 * The marks after a batch of moves: a moved task keeps its mark under its new id (the old id points nowhere), the rest
 * stays as it was, order kept. `moved` maps the old id to the new one.
 */
export function followMoves(marks: readonly string[], moved: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const id of marks) {
    const next = moved.get(id) ?? id;
    if (!out.includes(next)) out.push(next);
  }
  return out;
}
