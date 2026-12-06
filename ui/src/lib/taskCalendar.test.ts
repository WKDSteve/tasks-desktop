import { describe, expect, it } from 'vitest';
import type { FinishedItem, TaskEntry } from './contract';
import { task } from './fixtures';
import {
  daysBetween,
  daysIn,
  askKey,
  finishedWindow,
  gridOf,
  heatLevel,
  itemsByDay,
  MAX_RANGE_DAYS,
  monthsOf,
  parseCalendarPrefs,
  periodOf,
  stepPeriod,
} from './taskCalendar';

const done = (id: string, over: Partial<FinishedItem> = {}): FinishedItem => ({
  id,
  area: id.split('/')[0]!,
  slug: id.split('/')[1]!,
  title: id,
  tags: [],
  file: `${id}.md`,
  ...over,
});
const open = (id: string, over: Partial<TaskEntry> = {}): TaskEntry => task(id, { title: id, ...over }) as TaskEntry;

describe('periodOf', () => {
  it('gives the day, the week from Monday, the month and the year', () => {
    expect(periodOf('day', '2026-11-18')).toEqual({ from: '2026-11-18', to: '2026-11-18' });
    expect(periodOf('week', '2026-11-18')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(periodOf('month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodOf('year', '2026-07-04')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });
  it('takes a range of its own, swaps its ends and cuts it', () => {
    expect(periodOf('range', '2026-11-18', { from: '2026-11-20', to: '2026-11-10' })).toEqual({ from: '2026-11-10', to: '2026-11-20' });
    expect(periodOf('range', '2026-11-18', { from: 'nonsense', to: '' })).toEqual({ from: '2026-11-18', to: '2026-11-18' });
    const long = periodOf('range', '2020-01-01', { from: '2020-01-01', to: '2030-01-01' });
    expect(daysBetween(long.from, long.to) + 1).toBe(MAX_RANGE_DAYS);
  });
});

describe('stepPeriod', () => {
  it('moves a period by its own length', () => {
    expect(stepPeriod('day', '2026-11-18', 1).anchor).toBe('2026-11-19');
    expect(stepPeriod('week', '2026-11-18', -1).anchor).toBe('2026-11-11');
    expect(stepPeriod('month', '2026-01-31', 1).anchor).toBe('2026-02-01');
    expect(stepPeriod('year', '2026-11-18', -1).anchor).toBe('2025-01-01');
    expect(stepPeriod('range', '2026-11-01', 1, { from: '2026-11-01', to: '2026-11-10' }).custom).toEqual({ from: '2026-11-11', to: '2026-11-20' });
  });
});

describe('the grids', () => {
  it('has whole weeks, the days outside the period empty', () => {
    const weeks = gridOf({ from: '2026-11-01', to: '2026-11-30' });
    // November 2026 begins on a Sunday and ends on a Monday: six rows.
    expect(weeks).toHaveLength(6);
    expect(weeks[0]!.slice(0, 6).every((d) => d === null)).toBe(true);
    expect(weeks[0]![6]).toBe('2026-11-01');
    expect(weeks[5]![0]).toBe('2026-11-30');
    expect(weeks[5]![1]).toBeNull();
  });
  it('has twelve months and every day of a period', () => {
    expect(monthsOf('2028').map((m) => m.to)).toContain('2028-02-29');
    expect(daysIn({ from: '2026-12-30', to: '2027-01-02' })).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });
});

describe('itemsByDay', () => {
  const period = { from: '2026-11-01', to: '2026-11-30' };
  it('puts open tasks on the day of the field and finished ones on theirs', () => {
    const { days, undated } = itemsByDay(
      [open('a/one', { created: '2026-11-03T08:00:00Z', due: '2026-11-04', prio: 2 }), open('a/two', { created: '2026-11-03', prio: 1 })],
      [done('a/old', { created: '2026-11-03', done: '2026-11-05' })],
      'created',
      period,
    );
    expect(days.get('2026-11-03')!.map((e) => e.id)).toEqual(['a/two', 'a/one', 'a/old']);
    expect(undated).toBe(0);
  });
  it('knows that open tasks are not finished and finished ones carry only made and finished', () => {
    const byDone = itemsByDay([open('a/one', { due: '2026-11-04' })], [done('a/old', { done: '2026-11-05' })], 'done', period);
    expect([...byDone.days.keys()]).toEqual(['2026-11-05']);
    expect(byDone.undated).toBe(0);
    const byDue = itemsByDay([open('a/one', { due: '2026-11-04' }), open('a/none')], [done('a/old', { done: '2026-11-05' })], 'due', period);
    expect([...byDue.days.keys()]).toEqual(['2026-11-04']);
    expect(byDue.undated).toBe(1);
  });
  it('with the dates of the finished tasks (finished_dates) puts them on start, due, changed and reminder too', () => {
    const old = done('a/old', { done: '2026-11-20', start: '2026-11-02', due: '2026-11-06', updated: '2026-11-21T10:00:00Z', remind: '2026-11-25' });
    const bare = done('a/bare', { done: '2026-11-20' });
    for (const [field, day] of [['start', '2026-11-02'], ['due', '2026-11-06'], ['updated', '2026-11-21'], ['remind', '2026-11-25']] as const) {
      const { days, undated } = itemsByDay([], [old, bare], field, period, true);
      expect([...days.keys()], field).toEqual([day]);
      expect(days.get(day)!.map((e) => [e.id, e.done]), field).toEqual([['a/old', true]]);
      // the finished one without the date is counted, as an open one is
      expect(undated, field).toBe(1);
    }
    // without the capability a finished task without the date is not counted as undated
    const without = itemsByDay([], [bare], 'due', period, false);
    expect(without.days.size).toBe(0);
    expect(without.undated).toBe(0);
  });
  it('leaves out what lies outside the period', () => {
    const { days } = itemsByDay([open('a/one', { start: '2026-10-31' }), open('a/two', { start: '2026-12-01' })], [], 'start', period);
    expect(days.size).toBe(0);
  });
});

describe('finishedWindow', () => {
  it('asks for the finished days, or for everything finished since a task could have been made', () => {
    const period = { from: '2026-11-01', to: '2026-11-30' };
    expect(finishedWindow('done', period)).toEqual({ since: '2026-11-01', until: '2026-11-30' });
    expect(finishedWindow('created', period)).toEqual({ since: '2026-11-01' });
    expect(finishedWindow('due', period)).toBeNull();
  });
  it('asks for the tasks made in the period when the engine looks at the day made (finished_window)', () => {
    const period = { from: '2026-11-01', to: '2026-11-30' };
    expect(finishedWindow('created', period, { window: true })).toEqual({ since: '2026-11-01', until: '2026-11-30', window: 'created' });
    expect(finishedWindow('done', period, { window: true, dated: true })).toEqual({ since: '2026-11-01', until: '2026-11-30' });
  });
  it('asks for every finished task (newest first) for a date the engine has no window for (finished_dates)', () => {
    const period = { from: '2026-11-01', to: '2026-11-30' };
    for (const field of ['due', 'start', 'updated', 'remind'] as const) {
      expect(finishedWindow(field, period, { dated: true }), field).toEqual({});
    }
    // the same question for every period: one key, so a step to the next period reads nothing again
    const next = { from: '2026-12-01', to: '2026-12-31' };
    expect(askKey(finishedWindow('due', period, { dated: true }), 'a')).toBe(askKey(finishedWindow('due', next, { dated: true }), 'a'));
    expect(askKey(finishedWindow('done', period), 'a')).not.toBe(askKey(finishedWindow('done', next), 'a'));
    expect(askKey(finishedWindow('due', period, { dated: true }), 'a')).not.toBe(askKey(finishedWindow('due', period, { dated: true }), 'b'));
    expect(askKey(null, 'a')).toBe('');
  });
  it('asks for exactly the period by start, due, changed and reminder when the engine looks at that day (finished_window_dates)', () => {
    const period = { from: '2026-11-01', to: '2026-11-30' };
    for (const field of ['due', 'start', 'updated', 'remind'] as const) {
      expect(finishedWindow(field, period, { dated: true, dates: true }), field).toEqual({ since: '2026-11-01', until: '2026-11-30', window: field });
    }
    // a step to the next period is a new question now
    const next = { from: '2026-12-01', to: '2026-12-31' };
    expect(askKey(finishedWindow('due', period, { dated: true, dates: true }), 'a')).not.toBe(
      askKey(finishedWindow('due', next, { dated: true, dates: true }), 'a'),
    );
    // the window alone, without the dates on the entries, asks nothing: the calendar could not place them
    expect(finishedWindow('due', period, { dates: true })).toBeNull();
    // done and created stay as they were
    expect(finishedWindow('done', period, { dated: true, dates: true })).toEqual({ since: '2026-11-01', until: '2026-11-30' });
  });
});

describe('heatLevel and prefs', () => {
  it('grades a day by the busiest day', () => {
    expect([0, 1, 3, 6, 8].map((n) => heatLevel(n, 8))).toEqual([0, 1, 2, 3, 4]);
    expect(heatLevel(3, 0)).toBe(0);
  });
  it('reads a kept choice and falls back on what it does not know', () => {
    expect(parseCalendarPrefs('{"field":"due","span":"year","finished":false}')).toEqual({ field: 'due', span: 'year', finished: false });
    expect(parseCalendarPrefs('{"field":"x","span":7}')).toEqual({ field: 'done', span: 'month', finished: true });
    expect(parseCalendarPrefs('not json')).toEqual({ field: 'done', span: 'month', finished: true });
    expect(parseCalendarPrefs(null)).toEqual({ field: 'done', span: 'month', finished: true });
  });
});
