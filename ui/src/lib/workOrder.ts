// The working order of an area (`tasks.work_order`): the page shows the order the engine computed and sends a wish to
// place one task before or after another (`reorder` with `basis: work_order`). Whether a place can be taken is the
// engine's to say - dependencies always win, the order is only the choice among what is free - so nothing here judges
// a move: it names the neighbour, builds the operation and compares the list before and after (WEB-13).

import type { Op } from './api';
import type { WorkOrder } from './contract';

export type Variant = WorkOrder['variant'];
export type OrderActor = NonNullable<WorkOrder['actor']>;
export const VARIANTS: readonly Variant[] = ['default', 'quick'];
export const ORDER_ACTORS: readonly OrderActor[] = ['me', 'cdx', 'pair', 'none'];

/** What the page asks the engine for. */
export interface OrderQuery {
  area: string;
  variant: Variant;
  /** The plan whose tasks go first; `''` for none. */
  firstPlan: string;
  /** Only the entries of this actor; `''` for everybody. */
  actor: OrderActor | '';
}

/** The query as the hub takes it: only what was chosen is sent. */
export function queryOf(q: OrderQuery): { area: string; variant?: Variant; first_plan?: string; actor?: OrderActor } {
  return {
    area: q.area,
    ...(q.variant === 'default' ? {} : { variant: q.variant }),
    ...(q.firstPlan === '' ? {} : { first_plan: q.firstPlan }),
    ...(q.actor === '' ? {} : { actor: q.actor }),
  };
}

/**
 * Whether the list on screen is the one a move is reckoned in. The engine places a task in the default order without a
 * plan put first (`basis: work_order`); in the quick variant or with "plan first" the rows stand in another order, and
 * "before this row" would mean something else there than it shows.
 */
export function movable(q: OrderQuery): boolean {
  return q.variant === 'default' && q.firstPlan === '';
}

/** Where a task is to go: before or after a row. */
export interface Target {
  id: string;
  place: 'before' | 'after';
}

/** The row one place up (`-1`) or down (`1`) of `id`, as a target; null at the edge of the list or for an unknown id. */
export function stepTarget(ids: readonly string[], id: string, dir: 1 | -1): Target | null {
  const at = ids.indexOf(id);
  const near = at === -1 ? undefined : ids[at + dir];
  return near === undefined ? null : { id: near, place: dir === 1 ? 'after' : 'before' };
}

/**
 * The target of a drop: `slot` is the place in the list the marker stands at (0 before the first row, `ids.length`
 * after the last). Null when the task would stay where it is (its own slot or the one right after it).
 */
export function dropTarget(ids: readonly string[], id: string, slot: number): Target | null {
  const at = ids.indexOf(id);
  if (at === -1 || slot === at || slot === at + 1) return null;
  const next = ids[slot];
  if (next !== undefined) return { id: next, place: 'before' };
  const last = ids[ids.length - 1];
  return last === undefined || last === id ? null : { id: last, place: 'after' };
}

/**
 * The slot a pointer at `y` stands for: before the first row whose middle is below it, or after the last (`middles` are
 * the middles of the rows in the same coordinates as `y`, top to bottom).
 */
export function slotOf(middles: readonly number[], y: number): number {
  const at = middles.findIndex((middle) => y < middle);
  return at === -1 ? middles.length : at;
}

/**
 * The operation of a move. Only one of `after` and `before` is sent (the contract's rule for a client of the working
 * order), the area whose order is shown (only its tasks are written; capability `reorder_area`), no group (the engine
 * names the reason when the place cannot be taken), and the version of the file that was shown.
 */
export function moveOp(id: string, target: Target, area: string, etag: string | undefined): Op {
  return {
    op: 'reorder',
    id,
    ...(target.place === 'before' ? { before: target.id } : { after: target.id }),
    basis: 'work_order',
    area,
    ...(etag ? { if_match: etag } : {}),
  };
}

/** More files than this are written only after the person said yes to the line that names their number. */
export const CONFIRM_ABOVE = 5;

/** Whether the list stands as it did (the engine took the write, and something else still decides the place). */
export function sameOrder(before: readonly string[], after: readonly string[]): boolean {
  return before.length === after.length && before.every((id, i) => id === after[i]);
}

/** The place of `id` in the list, counted from 1; 0 when it is not in it. */
export function placeOf(ids: readonly string[], id: string): number {
  return ids.indexOf(id) + 1;
}
