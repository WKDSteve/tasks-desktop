// What the statistics of Worktime (`views/WorktimeFigures.svelte`) draw from `tasks.time_stats`: which rows a window is
// cut into, and the bars of a row, a segment per type. Every number is the engine's; the page only scales it to a height
// (WEB-13). Pure.

import { addDays } from './calendar';
import type { TimeStats, TimeStatsSum } from './contract';

/** The most days the engine counts in one answer (`tasks.time_stats`). */
export const MAX_DAYS = 400;

/** The days of a window, both ends in it; 0 when it is none (an end missing, or before the beginning). */
export function daysIn(from: string, to: string): number {
  const [a, b] = [Date.parse(`${from}T00:00:00Z`), Date.parse(`${to}T00:00:00Z`)];
  return Number.isNaN(a) || Number.isNaN(b) || b < a ? 0 : Math.round((b - a) / 86_400_000) + 1;
}

export type Cut = 'days' | 'weeks' | 'months';

/** What the bars of a window stand for: days up to a month, weeks up to half a year, else months. */
export function cutOf(from: string, to: string): Cut {
  const n = daysIn(from, to);
  return n <= 31 ? 'days' : n <= 184 ? 'weeks' : 'months';
}

/** The last day a window from `from` may end on. */
export const lastDay = (from: string): string => addDays(from, MAX_DAYS - 1);

/** One bar: its row of the table, the word under it, and the entries by type as the engine summed them. */
export interface TimeBar {
  key: string;
  /** The name of the row in the table. */
  name: string;
  /** The word under the bar; empty: none (96 quarter hours have no room for theirs). */
  tick: string;
  by_type: readonly TimeStatsSum[];
  /** The minutes that count as work, when the engine names them for this row. */
  work?: number;
  /** What else the row says in the table. */
  note?: string;
}

/** The height of a bar: all its timed minutes, whatever their type. */
export const minutesIn = (bar: Pick<TimeBar, 'by_type'>): number => bar.by_type.reduce((n, x) => n + x.minutes, 0);

/** The types of the bars, in the order of the engine: the columns of the table (one per reason of an absence). */
export function typesIn(bars: readonly TimeBar[], order: readonly string[]): { type: string; reason?: string }[] {
  const seen = new Map<string, { type: string; reason?: string }>();
  for (const bar of bars) {
    for (const x of bar.by_type) {
      if (x.minutes > 0 || x.days > 0) seen.set(`${x.type} ${x.reason ?? ''}`, { type: x.type, ...(x.reason ? { reason: x.reason } : {}) });
    }
  }
  const at = (type: string): number => {
    const i = order.indexOf(type);
    return i < 0 ? order.length : i;
  };
  return [...seen.values()].toSorted((a, b) => at(a.type) - at(b.type) || (a.reason ?? '').localeCompare(b.reason ?? ''));
}

/** The quarter hours from the first to the last that holds an entry, in whole hours: the empty night is left out. */
export function busyQuarters(quarters: TimeStats['quarters']): TimeStats['quarters'] {
  const busy = (q: TimeStats['quarters'][number]): boolean => q.by_type.some((x) => x.minutes > 0);
  const first = quarters.findIndex(busy);
  if (first < 0) return [];
  const last = quarters.findLastIndex(busy);
  return quarters.slice(Math.floor(first / 4) * 4, Math.ceil((last + 1) / 4) * 4);
}
