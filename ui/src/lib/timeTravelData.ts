// The data of the time travel (concept D1, D6 in the vault): the history of the filter per day, fetched once from the
// engine (`tasks.activity`) and then read from memory for every window the player shows. No task is counted here: the
// engine counts what was created and finished per day, and the open tasks per area (`tasks.areas`); this module only
// adds up the engine's days of a window, and walks back from today's open tasks by the engine's balance (rule WEB-13).

import type { Activity, ActivityRow } from './contract';
import { pause, setSpan, type Player } from './timeTravel';

/** One day of the series: what the engine counted, and how many tasks were open at its end (null: cannot say). */
export interface Day {
  day: string;
  created: number;
  finished: number;
  open: number | null;
}

/** The history of the filter, day by day, oldest first; the last day is `until`. */
export interface Series {
  since: string;
  until: string;
  days: Day[];
  /** The filter named more areas than are asked one by one: the series is of the whole vault. */
  whole: boolean;
  /** Finished files without a day in their name (in no day). */
  undated: number;
  /** What the engine could not read; the rest is still the answer. */
  incomplete: string[];
}

/** What a window of the player shows (D2): the days `from`..`to` (both included). */
export interface Stand {
  from: string;
  to: string;
  created: number;
  finished: number;
  /** finished minus created: positive when the backlog shrank (the engine's sign). */
  balance: number;
  /** Open at the end of the window; null when the open tasks of the filter are not known. */
  open: number | null;
}

/**
 * The activities of several areas as one, asked with the same window and `by`: the rows of the same index added up
 * (the engine counts each area; an area is in one document only). Null for no document; one document is itself.
 */
export function sumActivities(docs: readonly Activity[]): Activity | null {
  const [head, ...rest] = docs;
  if (!head) return null;
  if (rest.length === 0) return head;
  const add = (a: ActivityRow, b: ActivityRow | undefined): ActivityRow => {
    if (!b) return a;
    const created = a.created + b.created;
    const finished = a.finished + b.finished;
    return {
      start: a.start,
      end: a.end,
      created,
      finished,
      balance: a.balance + b.balance,
      effort_days_done: a.effort_days_done + b.effort_days_done,
      done_without_effort: a.done_without_effort + b.done_without_effort,
      effort_days_new: a.effort_days_new + b.effort_days_new,
      new_without_effort: a.new_without_effort + b.new_without_effort,
      // a quotient and a lead time do not add up: left out of a sum (the player shows neither)
      lead_days: { count: a.lead_days.count + b.lead_days.count, missing: a.lead_days.missing + b.lead_days.missing },
    };
  };
  const out: Activity = {
    ...head,
    rows: head.rows.map((row, i) => rest.reduce((sum, doc) => add(sum, doc.rows[i]), row)),
    total: rest.reduce((sum, doc) => add(sum, doc.total), head.total),
    undated: rest.reduce((n, doc) => n + doc.undated, head.undated),
    incomplete: [...new Set([head, ...rest].flatMap((doc) => doc.incomplete))],
  };
  delete out.area;
  return out;
}

/**
 * The series of an activity asked by day. `openNow` is the number of open tasks of the filter today, the end of the
 * last day (the engine's `open` per area); each day before has the open tasks of the day after, less what that day
 * created and plus what it finished (the engine's `balance`). A task that never had a `created` day counts as open on
 * every day. Null for an activity by week (the player walks by day).
 */
export function seriesOf(doc: Activity, openNow: number | null, whole = false): Series | null {
  if (doc.by !== 'day') return null;
  const days: Day[] = doc.rows.map((r) => ({ day: r.start, created: r.created, finished: r.finished, open: null }));
  if (openNow !== null) {
    let open = openNow;
    for (let i = days.length - 1; i >= 0; i -= 1) {
      const day = days[i] as Day;
      day.open = Math.max(0, open);
      open = open - day.created + day.finished;
    }
  }
  return { since: doc.since, until: doc.until, days, whole, undated: doc.undated, incomplete: doc.incomplete };
}

/**
 * The window `from`..`to` (positions of the player: days since the first day, both included; see `windowAt`), cut to
 * the series. Null for a series without days.
 */
export function standOf(series: Series, from: number, to: number): Stand | null {
  const last = series.days.length - 1;
  if (last < 0) return null;
  const clamp = (n: number) => Math.min(last, Math.max(0, Number.isFinite(n) ? Math.floor(n) : 0));
  const a = clamp(Math.min(from, to));
  const b = clamp(Math.max(from, to));
  let created = 0;
  let finished = 0;
  for (let i = a; i <= b; i += 1) {
    const day = series.days[i] as Day;
    created += day.created;
    finished += day.finished;
  }
  const end = series.days[b] as Day;
  return { from: (series.days[a] as Day).day, to: end.day, created, finished, balance: finished - created, open: end.open };
}

/**
 * The player follows a new series (another filter or window): it holds (D4: a change of the filter stops the playing)
 * and its span is the new series' (the position stays, cut at the new end).
 */
export function followSeries(p: Player, series: Series): Player {
  return setSpan(pause(p), Math.max(0, series.days.length - 1));
}

/** A series of the days `since`..`until` in which nothing happened and nothing was open (a filter that keeps no area). */
export function emptySeries(since: string, until: string): Series {
  const days: Day[] = [];
  for (let t = Date.parse(`${since}T00:00:00Z`); t <= Date.parse(`${until}T00:00:00Z`); t += 86_400_000) {
    days.push({ day: new Date(t).toISOString().slice(0, 10), created: 0, finished: 0, open: 0 });
  }
  return { since, until, days, whole: false, undated: 0, incomplete: [] };
}

/** The day `days - 1` days before `until` (ISO dates): the first day of a window of `days` days ending at `until`. */
export function sinceOf(until: string, days: number): string {
  const t = Date.parse(`${until}T00:00:00Z`) - (Math.max(1, Math.floor(days)) - 1) * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** The most days the engine answers by day (`tasks.activity`: at most 800 rows). */
export const MAX_DAYS = 800;
/** The days the player plays by default: 120 days, 40 s at 1x in mode `smooth` (D8). */
export const DEFAULT_DAYS = 120;

/**
 * The open tasks of the areas asked (the engine's count per area, `tasks.areas`): the whole vault for `undefined`.
 * Null when an area is not known or names no count.
 */
export function openOf(asked: readonly (string | undefined)[], areas: readonly { name: string; open?: number }[]): number | null {
  if (asked.length === 1 && asked[0] === undefined) {
    if (areas.length === 0 || areas.some((a) => typeof a.open !== 'number')) return null;
    return areas.reduce((n, a) => n + (a.open ?? 0), 0);
  }
  let sum = 0;
  for (const name of asked) {
    const area = areas.find((a) => a.name === name);
    if (!area || typeof area.open !== 'number') return null;
    sum += area.open;
  }
  return sum;
}
