// The view Worktime (`views/WorktimeView.svelte`): what it shows at once, kept between visits.

import { addDays, addMonths } from './calendar';

export type WorktimeSpan = 'week' | 'month' | 'year';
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
