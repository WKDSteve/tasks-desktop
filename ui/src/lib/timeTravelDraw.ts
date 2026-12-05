// What the picture of the time travel draws at a position of the player (concept D8, mock-up v2 in the vault): the
// tasks of the timeline "actual" as thin lanes that appear on the day they were made (or begun), grow up to the play
// head and end with the day they were finished; the area "open" over the days of the series; the months on the axis.
// Only layout: the days are the engine's (the bars of `timelineActual.ts`, the series of `timeTravelData.ts`); nothing
// is counted here (rule WEB-13).

import { addDays } from './calendar';
import { daysBetween } from './timeline';
import type { ActualBar } from './timelineActual';
import type { Series } from './timeTravelData';

/** A task of the picture: positions in days since the first day of the series. */
export interface Lane {
  id: string;
  /** The first day (made or begun); negative when it lies before the series (then it is there from the start). */
  from: number;
  /** The day it was finished, or null while it is open (it runs to the play head). */
  done: number | null;
}

/** How a lane looks at a position. */
export interface LaneLook {
  /** Its two ends, in days since the first day (cut at 0). */
  x0: number;
  x1: number;
  /** 0..1: a lane fades in over its first part of a day. */
  alpha: number;
  /** `fresh`: made in the window behind the head; `done`: finished by then; `open` otherwise. */
  kind: 'open' | 'fresh' | 'done';
}

/** The part of a day over which a lane fades in (the mock-up: 0.6). */
export const APPEAR_DAYS = 0.6;
/** The shortest a lane is drawn, in days, so that a task of one day is still seen. */
export const MIN_DAYS = 0.35;

/**
 * The lanes of the bars that touch the series `since`..`until`, the earlier first (then by id): a bar that ends before
 * the series or begins after it is not in the picture.
 */
export function lanesOf(bars: readonly ActualBar[], since: string, until: string): Lane[] {
  const lanes: Lane[] = [];
  for (const bar of bars) {
    if (bar.to < since || bar.from > until) continue;
    lanes.push({ id: bar.id, from: daysBetween(since, bar.from), done: bar.done ? daysBetween(since, bar.to) : null });
  }
  return lanes.sort((a, b) => a.from - b.from || a.id.localeCompare(b.id));
}

/** How `lane` looks with the head at `pos` and a window of `width` days behind it; null before it was made. */
export function laneAt(lane: Lane, pos: number, width: number): LaneLook | null {
  if (pos < lane.from) return null;
  const finished = lane.done !== null && lane.done <= pos;
  const start = Math.max(0, lane.from);
  const end = finished ? (lane.done as number) : pos;
  const alpha = lane.from < 0 ? 1 : Math.min(1, (pos - lane.from) / APPEAR_DAYS);
  const kind = finished ? 'done' : lane.from > pos - width ? 'fresh' : 'open';
  return { x0: start, x1: Math.max(end, start + MIN_DAYS), alpha, kind };
}

/** The open tasks at a position between two days of the series, so that the number follows the head without a jump. */
export function openAt(series: Series, pos: number): number | null {
  const days = series.days;
  if (days.length === 0) return null;
  const last = days.length - 1;
  const p = Math.min(last, Math.max(0, Number.isFinite(pos) ? pos : 0));
  const i = Math.floor(p);
  const a = days[i]?.open;
  const b = days[Math.min(last, i + 1)]?.open;
  if (a === null || a === undefined) return null;
  if (b === null || b === undefined) return a;
  return a + (b - a) * (p - i);
}

/** The most open tasks of a day of the series (the top of the area); 0 when none is known. */
export function mostOpen(series: Series): number {
  return series.days.reduce((most, d) => (d.open !== null && d.open > most ? d.open : most), 0);
}

/**
 * The line of the open tasks over the days, in a box of 1000 by 100 (x by day, y 100 for none, 8 for the most), and
 * the same closed to the bottom as an area; empty strings when the series has no open number.
 */
export function areaPaths(series: Series): { line: string; area: string } {
  const most = mostOpen(series);
  const last = Math.max(1, series.days.length - 1);
  if (series.days.length === 0 || series.days.some((d) => d.open === null)) return { line: '', area: '' };
  const points = series.days.map((d, i) => `${((i / last) * 1000).toFixed(1)},${(100 - (most > 0 ? ((d.open as number) / most) * 92 : 0)).toFixed(1)}`);
  return { line: `M${points.join(' L')}`, area: `M0,100 L${points.join(' L')} L1000,100 Z` };
}

/** The first days of the months in the series, as positions (days since `since`) and their day. */
export function monthsIn(since: string, span: number): { pos: number; day: string }[] {
  const out: { pos: number; day: string }[] = [];
  for (let i = 0; i <= span; i += 1) {
    const day = addDays(since, i);
    if (day.endsWith('-01')) out.push({ pos: i, day });
  }
  return out;
}
