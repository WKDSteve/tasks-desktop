// The view Worktime (`views/WorktimeView.svelte`): what it shows at once, kept between visits.

export type WorktimeSpan = 'week' | 'month' | 'year';
export const WORKTIME_SPANS: readonly WorktimeSpan[] = ['week', 'month', 'year'];

/** The span a stored text names; anything else (nothing stored, an old or foreign value) is the month. */
export function worktimeSpan(text: string | null): WorktimeSpan {
  return (WORKTIME_SPANS as readonly string[]).includes(text ?? '') ? (text as WorktimeSpan) : 'month';
}
