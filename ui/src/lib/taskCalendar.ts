// The task calendar: every task, open and finished, on the day of a date it carries (made, finished, due, start,
// changed, reminder), over a day, a week, a month, a year or a range of one's own. A reading view: the dates are the
// engine's (`tasks-export/1` for the open tasks, `tasks.finished` for the finished ones, WEB-13); this file only says
// which days a period has and on which of them each task stands.

import { addDays, addMonths, parseDate, startOfWeek } from './calendar';
import type { FinishedItem, TaskEntry } from './contract';

export type DateField = 'created' | 'done' | 'due' | 'start' | 'updated' | 'remind';
export const DATE_FIELDS: readonly DateField[] = ['created', 'done', 'due', 'start', 'updated', 'remind'];

export type Span = 'day' | 'week' | 'month' | 'year' | 'range';
export const SPANS: readonly Span[] = ['day', 'week', 'month', 'year', 'range'];

/** The fields a finished task carries in `tasks.finished`; the others only open tasks have (or the engine leaves out). */
export const FINISHED_FIELDS: ReadonlySet<DateField> = new Set<DateField>(['created', 'done']);

/** With the capability `finished_dates` a finished task carries every date of the calendar. */
export const FINISHED_FIELDS_DATED: ReadonlySet<DateField> = new Set<DateField>(DATE_FIELDS);

/** The fields a finished task carries, with (`dated`) or without the capability `finished_dates`. */
export function finishedFields(dated: boolean): ReadonlySet<DateField> {
  return dated ? FINISHED_FIELDS_DATED : FINISHED_FIELDS;
}

/**
 * What the engine can tell of the finished tasks: their dates (`finished_dates`), the window by the day made
 * (`finished_window`), the window by start, due, changed and reminder (`finished_window_dates`).
 */
export interface FinishedCaps {
  dated?: boolean;
  window?: boolean;
  dates?: boolean;
}

/** The longest range of one's own, in days: a longer one is cut there (a year and a bit). */
export const MAX_RANGE_DAYS = 400;

/** A period: its first and last day, both included. */
export interface Period {
  from: string;
  to: string;
}

/** The period of `span` around `anchor`; `range` takes `custom` (the ends swapped when the wrong way round, cut to `MAX_RANGE_DAYS`). */
export function periodOf(span: Span, anchor: string, custom?: Partial<Period>): Period {
  switch (span) {
    case 'day':
      return { from: anchor, to: anchor };
    case 'week': {
      const from = startOfWeek(anchor);
      return { from, to: addDays(from, 6) };
    }
    case 'month': {
      const from = addMonths(anchor, 0);
      return { from, to: addDays(addMonths(anchor, 1), -1) };
    }
    case 'year':
      return { from: `${anchor.slice(0, 4)}-01-01`, to: `${anchor.slice(0, 4)}-12-31` };
    case 'range': {
      const a = parseDate(custom?.from) ? custom!.from! : anchor;
      const b = parseDate(custom?.to) ? custom!.to! : a;
      const [from, to] = a <= b ? [a, b] : [b, a];
      const cut = addDays(from, MAX_RANGE_DAYS - 1);
      return { from, to: to > cut ? cut : to };
    }
  }
}

/** The anchor after a step forward (`1`) or back (`-1`); a range moves by its own length. */
export function stepPeriod(span: Span, anchor: string, direction: 1 | -1, custom?: Partial<Period>): { anchor: string; custom?: Period } {
  switch (span) {
    case 'day':
      return { anchor: addDays(anchor, direction) };
    case 'week':
      return { anchor: addDays(anchor, 7 * direction) };
    case 'month':
      return { anchor: addMonths(anchor, direction) };
    case 'year':
      return { anchor: `${Number(anchor.slice(0, 4)) + direction}-01-01` };
    case 'range': {
      const p = periodOf('range', anchor, custom);
      const length = daysBetween(p.from, p.to) + 1;
      const moved = { from: addDays(p.from, length * direction), to: addDays(p.to, length * direction) };
      return { anchor: moved.from, custom: moved };
    }
  }
}

/** Whole days from `a` to `b` (negative when `b` is earlier); 0 for text that is no day. */
export function daysBetween(a: string, b: string): number {
  const x = parseDate(a);
  const y = parseDate(b);
  if (!x || !y) return 0;
  return Math.round((y.getTime() - x.getTime()) / 86_400_000);
}

/** Every day of a period, in order. */
export function daysIn(period: Period): string[] {
  const out: string[] = [];
  for (let day = period.from; day <= period.to && out.length <= MAX_RANGE_DAYS + 366; day = addDays(day, 1)) out.push(day);
  return out;
}

/** The days a tile grid shows for a period: whole weeks, Monday first; the days outside the period are `null`. */
export function gridOf(period: Period): (string | null)[][] {
  const first = startOfWeek(period.from);
  const weeks: (string | null)[][] = [];
  for (let monday = first; monday <= period.to; monday = addDays(monday, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => {
      const day = addDays(monday, i);
      return day >= period.from && day <= period.to ? day : null;
    }));
  }
  return weeks;
}

/** The months of a year as periods (for the twelve small grids of the year). */
export function monthsOf(year: string): Period[] {
  return Array.from({ length: 12 }, (_, m) => {
    const from = `${year}-${String(m + 1).padStart(2, '0')}-01`;
    return { from, to: addDays(addMonths(from, 1), -1) };
  });
}

/** A task as the calendar draws it: open (its entry) or finished (its Backlog entry). */
export type CalendarItem =
  | { id: string; title: string; done: false; day: string; task: TaskEntry }
  | { id: string; title: string; done: true; day: string; item: FinishedItem };

/** The day of `field` a value names: `YYYY-MM-DD`, or the day of a timestamp (`updated` may carry a time). */
function dayOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const day = value.slice(0, 10);
  return parseDate(day) ? day : undefined;
}

/** The day an open task stands on for `field`; none for `done` (an open task is not finished). */
export function openDay(task: TaskEntry, field: DateField): string | undefined {
  switch (field) {
    case 'created':
      return dayOf(task.created);
    case 'updated':
      return dayOf(task.updated);
    case 'due':
      return dayOf(task.due);
    case 'start':
      return dayOf(task.start);
    case 'remind':
      return dayOf(task.remind);
    case 'done':
      return undefined;
  }
}

/**
 * The day a finished task stands on for `field`: what `tasks.finished` carries (`created`, `done`; with the capability
 * `finished_dates` also `start`, `due`, `updated`, `remind`, absent without it).
 */
export function finishedDay(item: FinishedItem, field: DateField): string | undefined {
  switch (field) {
    case 'created':
      return dayOf(item.created);
    case 'done':
      return dayOf(item.done);
    case 'updated':
      return dayOf(item.updated);
    case 'due':
      return dayOf(item.due);
    case 'start':
      return dayOf(item.start);
    case 'remind':
      return dayOf(item.remind);
  }
}

/**
 * The tasks on the days of `period` by `field`, by day (only days that have one). Inside a day: open before finished,
 * then the more urgent (prio), then the title. A task without the date is in `undated` (counted, not drawn).
 */
export function itemsByDay(
  open: readonly TaskEntry[],
  finished: readonly FinishedItem[],
  field: DateField,
  period: Period,
  dated = false,
): { days: Map<string, CalendarItem[]>; undated: number } {
  const days = new Map<string, CalendarItem[]>();
  let missing = 0;
  const put = (entry: CalendarItem): void => {
    if (entry.day < period.from || entry.day > period.to) return;
    const list = days.get(entry.day);
    if (list) list.push(entry);
    else days.set(entry.day, [entry]);
  };
  for (const task of open) {
    const day = openDay(task, field);
    if (day === undefined) missing += field === 'done' ? 0 : 1;
    else put({ id: task.id, title: task.title, done: false, day, task });
  }
  for (const item of finished) {
    const day = finishedDay(item, field);
    if (day === undefined) missing += finishedFields(dated).has(field) ? 1 : 0;
    else put({ id: item.id, title: item.title, done: true, day, item });
  }
  const prio = (e: CalendarItem): number => (e.done ? e.item.prio : e.task.prio) ?? 9;
  for (const list of days.values()) {
    list.sort((a, b) => Number(a.done) - Number(b.done) || prio(a) - prio(b) || a.title.localeCompare(b.title));
  }
  return { days, undated: missing };
}

/** A question for `tasks.finished` (the days and which day they look at). */
export interface FinishedAsk {
  since?: string;
  until?: string;
  window?: Exclude<DateField, 'done'>;
}

/**
 * The question for `tasks.finished` that holds every finished task of `period` by `field`, or null when they carry no
 * such date (`caps`: what the engine can tell).
 */
export function finishedWindow(field: DateField, period: Period, caps: FinishedCaps = {}): FinishedAsk | null {
  // `done`: the engine's window is that day.
  if (field === 'done') return { since: period.from, until: period.to };
  if (field === 'created') {
    // The engine looks at the day made (`finished_window`): exactly the tasks made in the period. Without it: a task is
    // finished on or after the day it was made, so those made in the period are among the ones finished from its first
    // day on (no end).
    return caps.window ? { since: period.from, until: period.to, window: 'created' } : { since: period.from };
  }
  // Start, due, changed, reminder: the engine looks at that day (`finished_window_dates`), exactly the tasks of the
  // period. An older engine has no window for them: every finished task is asked, newest first, as far as the pages go
  // (the view says when it read only the newest).
  if (!caps.dated) return null;
  return caps.dates ? { since: period.from, until: period.to, window: field } : {};
}

/** A key of a question: the same key, the same answer (a step to the next period need not read again). */
export function askKey(ask: FinishedAsk | null, area: string | undefined): string {
  return ask === null ? '' : JSON.stringify([ask.since ?? '', ask.until ?? '', ask.window ?? '', area ?? '']);
}

/** The level of a day in the year's density (0 none, 1..4 by share of the busiest day of the year). */
export function heatLevel(count: number, most: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0 || most <= 0) return 0;
  const share = count / most;
  return share > 0.75 ? 4 : share > 0.5 ? 3 : share > 0.25 ? 2 : 1;
}

/** What the person chose in the task calendar, kept between visits. */
export interface TaskCalendarPrefs {
  field: DateField;
  span: Span;
  finished: boolean;
}

export const DEFAULT_PREFS: TaskCalendarPrefs = { field: 'done', span: 'month', finished: true };

/** The kept choice from its text; whatever is not a known value falls back to the default. */
export function parseCalendarPrefs(text: string | null): TaskCalendarPrefs {
  if (text === null) return { ...DEFAULT_PREFS };
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_PREFS };
    const r = raw as Record<string, unknown>;
    return {
      field: DATE_FIELDS.includes(r.field as DateField) ? (r.field as DateField) : DEFAULT_PREFS.field,
      span: SPANS.includes(r.span as Span) ? (r.span as Span) : DEFAULT_PREFS.span,
      finished: typeof r.finished === 'boolean' ? r.finished : DEFAULT_PREFS.finished,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}
