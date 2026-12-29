import { describe, expect, it } from 'vitest';
import type { LearnHistory, PathEntry, TimeByPath } from './contract';
import { dueOf, forecastWeeks, otherRecorded, rowProjects, span, timeRows } from './learnTime';
import { dayIn, dueNotes, isLearnTimeKey, learnTimeText } from './learnTimeTexts';

const hours = (planned_min: number, planned_max: number, done: number) => ({
  planned_min,
  planned_max,
  done,
  open_min: Math.max(0, planned_min - done),
  open_max: Math.max(0, planned_max - done),
});
const entry = (id: string, p: Partial<PathEntry> = {}) => ({ id, title: id, ...p }) as unknown as PathEntry;

describe('the learning time', () => {
  it('keeps the paths with hours, in the engine order, with the share of the plan and the hours over it', () => {
    const rows = timeRows(
      [entry('a/none'), entry('a/half', { hours: hours(8, 10, 5), project: 'a/p' }), entry('a/over', { hours: hours(4, 5, 8) }), entry('a/zero', { hours: hours(0, 0, 2) })],
      null,
    );
    expect(rows.map((r) => r.id)).toEqual(['a/half', 'a/over', 'a/zero']);
    expect(rows[0]).toMatchObject({ share: 0.5, over: 0, project: 'a/p' });
    expect(rows[1]).toMatchObject({ share: 1, over: 3 });
    // Done without a plan: a full bar, no overrun to name (there is no plan to be over).
    expect(rows[2]).toMatchObject({ share: 1, over: 0 });
    expect(rows[1]!.forecast).toBeUndefined();
  });

  it('puts the recorded time beside the hours done, and lists a path that has only that', () => {
    const sum = (minutes: number) => ({ minutes, days: 0, count: minutes > 0 ? 1 : 0 });
    const time = (id: string, work: number, study: number) => ({ id, state: 'open', title: id, work: sum(work), study: sum(study), total: sum(work + study), overlap: 0, points: [] });
    const recorded = { paths: [time('a/half', 60, 45), time('a/none', 0, 30), time('b/gone', 10, 0)] } as unknown as TimeByPath;
    const paths = [entry('a/none'), entry('a/half', { hours: hours(8, 10, 5) }), entry('a/bare')];
    const rows = timeRows(paths, null, recorded);
    expect(rows.map((r) => r.id)).toEqual(['a/none', 'a/half']);
    expect(rows[0]!.hours).toBeUndefined();
    expect(rows[0]).toMatchObject({ share: 0, over: 0, recorded: { total: { minutes: 30 } } });
    // the share of the plan is of the hours done, never of the recorded time
    expect(rows[1]).toMatchObject({ share: 0.5, hours: { done: 5 }, recorded: { work: { minutes: 60 }, study: { minutes: 45 } } });
    // what the table has no row for, of the areas shown
    expect(otherRecorded(paths, recorded).map((r) => r.id)).toEqual(['b/gone']);
    expect(otherRecorded(paths, recorded, (area) => area === 'a')).toEqual([]);
    expect(otherRecorded(paths, null)).toEqual([]);
  });

  it('takes the forecast of the series by path, and rounds the overrun to two places', () => {
    const history = { paths: [{ id: 'a/half', forecast_weeks: { hours_min: 1.2, hours_max: 2.6 } }] } as unknown as LearnHistory;
    const rows = timeRows([entry('a/half', { hours: hours(8, 10, 10.333) })], history);
    expect(rows[0]!.forecast).toEqual({ hours_min: 1.2, hours_max: 2.6 });
    expect(rows[0]!.over).toBe(0.33);
  });

  it('lists a path for its target day alone, with what the engine says of it', () => {
    const history = { paths: [{ id: 'a/dex', due_outlook: 'late' }] } as unknown as LearnHistory;
    const rows = timeRows([entry('a/dex', { due: '2027-01-05', due_plan: { in_days: 14, weekly_min: 7, weekly_max: 8 } }), entry('a/none')], history);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.due).toEqual({ day: '2027-01-05', plan: { in_days: 14, weekly_min: 7, weekly_max: 8 }, outlook: 'late' });
    expect(dueOf({})).toBeUndefined();
  });

  it('says the days left, the hours a week and the pace, each only when the engine does', () => {
    const say = (in_days: number, weekly?: [number, number], outlook?: 'in_time' | 'tight' | 'late') =>
      dueNotes('en', { day: '2027-01-05', plan: { in_days, ...(weekly ? { weekly_min: weekly[0], weekly_max: weekly[1] } : {}) }, ...(outlook ? { outlook } : {}) });
    expect(say(14, [7, 8])).toEqual({ past: false, slow: false, notes: ['in 14 days', '7–8 h a week needed'] });
    expect(say(14, [7, 7], 'late')).toEqual({ past: false, slow: true, notes: ['in 14 days', '7 h a week needed', 'the pace of the last four weeks is not enough'] });
    expect(say(14, [7, 7], 'in_time').slow).toBe(false);
    // less than a week: the whole rest, not a figure per week
    expect(say(6, [5, 5]).notes).toEqual(['in 6 days', '5 h left until then']);
    expect(say(7, [5, 5]).notes).toEqual(['in 7 days', '5 h a week needed']);
    expect(say(0, [5, 5]).notes[0]).toBe('today');
    expect(say(1, [5, 5]).notes[0]).toBe('in 1 day');
    // no hours planned is said, never 0; nothing left is no question of pace
    expect(say(14).notes).toEqual(['in 14 days', 'no hours planned, so no hours a week']);
    expect(say(14, [0, 0], 'late')).toEqual({ past: false, slow: false, notes: ['in 14 days', 'no planned hours left'] });
    expect(say(-1)).toEqual({ past: true, slow: false, notes: ['passed 1 day ago'] });
    expect(say(-3).notes).toEqual(['passed 3 days ago']);
    // a finished path has its day and nothing else
    expect(dueNotes('en', { day: '2027-01-05' }).notes).toEqual([]);
    expect(dayIn('de', '2027-01-05')).toBe('05.01.2027');
    expect(dayIn('en', 'soon')).toBe('soon');
  });

  it('says the weeks as whole weeks up, the hours first, else the points; none without a forecast', () => {
    expect(forecastWeeks(undefined)).toBeNull();
    expect(forecastWeeks({})).toBeNull();
    expect(forecastWeeks({ hours_min: 1.2, hours_max: 2.6 })).toEqual({ min: 2, max: 3 });
    expect(forecastWeeks({ hours_max: 4, points: 9 })).toEqual({ min: 4, max: 4 });
    expect(forecastWeeks({ points: 0.4 })).toEqual({ min: 1, max: 1 });
  });

  it('writes a span as one number when its ends are the same', () => {
    const f = (n: number) => String(n);
    expect(span(8, 8, f)).toBe('8');
    expect(span(8, 10, f)).toBe('8–10');
  });

  it('lists the projects once, sorted', () => {
    expect(rowProjects([{ project: 'b/p' }, {}, { project: 'a/p' }, { project: 'b/p' }])).toEqual(['a/p', 'b/p']);
  });

  it('leaves {h=N} in a text as written', () => {
    expect(isLearnTimeKey('learntime.title')).toBe(true);
    expect(learnTimeText('de', 'learntime.none_how')).toContain('{h=N}');
    expect(learnTimeText('en', 'learntime.over', { n: 3 })).toBe('+3 h over the plan');
  });
});
