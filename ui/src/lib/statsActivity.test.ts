import { describe, expect, it } from 'vitest';
import { activityOf, activityRow } from './appDouble';
import type { Activity, ActivityRow, ActivitySession } from './contract';
import {
  activityAsk,
  barsOf,
  DAYS_MAX,
  defaultActivityPrefs,
  commitsOf,
  figuresOf,
  GAPS,
  parseActivityPrefs,
  sessionRows,
} from './statsActivity';

const row = (created: number, finished: number, more: Partial<ActivityRow> = {}): ActivityRow => ({ ...activityRow('2026-11-10', created, finished, '2026-11-16'), ...more });
const session = (start: string, end: string, commits: number, created = 0, finished = 0): ActivitySession => ({ start, end, commits, created, finished });
const bySession = (sessions: ActivitySession[], more: Partial<Activity> = {}): Activity =>
  ({ ...activityOf({ since: '2026-11-03', until: '2026-11-16', by: 'session' }, []), sessions, gap: 60, ...more }) as Activity;

describe('the remembered choice', () => {
  it('starts with the week and a pause of an hour', () => {
    expect(defaultActivityPrefs()).toEqual({ mode: 'week', gap: 60 });
    expect(parseActivityPrefs(null)).toEqual(defaultActivityPrefs());
  });

  it('keeps what is a choice and drops what is none', () => {
    expect(parseActivityPrefs(JSON.stringify({ mode: 'custom', from: '2026-11-01', to: '2026-11-09', gap: 120 }))).toEqual({
      mode: 'custom',
      from: '2026-11-01',
      to: '2026-11-09',
      gap: 120,
    });
    // a pause the engine would refuse, a day that is none, a mode of another version
    expect(parseActivityPrefs(JSON.stringify({ mode: 'year', from: '2026-13-01', to: 7, gap: 10 }))).toEqual(defaultActivityPrefs());
    expect(parseActivityPrefs(JSON.stringify({ gap: '60' }))).toEqual(defaultActivityPrefs());
    for (const damaged of ['', '{', 'null', '[]', '"week"']) expect(parseActivityPrefs(damaged)).toEqual(defaultActivityPrefs());
  });

  it('offers only pauses the engine takes (30 to 240 minutes)', () => {
    expect(Math.min(...GAPS)).toBe(30);
    expect(Math.max(...GAPS)).toBe(240);
    expect(GAPS).toContain(defaultActivityPrefs().gap);
  });
});

describe('what is asked', () => {
  it('asks a period that is over and the whole one right before it', () => {
    const today = '2026-12-01';
    expect(activityAsk({ mode: 'day', anchor: '2026-11-12' }, today)).toEqual({
      now: { since: '2026-11-12', until: '2026-11-12' },
      before: { since: '2026-11-11', until: '2026-11-11' },
      by: 'day',
      running: false,
    });
    expect(activityAsk({ mode: 'week', anchor: '2026-11-12' }, today)).toEqual({
      now: { since: '2026-11-09', until: '2026-11-15' },
      before: { since: '2026-11-02', until: '2026-11-08' },
      by: 'day',
      running: false,
    });
    // a month is compared with the whole month before, whatever their lengths
    expect(activityAsk({ mode: 'month', anchor: '2026-03-15' }, today)).toMatchObject({
      now: { since: '2026-03-01', until: '2026-03-31' },
      before: { since: '2026-02-01', until: '2026-02-28' },
    });
    expect(activityAsk({ mode: 'custom', anchor: '2026-11-12', from: '2026-11-05', to: '2026-11-09' }, today)).toMatchObject({
      now: { since: '2026-11-05', until: '2026-11-09' },
      before: { since: '2026-10-31', until: '2026-11-04' },
    });
  });

  it('compares a period that is still running with as many days of the one before as have begun', () => {
    // a Thursday: four days of the week have begun, and four days of the week before are their match
    expect(activityAsk({ mode: 'week', anchor: '2026-11-12' }, '2026-11-12')).toEqual({
      now: { since: '2026-11-09', until: '2026-11-15' },
      before: { since: '2026-11-02', until: '2026-11-05' },
      by: 'day',
      running: true,
      begun: 4,
    });
    // the last day of the week: the whole week before
    expect(activityAsk({ mode: 'week', anchor: '2026-11-15' }, '2026-11-15')).toMatchObject({ before: { since: '2026-11-02', until: '2026-11-08' }, running: true, begun: 7 });
    // the 31st of March has no match in February: the month before ends where it ends
    expect(activityAsk({ mode: 'month', anchor: '2026-03-31' }, '2026-03-31')).toMatchObject({ before: { since: '2026-02-01', until: '2026-02-28' }, running: true });
    expect(activityAsk({ mode: 'month', anchor: '2026-03-10' }, '2026-03-10')).toMatchObject({ before: { since: '2026-02-01', until: '2026-02-10' }, begun: 10 });
    // a day that is not over is compared with nothing
    expect(activityAsk({ mode: 'day', anchor: '2026-11-12' }, '2026-11-12')).toMatchObject({ before: null, running: true, begun: 1 });
    // days the person named that reach past today
    expect(activityAsk({ mode: 'custom', anchor: '2026-11-12', from: '2026-11-10', to: '2026-11-20' }, '2026-11-12')).toMatchObject({
      before: { since: '2026-10-30', until: '2026-11-01' },
      running: true,
      begun: 3,
    });
  });

  it('cuts a long period of days into weeks', () => {
    const long = activityAsk({ mode: 'custom', anchor: '2026-11-12', from: '2026-01-01', to: '2026-06-30' }, '2026-12-01');
    expect(long.by).toBe('week');
    // exactly DAYS_MAX days are still drawn day by day
    const edge = activityAsk({ mode: 'custom', anchor: '2026-01-01', from: '2026-01-01', to: '2026-03-03' }, '2026-12-01');
    expect(DAYS_MAX).toBe(62);
    expect(edge.by).toBe('day');
    expect(activityAsk({ mode: 'custom', anchor: '2026-01-01', from: '2026-01-01', to: '2026-03-04' }, '2026-12-01').by).toBe('week');
  });
});

describe('the figures', () => {
  it('puts the period beside the one before', () => {
    const now = row(21, 34, { effort_days_done: 9.5, done_without_effort: 3, lead_days: { count: 30, missing: 4, median: 3, p90: 11 } });
    const before = row(15, 29, { effort_days_done: 12, lead_days: { count: 29, missing: 0, median: 5, p90: 20 } });
    const figures = figuresOf(now, before);
    expect(figures.map((f) => f.figure)).toEqual(['created', 'finished', 'balance', 'ratio', 'effort', 'lead']);
    const by = Object.fromEntries(figures.map((f) => [f.figure, f]));
    expect(by['created']).toMatchObject({ value: 21, delta: 6 });
    expect(by['finished']).toMatchObject({ value: 34, delta: 5 });
    // the balance is the engine's (finished minus created), and so is the one it is compared with
    expect(by['balance']).toMatchObject({ value: 13, delta: -1 });
    expect(by['effort']).toMatchObject({ value: 9.5, delta: -2.5, without: 3 });
    expect(by['lead']).toMatchObject({ value: 3, delta: -2, p90: 11 });
  });

  it('says finished per created in the smallest whole numbers, never as a quotient', () => {
    const per = (created: number, finished: number) => figuresOf(row(created, finished), null).find((f) => f.figure === 'ratio')?.per;
    expect(per(6, 14)).toEqual({ finished: 7, created: 3 });
    expect(per(21, 34)).toEqual({ finished: 34, created: 21 });
    // nothing created: no division, the numbers stand as they are
    expect(per(0, 5)).toEqual({ finished: 5, created: 0 });
    expect(per(4, 0)).toEqual({ finished: 0, created: 4 });
    expect(per(0, 0)).toEqual({ finished: 0, created: 0 });
  });

  it('counts the commits by their own day, beside the sessions, and leaves the figure out when there is no history', () => {
    const doc = (commits: number | undefined, more: Partial<Activity> = {}): Activity =>
      bySession([], { total: row(1, 1, commits !== undefined ? { commits } : {}), ...more });
    expect(commitsOf(doc(553), doc(500))).toEqual({ now: 553, before: 500, atLeast: false });
    // nothing committed is a count, no history is none
    expect(commitsOf(doc(0), null)).toEqual({ now: 0, before: null, atLeast: false });
    expect(commitsOf(doc(undefined, { unavailable: 'no_git' }), null)).toBeNull();
    expect(commitsOf(null, doc(5))).toBeNull();
    // a history that was cut, here or there, has no fair difference
    expect(commitsOf(doc(9, { truncated: true }), doc(5))).toEqual({ now: 9, before: null, atLeast: true });
    expect(commitsOf(doc(9), doc(5, { truncated: true }))).toEqual({ now: 9, before: null, atLeast: false });

    expect(figuresOf(row(1, 1), row(1, 1), commitsOf(doc(553), doc(500))).at(-1)).toEqual({ figure: 'commits', value: 553, delta: 53 });
    expect(figuresOf(row(1, 1), null, commitsOf(doc(9, { truncated: true }), null)).at(-1)).toEqual({ figure: 'commits', value: 9, delta: null, atLeast: true });
  });

  it('has no difference where one side is not known', () => {
    const figures = figuresOf(row(2, 1), null);
    for (const f of figures) expect(f.delta).toBeNull();
    const by = Object.fromEntries(figures.map((f) => [f.figure, f]));
    // no finished task with a lead time: no median, and no percentile is made up
    expect(by['lead']?.value).toBeNull();
    expect(by['lead']?.p90).toBeUndefined();
  });
});

describe('the sessions', () => {
  const all = [
    session('2026-11-04T09:00', '2026-11-04T10:30', 12, 1, 2),
    session('2026-11-10T08:12', '2026-11-10T11:40', 41, 4, 9),
    session('2026-11-10T14:05', '2026-11-10T14:05', 1, 1, 0),
    session('2026-11-15T23:10', '2026-11-16T01:25', 7, 0, 3),
  ];
  const week = { since: '2026-11-09', until: '2026-11-15' };

  it('lists those that began in the days, newest first', () => {
    const rows = sessionRows(all, week);
    expect(rows.map((r) => r.key)).toEqual(['2026-11-15T23:10', '2026-11-10T14:05', '2026-11-10T08:12']);
    expect(rows[2]).toEqual({ key: '2026-11-10T08:12', day: '2026-11-10', from: '08:12', to: '11:40', minutes: 208, commits: 41, created: 4, finished: 9, balance: 5 });
  });

  it('names the tasks of a session where the engine does, and none where nothing changed', () => {
    const named = { ...session('2026-11-10T08:12', '2026-11-10T11:40', 41, 1, 2), created_ids: ['lib/a'], finished_ids: ['lib/a', 'pub/b'], ids_truncated: true as const };
    const quiet = { ...session('2026-11-11T08:12', '2026-11-11T11:40', 3), created_ids: [], finished_ids: [] };
    const rows = sessionRows([named, quiet], week);
    expect(rows[1]?.tasks).toEqual({ created: ['lib/a'], finished: ['lib/a', 'pub/b'], cut: true });
    expect(rows[0]?.tasks).toBeUndefined();
  });

  it('knows one commit and a session over midnight', () => {
    const rows = sessionRows(all, week);
    expect(rows[1]).toMatchObject({ minutes: 0, from: '14:05', to: '14:05' });
    expect(rows[1]?.endDay).toBeUndefined();
    // it belongs to the day it began, and names the day it ended
    expect(rows[0]).toMatchObject({ day: '2026-11-15', endDay: '2026-11-16', minutes: 135 });
  });
});

describe('the bars', () => {
  it('scales both directions by the largest count of the period', () => {
    const { bars, top } = barsOf([activityRow('2026-11-09', 2, 8), activityRow('2026-11-10', 4, 0), activityRow('2026-11-11', 0, 0)]);
    expect(top).toBe(8);
    expect(bars.map((b) => [b.start, b.up, b.down])).toEqual([
      ['2026-11-09', 1, 0.25],
      ['2026-11-10', 0, 0.5],
      ['2026-11-11', 0, 0],
    ]);
  });

  it('draws nothing for a period in which nothing happened', () => {
    const { bars, top } = barsOf([activityRow('2026-11-09', 0, 0), activityRow('2026-11-10', 0, 0)]);
    expect(top).toBe(0);
    expect(bars.every((b) => b.up === 0 && b.down === 0)).toBe(true);
    expect(barsOf([])).toEqual({ bars: [], top: 0 });
  });
});
