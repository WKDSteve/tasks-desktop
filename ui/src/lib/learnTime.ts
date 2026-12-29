// The view "Learning time" (concept "Reiter Lernpläne" 7): the planned hours of each learning path against the hours
// done, what is left and when it will be done at the pace of the last weeks. Every figure is the engine's
// (`PathEntry.hours`, capability `path_hours`; `forecast_weeks` of `tasks.learn_history`; WEB-13): this file only puts
// them side by side and says how a bar is drawn. Beside them stands the time recorded in the calendars
// (`tasks.time_by_path`, capability `time_by_path`), work and private study apart: another figure than the hours done,
// which are noted by hand; the two are never added up.

import type { LearnHistory, PathEntry, PathHours, TimeByPath, TimeByPathRow } from './contract';

export interface TimeRow {
  id: string;
  title: string;
  icon: PathEntry['icon'];
  project?: string;
  /** Absent for a path that plans and notes no hours and is listed for its recorded time. */
  hours?: PathHours;
  /** The time recorded for the path in the window read; absent when there is none. */
  recorded?: TimeByPathRow;
  /** How much of the plan (its upper end) is done, 0..1, for the bar. */
  share: number;
  /** The hours done beyond the plan's upper end; 0 within it. */
  over: number;
  forecast?: NonNullable<LearnHistory['paths'][number]['forecast_weeks']>;
  /** The day the path is aimed at and what the engine says of it (capability `path_due`). */
  due?: DueInfo;
}

/** The day a path is aimed at: the engine's `due` and `due_plan`, and `due_outlook` of the series where it was read. */
export interface DueInfo {
  day: string;
  plan?: PathEntry['due_plan'];
  outlook?: LearnHistory['paths'][number]['due_outlook'];
}

/** The day of path `p`, or undefined when it has none. */
export function dueOf(p: Pick<PathEntry, 'due' | 'due_plan'>, outlook?: DueInfo['outlook']): DueInfo | undefined {
  if (!p.due) return undefined;
  return { day: p.due, ...(p.due_plan ? { plan: p.due_plan } : {}), ...(outlook ? { outlook } : {}) };
}

/** The days the recorded time is read over, today the last (the engine takes 400 at most). */
export const RECORDED_DAYS = 365;

/**
 * The paths that plan or note hours, have recorded time or a day they are aimed at, in the engine's order, each with its
 * bar and its forecast where there is one.
 */
export function timeRows(paths: readonly PathEntry[], history: LearnHistory | null, recorded: TimeByPath | null = null): TimeRow[] {
  const times = new Map((recorded?.paths ?? []).map((r) => [r.id, r] as const));
  const series = new Map((history?.paths ?? []).map((p) => [p.id, p] as const));
  return paths.flatMap((p) => {
    const hours = p.hours;
    const time = times.get(p.id);
    const due = dueOf(p, series.get(p.id)?.due_outlook);
    if (!hours && !time && !due) return [];
    const plan = hours?.planned_max ?? 0;
    const done = hours?.done ?? 0;
    const share = plan > 0 ? Math.min(1, done / plan) : done > 0 ? 1 : 0;
    const over = Math.max(0, round2(done - plan));
    const forecast = series.get(p.id)?.forecast_weeks;
    return [
      {
        id: p.id,
        title: p.title,
        icon: p.icon,
        ...(p.project ? { project: p.project } : {}),
        ...(hours ? { hours } : {}),
        ...(time ? { recorded: time } : {}),
        share,
        over: plan > 0 ? over : 0,
        ...(forecast ? { forecast } : {}),
        ...(due ? { due } : {}),
      },
    ];
  });
}

/**
 * The recorded time the table has no row for: of the paths the list of paths does not hold (finished, or gone). They are
 * named under the table, so no recorded time is left out without a word. `has` says which areas the page shows.
 */
export function otherRecorded(paths: readonly Pick<PathEntry, 'id'>[], recorded: TimeByPath | null, has: (area: string) => boolean = () => true): TimeByPathRow[] {
  const listed = new Set(paths.map((p) => p.id));
  return (recorded?.paths ?? []).filter((r) => !listed.has(r.id) && has(r.id.slice(0, r.id.lastIndexOf('/'))));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** A span of hours as one number when both ends are the same: `8`, `8–10`. */
export function span(min: number, max: number, format: (n: number) => string): string {
  return min === max ? format(min) : `${format(min)}–${format(max)}`;
}

/**
 * The weeks until done as shown, or null when the engine gave no forecast (a pace of 0, a series younger than four
 * weeks): the hours when the path plans some (their span), else the points.
 */
export function forecastWeeks(forecast: TimeRow['forecast']): { min: number; max: number } | null {
  if (!forecast) return null;
  const lo = forecast.hours_min;
  const hi = forecast.hours_max;
  if (lo !== undefined || hi !== undefined) {
    const a = Math.ceil(lo ?? hi!);
    const b = Math.ceil(hi ?? lo!);
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  if (forecast.points !== undefined) {
    const n = Math.ceil(forecast.points);
    return { min: n, max: n };
  }
  return null;
}

/** The projects of the rows, for the filter, by id. */
export function rowProjects(rows: readonly Pick<TimeRow, 'project'>[]): string[] {
  return [...new Set(rows.flatMap((r) => (r.project ? [r.project] : [])))].toSorted();
}
