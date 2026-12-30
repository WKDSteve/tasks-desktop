// The timeline "actual": how long tasks took, not when they are planned. A bar from the day a task was made (or, by
// choice, the day it was begun: `started`, the first change to `doing`) to the day it was finished (a finished task of
// the Backlog), or to today (an open task, still running), with its plan (`start` to `due`) as a thin bar above it
// where the task has one, so that a delay shows. Only layout: the dates are the engine's (`tasks-export/1`,
// `tasks.finished` with the capabilities `finished_dates` and `started`); nothing here is written, the past is not moved.

import { parseDate } from './calendar';
import type { FinishedItem, TaskEntry } from './contract';
import { daysBetween } from './timeline';
import type { TimelineGrouping } from './timeline';

export type ActualSpan = 'both' | 'finished' | 'open';
export const ACTUAL_SPANS: readonly ActualSpan[] = ['both', 'finished', 'open'];

/** Where a bar begins: the day the task was made, or the day it was begun (`started`, capability `started`). */
export type ActualStart = 'created' | 'started';
export const ACTUAL_STARTS: readonly ActualStart[] = ['created', 'started'];

export interface ActualBar {
  /** One of its own per bar: the same task can be finished twice (it was opened again), which are two files. */
  key: string;
  id: string;
  title: string;
  /** Finished (a Backlog entry) or still open (the bar runs to today). */
  done: boolean;
  /** The day it was made, or begun (`ActualStart`). */
  from: string;
  /** The day it was finished, or today for an open task. */
  to: string;
  /** Whole days from `from` to `to`. */
  days: number;
  area: string;
  plan?: string;
  /** The plan: `start` to `due` (one of them alone: that day); of a finished task only with `finished_dates`. */
  planned?: { from: string; to: string };
  /** An open task whose `due` has passed, or a finished one finished after its `due`. */
  late: boolean;
  kind?: string;
}

const day = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  const d = value.slice(0, 10);
  return parseDate(d) ? d : undefined;
};

/** The plan of a task, or none without a valid `start` or `due` (a `start` after `due` is its due day). */
function plannedOf(task: { start?: string; due?: string }): { from: string; to: string } | undefined {
  const start = day(task.start);
  const due = day(task.due);
  if (start && due) return start <= due ? { from: start, to: due } : { from: due, to: due };
  const one = start ?? due;
  return one ? { from: one, to: one } : undefined;
}

/**
 * The bars of the open tasks (made or begun -> today) and the finished ones (made or begun -> finished) the span asks
 * for. A task without the day it was made (or a finished one without the day it was finished) has no bar: it is
 * counted in `missing`; by `started`, one that was never begun (or before the engine wrote the day) has none either and
 * is counted in `unstarted`. A first day after the end (a file written by hand) ends the bar on its first day.
 */
export function actualBars(
  open: readonly TaskEntry[],
  finished: readonly FinishedItem[],
  span: ActualSpan,
  today: string,
  start: ActualStart = 'created',
): { bars: ActualBar[]; missing: number; unstarted: number } {
  const bars: ActualBar[] = [];
  let missing = 0;
  let unstarted = 0;
  /** The first day of a bar, or the reason there is none. */
  const firstDay = (task: { created?: string; started?: string }): string | 'missing' | 'unstarted' => {
    const made = day(task.created);
    if (made === undefined) return 'missing';
    if (start === 'created') return made;
    return day(task.started) ?? 'unstarted';
  };
  if (span !== 'finished') {
    for (const task of open) {
      const from = firstDay(task);
      if (from === 'missing' || from === 'unstarted') {
        if (from === 'missing') missing += 1;
        else unstarted += 1;
        continue;
      }
      const to = from > today ? from : today;
      const planned = plannedOf(task);
      const due = day(task.due);
      bars.push({
        key: `open:${task.id}`,
        id: task.id,
        title: task.title,
        done: false,
        from,
        to,
        days: daysBetween(from, to),
        area: task.area,
        ...(task.plan ? { plan: task.plan } : {}),
        ...(planned ? { planned } : {}),
        late: due !== undefined && due < today && task.status !== 'parked',
        ...(task.kind ? { kind: task.kind } : {}),
      });
    }
  }
  if (span !== 'open') {
    for (const item of finished) {
      const from = firstDay(item);
      const end = day(item.done);
      if (from === 'missing' || end === undefined) {
        missing += 1;
        continue;
      }
      if (from === 'unstarted') {
        unstarted += 1;
        continue;
      }
      const to = end < from ? from : end;
      const planned = plannedOf(item);
      const due = day(item.due);
      bars.push({
        key: `done:${item.id}:${item.done}:${item.file}`,
        id: item.id,
        title: item.title,
        done: true,
        from,
        to,
        days: daysBetween(from, to),
        area: item.area,
        ...(item.plan ? { plan: item.plan } : {}),
        ...(planned ? { planned } : {}),
        late: due !== undefined && end > due,
        ...(item.kind ? { kind: item.kind } : {}),
      });
    }
  }
  return { bars, missing, unstarted };
}

/** A row of the picture: the head of a group or a task. */
export type ActualRow = { type: 'group'; key: string; label: string; count: number } | { type: 'task'; bar: ActualBar };

/**
 * The rows: a head per plan or area (by name, the tasks without a plan last) with its count, then its tasks, the earlier made first (then the shorter, then by title).
 */
export function actualRows(bars: readonly ActualBar[], grouping: TimelineGrouping, noPlan: string): ActualRow[] {
  const groups = new Map<string, ActualBar[]>();
  for (const bar of bars) {
    const key = grouping === 'plan' ? (bar.plan ?? '') : bar.area;
    const list = groups.get(key);
    if (list) list.push(bar);
    else groups.set(key, [bar]);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  const rows: ActualRow[] = [];
  for (const key of keys) {
    const list = groups.get(key)!.toSorted((a, b) => a.from.localeCompare(b.from) || a.days - b.days || a.title.localeCompare(b.title));
    rows.push({ type: 'group', key: key === '' ? '-' : key, label: key === '' ? noPlan : key, count: list.length });
    for (const bar of list) rows.push({ type: 'task', bar });
  }
  return rows;
}

