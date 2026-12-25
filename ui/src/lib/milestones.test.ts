import { describe, expect, it } from 'vitest';
import type { MilestoneEntry } from './contract';
import { clusterMarks, clusterSign, inReadingOrder, marksByDay, marksOf, openCount, percentOf, signOf, STATE_MARK, stateOf } from './milestones';

const m = (id: string, rest: Partial<{ status: 'planning' | 'doing' | 'parked' | 'done'; overdue: boolean; due: string; reached: string; title: string }> = {}) => ({
  id,
  title: rest.title ?? id,
  overdue: false,
  ...rest,
});

describe('the state of a milestone', () => {
  it('is the one the engine says: reached, parked, overdue, planned, else open', () => {
    expect(stateOf({ status: 'done', overdue: false })).toBe('reached');
    expect(stateOf({ status: 'parked', overdue: false })).toBe('parked');
    expect(stateOf({ status: 'doing', overdue: true })).toBe('overdue');
    expect(stateOf({ status: 'planning', overdue: false })).toBe('planning');
    expect(stateOf({ status: 'planning', overdue: true })).toBe('overdue');
    expect(stateOf({ status: 'doing', overdue: false })).toBe('open');
    expect(stateOf({ overdue: false })).toBe('open');
  });

  it('is never overdue once it is reached, whatever the day says', () => {
    expect(stateOf({ status: 'done', overdue: true })).toBe('reached');
  });

  it('has a mark of its own for every state, so the states differ without colour', () => {
    const marks = Object.values(STATE_MARK);
    expect(new Set(marks).size).toBe(marks.length);
    expect(marks.every((mark) => mark.length > 0)).toBe(true);
  });
});

describe('the share that is done', () => {
  it('is rounded down, so it says 100 only when everything is done', () => {
    expect(percentOf({ done: 0, total: 3 })).toBe(0);
    expect(percentOf({ done: 2, total: 3 })).toBe(66);
    expect(percentOf({ done: 199, total: 200 })).toBe(99);
    expect(percentOf({ done: 3, total: 3 })).toBe(100);
  });

  it('is 0 for a milestone without members and stays within 0 and 100', () => {
    expect(percentOf({ done: 0, total: 0 })).toBe(0);
    expect(percentOf({ done: 5, total: 3 })).toBe(100);
    expect(percentOf({ done: -1, total: 3 })).toBe(0);
  });
});

describe('the order the milestones are read in', () => {
  it('is overdue, open by day, planned, parked, and the reached ones last with the newest first', () => {
    const items = [
      m('reached-old', { status: 'done', reached: '2026-01-10' }),
      m('parked', { status: 'parked', due: '2026-01-01' }),
      m('open-late', { status: 'doing', due: '2026-12-01' }),
      m('open-none', { status: 'doing' }),
      m('planned', { status: 'planning', due: '2026-02-01' }),
      m('reached-new', { status: 'done', reached: '2026-03-10' }),
      m('overdue', { status: 'doing', overdue: true, due: '2026-06-01' }),
      m('open-soon', { status: 'doing', due: '2026-11-01' }),
    ];
    expect(inReadingOrder(items).map((x) => x.id)).toEqual(['overdue', 'open-soon', 'open-late', 'open-none', 'planned', 'parked', 'reached-new', 'reached-old']);
  });

  it('does not depend on the order of the engine among equals, and leaves the list it was given alone', () => {
    const a = m('x/b', { status: 'doing', due: '2026-05-05', title: 'Beta' });
    const b = m('x/a', { status: 'doing', due: '2026-05-05', title: 'Alpha' });
    const given = [a, b];
    expect(inReadingOrder(given).map((x) => x.title)).toEqual(['Alpha', 'Beta']);
    expect(inReadingOrder([b, a]).map((x) => x.title)).toEqual(['Alpha', 'Beta']);
    expect(given).toEqual([a, b]);
  });

  it('counts what is not reached', () => {
    expect(openCount([{ status: 'done', overdue: false }, { status: 'doing', overdue: true }, { status: 'parked', overdue: false }])).toBe(2);
  });
});

/** A whole entry, as the engine sends it: the marks carry it on to the dialog. */
const whole = (id: string, rest: Parameters<typeof m>[1] = {}): MilestoneEntry => ({
  area: 'x',
  slug: id,
  close: 'auto',
  includes: [],
  progress: { members: 0, members_done: 0, done: 0, total: 0 },
  complete: false,
  summary: '',
  file: `${id}.md`,
  valid: true,
  problems: [],
  status: 'doing',
  ...m(id, rest),
});

describe('the days a milestone stands on', () => {
  it('are its target day and the day it was reached, once when both are one day, nowhere without a day', () => {
    const items = [
      whole('x/late', { status: 'done', due: '2026-05-01', reached: '2026-05-09' }),
      whole('x/onday', { status: 'done', due: '2026-04-02', reached: '2026-04-02' }),
      whole('x/open', { status: 'doing', due: '2026-04-20' }),
      whole('x/none', { status: 'doing' }),
      whole('x/noday', { status: 'done' }),
    ];
    expect(marksOf(items).map((x) => `${x.day} ${x.milestone.id} ${x.kind}`)).toEqual(['2026-04-02 x/onday reached', '2026-04-20 x/open due', '2026-05-01 x/late due', '2026-05-09 x/late reached']);
  });

  it('are grouped by day, in the order of the titles', () => {
    const by = marksByDay(marksOf([whole('x/b', { title: 'Beta', due: '2026-04-20' }), whole('x/a', { title: 'Alpha', due: '2026-04-20' })]));
    expect([...by.keys()]).toEqual(['2026-04-20']);
    expect(by.get('2026-04-20')!.map((x) => x.milestone.title)).toEqual(['Alpha', 'Beta']);
  });

  it('have a shape of their own per state, and the full diamond only on the day it was reached', () => {
    const sign = (rest: Record<string, unknown>) => marksOf([whole('x/m', rest)]).map((x) => `${x.kind} ${signOf(x)}`);
    expect(sign({ status: 'doing', due: '2026-04-20' })).toEqual(['due ◇']);
    expect(sign({ status: 'doing', overdue: true, due: '2026-04-20' })).toEqual(['due ◇!']);
    expect(sign({ status: 'planning', due: '2026-04-20' })).toEqual(['due ◌']);
    expect(sign({ status: 'parked', due: '2026-04-20' })).toEqual(['due ▫']);
    expect(sign({ status: 'done', due: '2026-04-20', reached: '2026-04-25' })).toEqual(['due ◇', 'reached ◆']);
  });
});

describe('the sign of several marks', () => {
  const sign = (...of: Record<string, unknown>[]) => clusterSign(marksOf(of.map((rest, i) => whole(`x/m${i}`, { due: '2026-04-20', ...rest }))));
  it('is the one they share, else the diamond, and that of an overdue one whenever there is one', () => {
    expect(sign({ status: 'planning' }, { status: 'planning' })).toBe('◌');
    expect(sign({ status: 'planning' }, { status: 'doing' })).toBe('◇');
    expect(sign({ status: 'planning' }, { status: 'doing', overdue: true })).toBe('◇!');
    expect(sign({ status: 'doing', overdue: true }, { status: 'doing', overdue: true })).toBe('◇!');
  });
});

describe('marks that stand close', () => {
  const places = (days: string[], width: number) => {
    const marks = marksOf(days.map((day, i) => whole(`x/m${i}`, { due: day })));
    return clusterMarks(marks, (day) => (Date.parse(day) - Date.parse('2026-04-01')) / 86_400_000 * width).map((c) => `${c.x}:${c.marks.length}`);
  };
  it('are one with their number on the same day, whatever the width', () => {
    expect(places(['2026-04-03', '2026-04-03', '2026-04-05'], 30)).toEqual(['60:2', '120:1']);
  });
  it('are one on neighbouring days only where a day is narrower than a mark', () => {
    expect(places(['2026-04-03', '2026-04-04'], 30)).toEqual(['60:1', '90:1']);
    expect(places(['2026-04-03', '2026-04-04', '2026-04-08'], 14)).toEqual(['28:2', '98:1']);
  });
  it('leave no two places closer than what stands there needs', () => {
    const marks = marksOf(Array.from({ length: 28 }, (_, i) => whole(`x/m${i}`, { due: `2026-04-${String(i + 1).padStart(2, '0')}` })));
    const places = clusterMarks(marks, (day) => Number(day.slice(8)) * 14);
    expect(places.reduce((n, c) => n + c.marks.length, 0)).toBe(28);
    for (const [i, c] of places.entries()) if (i > 0) expect(c.x - places[i - 1]!.x).toBeGreaterThanOrEqual(places[i - 1]!.marks.length > 1 ? 52 : 26);
  });
});
