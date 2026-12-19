// The view Worktime (`views/WorktimeView.svelte`): what it shows at once, kept between visits.

import { addDays, addMonths, startOfWeek } from './calendar';
import type { TimeEntryItem } from './contract';

export type WorktimeSpan = 'week' | 'month' | 'year';

/**
 * What the plan under the overview shows (Stefan's wish of 2026-12-18): the hour grid of one day, of the seven days of its
 * week, or the days of its month with their entries listed.
 */
export type PlanSpan = 'day' | 'week' | 'month';
export const PLAN_SPANS: readonly PlanSpan[] = ['day', 'week', 'month'];

/** The days the plan of `span` around `day` shows: the day, its week from Monday, or its month. `day` must be a date. */
export function planDaysOf(span: PlanSpan, day: string): string[] {
  if (span === 'day') return [day];
  if (span === 'week') {
    const monday = startOfWeek(day);
    return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  }
  const first = addMonths(day, 0);
  const next = addMonths(day, 1);
  const out: string[] = [];
  for (let d = first; d < next; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * The entries of each day as the month of the plan lists them: the whole days first, then by their beginning (an entry
 * without one last), equal ones in the order the engine gave.
 */
export function entriesByDay(items: readonly TimeEntryItem[]): Map<string, TimeEntryItem[]> {
  const out = new Map<string, TimeEntryItem[]>();
  for (const e of items) {
    const list = out.get(e.date);
    if (list) list.push(e);
    else out.set(e.date, [e]);
  }
  const rank = (e: TimeEntryItem): string => (e.all_day ? '0' : e.start ? `1${e.start}` : '2');
  for (const [day, list] of out) out.set(day, list.toSorted((a, b) => rank(a).localeCompare(rank(b))));
  return out;
}
export const WORKTIME_SPANS: readonly WorktimeSpan[] = ['week', 'month', 'year'];

/** The span a stored text names; anything else (nothing stored, an old or foreign value) is the month. */
export function worktimeSpan(text: string | null): WorktimeSpan {
  return (WORKTIME_SPANS as readonly string[]).includes(text ?? '') ? (text as WorktimeSpan) : 'month';
}

/**
 * The day the plan goes to from `day`: a day (`'day'`), or the span shown above, to the same weekday (a week) or the same
 * day of the month (a month, a year); a day the month of the goal has not (the 31st, the 29th of February) is its last.
 * `day` must be a date.
 */
export function planStep(day: string, by: 'day' | WorktimeSpan, direction: 1 | -1): string {
  if (by === 'day') return addDays(day, direction);
  if (by === 'week') return addDays(day, 7 * direction);
  const first = addMonths(day, by === 'month' ? direction : 12 * direction);
  const last = addDays(addMonths(first, 1), -1);
  const wanted = `${first.slice(0, 8)}${day.slice(8, 10)}`;
  return wanted > last ? last : wanted;
}
