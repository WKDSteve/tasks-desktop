import { describe, expect, it } from 'vitest';
import { inReadingOrder, openCount, percentOf, STATE_MARK, stateOf } from './milestones';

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
