// "End open" and "end now" of a calendar entry. With the capability `time_open_entries` (way B, Stefan's decision of
// 2026-12-16) an open entry is one with a beginning and no end (`- 09:00- work: Title`) that the engine counts up to now;
// without it (way A of 2026-12-14) the end stays a plain range in the file and these only fill the form and mark a
// running entry. Apart from `timeEntries` so the start of the page stays small
// (only the form and the hour grid, both loaded later, take them).
import type { TimeEntryItem } from './contract';
import { clockOf, hoursText, minutesOf, type TimeEntryForm } from './timeEntries';

/**
 * The end of an entry whose end is not known yet ("end open"): the beginning and one step of the grid (a quarter hour
 * when the grid has none), a plain range the engine counts until the end is set; never past midnight (`00:00`). Null
 * when the beginning is no time.
 */
export function openEnd(start: string, step: number | null): string | null {
  const from = minutesOf(start);
  if (from === null) return null;
  const to = Math.min(24 * 60, from + Math.max(1, step ?? 15));
  return to === 24 * 60 ? '00:00' : clockOf(to);
}

/**
 * The form of a new entry with its end open, as most entries begin: they run (Stefan's wish of 2026-12-30). Only today,
 * on another day an open entry counts nothing. At the wall time `at` (`YYYY-MM-DDTHH:MM`), when given, it must have
 * begun: a later place of the day is a plan. `end` stays in the form for the one who takes the open end back.
 */
export function runningForm(form: TimeEntryForm, today: string, at?: string): TimeEntryForm {
  const later = at !== undefined && (minutesOf(form.start) ?? 0) > (minutesOf(at.slice(11, 16)) ?? 0);
  return form.date !== today || form.allDay || later ? form : { ...form, open: true };
}

/**
 * "End now" of a form at the wall time `at` (`YYYY-MM-DDTHH:MM`): the minute of now, offered only on the day of the
 * entry and when now is after its beginning; else null.
 */
export function endNow(date: string, start: string, at: string): string | null {
  const from = minutesOf(start);
  if (from === null || at.slice(0, 10) !== date) return null;
  const now = minutesOf(at.slice(11, 16));
  return now !== null && now > from ? clockOf(now) : null;
}

/**
 * An entry still running at the wall time `at`: on that day, begun and not yet ended. Every entry whose range holds now
 * is running, not only one of "end open" (the file does not tell them apart, way A): on purpose, not a slip.
 */
export function runningAt(entry: Pick<TimeEntryItem, 'date' | 'all_day' | 'start' | 'end' | 'open'>, at: string): boolean {
  if (entry.all_day || entry.date !== at.slice(0, 10)) return false;
  const from = minutesOf(entry.start);
  const now = minutesOf(at.slice(11, 16));
  // an open entry (capability `time_open_entries`) runs from its beginning until it has its end
  if (entry.open === true) return from !== null && now !== null && from <= now;
  const to = minutesOf(entry.end === '00:00' ? '24:00' : entry.end);
  return from !== null && to !== null && now !== null && from <= now && now < to;
}

/**
 * How far an open entry begun at `start` has come at the wall time `at`: on its day the minute of now once it has begun
 * (it goes on with the clock between two reads of the engine), else `end`. Its block says so, it is not drawn as long.
 */
export function liveEnd(entry: Pick<TimeEntryItem, 'date' | 'open'>, start: number, end: number, at: string): number {
  if (entry.open !== true || entry.date !== at.slice(0, 10)) return end;
  const now = minutesOf(at.slice(11, 16));
  return now !== null && now > start ? now : end;
}

/**
 * The span of a block in the hour grid (Stefan's wish of 2026-12-14: seen at a glance, not only in the tooltip; his choice
 * of the same day: the beginning, an arrow to the end, then the length behind an hourglass). `withEnd` is the day, where
 * there is room: `09:30→10:15`; the week shows the beginning only: `09:30`. The end of the day is `00:00`, as the fields
 * show it. `length` is the text behind the hourglass, `0:45`; of an entry of which only a part counts (`part`, both
 * figures as the engine gave them) what counts and the whole, `1:00/1:30` (Stefan's choice of 2026-12-20).
 */
export function spanParts(start: number, end: number, withEnd: boolean, part?: { counted: number; minutes: number }): { at: string; length: string } {
  const to = end >= 24 * 60 ? 0 : end;
  const length = part ? `${hoursText(part.counted)}/${hoursText(part.minutes)}` : hoursText(end - start);
  return { at: withEnd ? `${clockOf(start)}→${clockOf(to)}` : clockOf(start), length };
}

/**
 * The span of the block of an open entry, one line at its beginning: `09:30→…` in the day, `09:30` in the week, then the
 * length up to now (`now`, a minute of the day; with `part` as in `spanParts`), none where nothing runs (a day gone by).
 */
export function openParts(start: number, now: number | null, withEnd: boolean, part?: { counted: number; minutes: number }): { at: string; length: string } {
  const at = withEnd ? `${clockOf(start)}→…` : clockOf(start);
  return { at, length: now === null ? '' : spanParts(start, now, false, part).length };
}

/** The text of the block of an entry with an open beginning, one line at its end: `…→10:15` in the day, `→10:15` in the week. */
export const openStartParts = (end: number, withStart: boolean): { at: string; length: string } => ({ at: `${withStart ? '…' : ''}→${clockOf(end >= 24 * 60 ? 0 : end)}`, length: '' });

/** The length of a lunch break, in minutes, until one is chosen (Stefan's wish of 2026-12-14: "30 minutes, right now"). */
export const LUNCH_MINUTES = 30;
/** The lengths a lunch break may have (Stefan's choice of 2026-12-14: any number of minutes, not a list). */
export const LUNCH_MIN = 1;
export const LUNCH_MAX = 240;

/** A length typed in: whole minutes within `LUNCH_MIN`..`LUNCH_MAX`, else null (the field keeps the last good one). */
export function lunchMinutesOf(text: string): number | null {
  if (!/^\s*\d+\s*$/.test(text)) return null;
  const n = Number(text);
  return n >= LUNCH_MIN && n <= LUNCH_MAX ? n : null;
}

/**
 * A lunch break from the wall time `at` (`YYYY-MM-DDTHH:MM`): today, from the minute of now for `minutes`. Null when it
 * would run past midnight: it is not offered rather than cut short, so it always lasts as long as chosen.
 */
export function lunchBreak(at: string, minutes = LUNCH_MINUTES): { date: string; start: string; end: string } | null {
  const from = minutesOf(at.slice(11, 16));
  if (from === null || from + minutes > 24 * 60) return null;
  const to = from + minutes;
  return { date: at.slice(0, 10), start: clockOf(from), end: to === 24 * 60 ? '00:00' : clockOf(to) };
}
