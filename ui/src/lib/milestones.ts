// What the page says of a milestone (`tasks.milestones`). Every figure and state is the engine's: whether it is
// reached, overdue or complete, and what its members count. This file only picks the one word and the one mark for a
// state and puts the milestones in the order they are read in.

import type { MilestoneEntry } from './contract';

/** The one state a milestone is shown in. */
export type MilestoneState = 'reached' | 'overdue' | 'parked' | 'planning' | 'open';

type Stated = Pick<MilestoneEntry, 'status' | 'overdue'>;

/** The state of a milestone: reached before parked, parked before overdue (the engine never calls a parked one overdue). */
export function stateOf(m: Stated): MilestoneState {
  if (m.status === 'done') return 'reached';
  if (m.status === 'parked') return 'parked';
  if (m.overdue) return 'overdue';
  return m.status === 'planning' ? 'planning' : 'open';
}

/**
 * The mark of a state: a shape of its own for each, so that the states differ without their colour. The word of the
 * state stands beside it as text; the mark itself is hidden from a screen reader.
 */
export const STATE_MARK: Readonly<Record<MilestoneState, string>> = {
  reached: '◆',
  overdue: '◇!',
  open: '◇',
  planning: '◌',
  parked: '▫',
};

/** The share of a milestone that is done, 0 to 100, rounded down: 100 only when everything is done. */
export function percentOf(progress: Pick<MilestoneEntry['progress'], 'done' | 'total'>): number {
  if (!(progress.total > 0)) return 0;
  return Math.max(0, Math.min(100, Math.floor((progress.done / progress.total) * 100)));
}

const RANK: Readonly<Record<MilestoneState, number>> = { overdue: 0, open: 1, planning: 2, parked: 3, reached: 4 };

/**
 * The milestones in the order they are read in: what is overdue, then what is open by its day (one without a day
 * last), then what is planned and parked, the reached ones at the end with the last reached first. The title decides
 * among equals, so the order does not depend on that of the engine.
 */
export function inReadingOrder<T extends Pick<MilestoneEntry, 'status' | 'overdue' | 'due' | 'reached' | 'title' | 'id'>>(items: readonly T[]): T[] {
  const late = '9999-99-99';
  return items.toSorted((a, b) => {
    const sa = stateOf(a);
    const sb = stateOf(b);
    if (sa !== sb) return RANK[sa] - RANK[sb];
    if (sa === 'reached') {
      const byDay = (b.reached ?? '').localeCompare(a.reached ?? '');
      if (byDay !== 0) return byDay;
    } else {
      const byDay = (a.due ?? late).localeCompare(b.due ?? late);
      if (byDay !== 0) return byDay;
    }
    return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
}

/** The milestones that are not reached, of `items`. */
export function openCount(items: readonly Stated[]): number {
  return items.filter((m) => stateOf(m) !== 'reached').length;
}

/** A milestone on one day of a picture of days: the day it is due, or the day it was reached. */
export interface MilestoneMark {
  milestone: MilestoneEntry;
  day: string;
  /** `due`: its target day; `reached`: the day it was reached. */
  kind: 'due' | 'reached';
}

/**
 * The days a milestone stands on: its target day (when it has one) and the day it was reached (when it is). A milestone
 * reached on its target day stands there once, as reached. One without a day stands nowhere. In the order of the days.
 */
export function marksOf(items: readonly MilestoneEntry[]): MilestoneMark[] {
  const out: MilestoneMark[] = [];
  for (const m of items) {
    const reached = stateOf(m) === 'reached' && m.reached ? m.reached : null;
    if (reached) out.push({ milestone: m, day: reached, kind: 'reached' });
    if (m.due && m.due !== reached) out.push({ milestone: m, day: m.due, kind: 'due' });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.milestone.title.localeCompare(b.milestone.title) || a.milestone.id.localeCompare(b.milestone.id) || a.kind.localeCompare(b.kind));
}

/** The marks of each day. */
export function marksByDay(marks: readonly MilestoneMark[]): Map<string, MilestoneMark[]> {
  const by = new Map<string, MilestoneMark[]>();
  for (const mark of marks) by.set(mark.day, [...(by.get(mark.day) ?? []), mark]);
  return by;
}

/**
 * The shape of a mark: the one of the milestone's state (`STATE_MARK`), on the day it was reached the full diamond.
 * The target day of a milestone that is reached is the hollow diamond: the day it was meant for, not an open one.
 */
export function signOf(mark: MilestoneMark): string {
  if (mark.kind === 'reached') return STATE_MARK.reached;
  const state = stateOf(mark.milestone);
  return state === 'reached' ? STATE_MARK.open : STATE_MARK[state];
}

/** Marks of a picture of days that stand so close that one would cover the other, shown as one. */
export interface MarkCluster {
  /** Where it stands: the place of its first mark. */
  x: number;
  marks: MilestoneMark[];
}

/** The room a single mark needs, and one that stands for several (it has a number too, and a sign more), in pixels. */
const MARK_ROOM = 26;
const CLUSTER_ROOM = 52;

/**
 * The marks as they can stand side by side: a mark that would lie on the one before it is put together with it (the same
 * day, or a near one when the days are narrow). `marks` in the order of their days; `xOf` the place of a day.
 */
export function clusterMarks(marks: readonly MilestoneMark[], xOf: (day: string) => number): MarkCluster[] {
  const out: MarkCluster[] = [];
  for (const mark of marks) {
    const x = xOf(mark.day);
    const last = out.at(-1);
    if (last && x - last.x < (last.marks.length > 1 ? CLUSTER_ROOM : MARK_ROOM)) last.marks.push(mark);
    else out.push({ x, marks: [mark] });
  }
  return out;
}

/** How many of the marks are overdue. */
export const lateIn = (marks: readonly MilestoneMark[]): number => marks.filter((m) => signOf(m) === STATE_MARK.overdue).length;

/** The shape of a mark that stands for several: the one they share, else the diamond, that of an overdue one if any is. */
export function clusterSign(marks: readonly MilestoneMark[]): string {
  if (lateIn(marks) > 0) return STATE_MARK.overdue;
  const signs = new Set(marks.map(signOf));
  return signs.size === 1 ? [...signs][0]! : STATE_MARK.open;
}
