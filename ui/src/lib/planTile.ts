// The tile "Plans" of Today: which plans it shows and in which order. Every figure is the engine's `plan_compare` (rule
// WEB-13); the page chooses the plans still open, puts those closest to their end first and names their next tasks.

import type { PlanCompareRow, TaskEntry } from './contract';

/** From this share of finished tasks on a plan is called almost done. */
export const ALMOST_DONE = 0.9;
/** How many plans the tile names; the rest are a number and the way to the comparison. */
export const TILE_PLANS = 6;

export interface PlanTileRow {
  row: PlanCompareRow;
  almost: boolean;
  /** The first ready tasks of the plan. */
  next: TaskEntry[];
}

/**
 * The plans with open tasks, the furthest one first (equal ones in the engine's order). `areas` keeps the plans that
 * touch one of them (null: all).
 */
export function openPlans(rows: readonly PlanCompareRow[], areas: ReadonlySet<string> | null): PlanCompareRow[] {
  return rows
    .filter((r) => r.tasks.open > 0 && (areas === null || (r.areas ?? []).some((a) => areas.has(a))))
    .toSorted((a, b) => b.progress - a.progress);
}

/** The rows of the tile, with up to `steps` ready tasks each. */
export function tileRows(rows: readonly PlanCompareRow[], tasks: readonly TaskEntry[], steps = 2): PlanTileRow[] {
  return rows.slice(0, TILE_PLANS).map((row) => ({
    row,
    almost: row.progress >= ALMOST_DONE,
    next: tasks.filter((t) => t.plan === row.id && t.readiness?.state === 'ready').slice(0, steps),
  }));
}
