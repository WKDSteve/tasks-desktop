// The section "Period and sessions" of the statistics: what the person chose (the kind of period, the pause of the
// sessions), what is asked of the engine for it, and the answer laid out for the drawing. Every figure is the engine's
// (`tasks.activity`, WEB-13): the page puts two of its answers side by side (the period and the one before it), it
// counts no task. The period itself is the one of the tile Today (`daily.ts`).

import type { Activity, ActivityRow, ActivitySession } from './contract';
import { PERIOD_MODES, periodDays, shiftPeriod, type Days, type Period, type PeriodMode } from './daily';
import { isDay } from './finished';

// ── what the person chose ─────────────────────────────────────────────────────────────────────────────────────────

/** The pauses offered, in minutes: the engine takes 30 to 240. */
export const GAPS = [30, 45, 60, 90, 120, 180, 240] as const;
export const GAP_DEFAULT = 60;

export interface ActivityPrefs {
  mode: PeriodMode;
  /** The days of a period the person names. */
  from?: string;
  to?: string;
  /** The longest pause inside a session, in minutes. */
  gap: number;
}

export const defaultActivityPrefs = (): ActivityPrefs => ({ mode: 'week', gap: GAP_DEFAULT });

/** The remembered choice; anything that is not one (an older version, a damaged entry) is the first choice. */
export function parseActivityPrefs(raw: string | null | undefined): ActivityPrefs {
  const out = defaultActivityPrefs();
  if (raw === null || raw === undefined) return out;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return out;
    const v = value as Record<string, unknown>;
    if ((PERIOD_MODES as readonly unknown[]).includes(v['mode'])) out.mode = v['mode'] as PeriodMode;
    if (typeof v['from'] === 'string' && isDay(v['from'])) out.from = v['from'];
    if (typeof v['to'] === 'string' && isDay(v['to'])) out.to = v['to'];
    if ((GAPS as readonly unknown[]).includes(v['gap'])) out.gap = v['gap'] as number;
  } catch {
    return defaultActivityPrefs();
  }
  return out;
}

// ── what is asked ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The most days a period is drawn day by day; a longer one is drawn by week (and the engine gives at most 800 rows). */
export const DAYS_MAX = 62;

const dayCount = (days: Days): number => Math.round((Date.parse(`${days.until}T00:00:00Z`) - Date.parse(`${days.since}T00:00:00Z`)) / 86_400_000) + 1;

const dayAfter = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface ActivityAsk {
  now: Days;
  /** What the period is compared with; null: nothing (a day that is still running has no fair match). */
  before: Days | null;
  by: 'day' | 'week';
  /** The period holds today: it is not over, and is compared with as many days of the one before as have begun. */
  running: boolean;
  /** `running`: the days of the period that have begun, today included. */
  begun?: number;
}

/**
 * The days of the period, what it is compared with, and how the rows are cut. A period that is over is compared with
 * the whole period before it. One that holds today is not: a week on its Thursday beside a whole week would always look
 * like less. It is compared with the first days of the period before, as many as have begun now; a single day that is
 * still running is compared with nothing.
 */
export function activityAsk(period: Period, today: string): ActivityAsk {
  const now = periodDays(period);
  const whole = periodDays(shiftPeriod(period, -1));
  const by = dayCount(now) > DAYS_MAX ? 'week' : 'day';
  if (today < now.since || today > now.until) return { now, before: whole, by, running: false };
  const begun = dayCount({ since: now.since, until: today });
  if (now.since === now.until) return { now, before: null, by, running: true, begun };
  const end = dayAfter(whole.since, begun - 1);
  return { now, before: { since: whole.since, until: end < whole.until ? end : whole.until }, by, running: true, begun };
}

// ── the figures ───────────────────────────────────────────────────────────────────────────────────────────────────

export const ACTIVITY_FIGURES = ['created', 'finished', 'balance', 'ratio', 'effort', 'lead', 'commits'] as const;
export type ActivityFigure = (typeof ACTIVITY_FIGURES)[number];

export interface FigureValue {
  figure: ActivityFigure;
  /** The number of the period; null: not known (no finished task for the lead time). */
  value: number | null;
  /** The number minus the one of the period before; null where one of the two is not known, or the figure has none. */
  delta: number | null;
  /** `ratio`: finished per created in whole numbers, as small as they get (14 per 6 is 7 per 3). */
  per?: { finished: number; created: number };
  /** `lead`: the 90th percentile, in days. */
  p90?: number;
  /** `effort`: the finished tasks that name no effort (not estimated, said beside the sum). */
  without?: number;
  /** `commits`: the history was longer than what is read, there are at least this many. */
  atLeast?: true;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

const minus = (a: number | null | undefined, b: number | null | undefined): number | null =>
  a === null || a === undefined || b === null || b === undefined ? null : Math.round((a - b) * 100) / 100;

/**
 * The figures of a period beside those it is compared with (null: nothing to compare with, or not read). The effort is
 * that of the finished tasks. The commits are those `commitsOf` found; null (no history to read, an engine that does
 * not count them) leaves the figure out.
 */
export function figuresOf(now: ActivityRow, before: ActivityRow | null, commits: CommitCount | null = null): FigureValue[] {
  // with nothing on one side there is nothing to shorten: "5 finished per 0 new" stands as counted
  const divisor = now.finished === 0 || now.created === 0 ? 1 : gcd(now.finished, now.created);
  return [
    { figure: 'created', value: now.created, delta: minus(now.created, before?.created) },
    { figure: 'finished', value: now.finished, delta: minus(now.finished, before?.finished) },
    { figure: 'balance', value: now.balance, delta: minus(now.balance, before?.balance) },
    { figure: 'ratio', value: null, delta: null, per: { finished: now.finished / divisor, created: now.created / divisor } },
    { figure: 'effort', value: now.effort_days_done, delta: minus(now.effort_days_done, before?.effort_days_done), without: now.done_without_effort },
    {
      figure: 'lead',
      value: now.lead_days.median ?? null,
      delta: minus(now.lead_days.median, before?.lead_days.median),
      ...(now.lead_days.p90 !== undefined ? { p90: now.lead_days.p90 } : {}),
    },
    ...(commits !== null ? [{ figure: 'commits' as const, value: commits.now, delta: minus(commits.now, commits.before), ...(commits.atLeast ? { atLeast: true as const } : {}) }] : []),
  ];
}

export interface CommitCount {
  now: number;
  /** Of what the period is compared with; null: not known. */
  before: number | null;
  atLeast: boolean;
}

/**
 * The commits of the vault in the period, each by its own day: the sum the engine gives beside the sessions, not the
 * sum of the sessions (one of them belongs whole to the day it began). A history cut on either side has no fair
 * difference.
 */
export function commitsOf(sessions: Activity | null, before: Activity | null): CommitCount | null {
  const now = sessions?.total.commits;
  if (now === undefined) return null;
  const cut = sessions?.truncated === true;
  return { now, before: cut || before?.truncated === true ? null : (before?.total.commits ?? null), atLeast: cut };
}

// ── the sessions ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface SessionRow {
  /** The start as the engine wrote it: unique in a document. */
  key: string;
  /** The day it began (the day it belongs to). */
  day: string;
  /** `HH:MM`. */
  from: string;
  to: string;
  /** The day it ended, where that is another one. */
  endDay?: string;
  /** From the first commit to the last, in minutes; 0 for one commit. */
  minutes: number;
  commits: number;
  created: number;
  finished: number;
  balance: number;
  /** The tasks it made and finished, by id; absent when the engine names none (nothing changed, or it cannot). */
  tasks?: { created: readonly string[]; finished: readonly string[]; /** The engine cut one of the two lists. */ cut: boolean };
}

const minuteOf = (stamp: string): number => Date.parse(`${stamp}:00Z`) / 60_000;

/** The sessions that began in `days`, newest first. */
export function sessionRows(sessions: readonly ActivitySession[], days: Days): SessionRow[] {
  const rows: SessionRow[] = [];
  for (const s of sessions) {
    const day = s.start.slice(0, 10);
    if (day < days.since || day > days.until) continue;
    const endDay = s.end.slice(0, 10);
    const minutes = minuteOf(s.end) - minuteOf(s.start);
    rows.push({
      key: s.start,
      day,
      from: s.start.slice(11, 16),
      to: s.end.slice(11, 16),
      ...(endDay !== day ? { endDay } : {}),
      minutes: Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : 0,
      commits: s.commits,
      created: s.created,
      finished: s.finished,
      balance: s.finished - s.created,
      ...((s.created_ids?.length ?? 0) + (s.finished_ids?.length ?? 0) > 0
        ? { tasks: { created: s.created_ids ?? [], finished: s.finished_ids ?? [], cut: s.ids_truncated === true } }
        : {}),
    });
  }
  return rows.toSorted((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
}

// ── the bars ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ActivityBar {
  /** The day, or the first day of the week. */
  start: string;
  end: string;
  created: number;
  finished: number;
  /** The heights of the two bars as fractions of the tallest bar of the chart (0 to 1). */
  up: number;
  down: number;
}

/** A bar per row of the engine: finished upward, created downward, both on the scale of the largest count. */
export function barsOf(rows: readonly ActivityRow[]): { bars: ActivityBar[]; top: number } {
  const top = rows.reduce((most, r) => Math.max(most, r.created, r.finished), 0);
  return {
    top,
    bars: rows.map((r) => ({
      start: r.start,
      end: r.end,
      created: r.created,
      finished: r.finished,
      up: top === 0 ? 0 : r.finished / top,
      down: top === 0 ? 0 : r.created / top,
    })),
  };
}
