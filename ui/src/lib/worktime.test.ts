// What Worktime shows at once, read back from what was stored.
import { describe, expect, it } from 'vitest';
import type { TimeEntryItem } from './contract';
import { entriesByDay, planDaysOf, planStep, worktimeSpan } from './worktime';

describe('worktimeSpan', () => {
  it('reads a stored span and falls back to the month', () => {
    expect(worktimeSpan('week')).toBe('week');
    expect(worktimeSpan('year')).toBe('year');
    expect(worktimeSpan('month')).toBe('month');
    expect(worktimeSpan(null)).toBe('month');
    expect(worktimeSpan('day')).toBe('month');
    expect(worktimeSpan('__proto__')).toBe('month');
  });
});

describe('planStep', () => {
  it('steps a day, over the end of a month and of a year', () => {
    expect(planStep('2026-12-16', 'day', 1)).toBe('2026-12-17');
    expect(planStep('2026-12-31', 'day', 1)).toBe('2027-01-01');
    expect(planStep('2026-03-01', 'day', -1)).toBe('2026-02-28');
  });
  it('jumps a week to the same weekday', () => {
    expect(planStep('2026-12-16', 'week', 1)).toBe('2026-12-23');
    expect(planStep('2026-12-02', 'week', -1)).toBe('2026-11-25');
  });
  it('jumps a month or a year to the same day, else to the last day of the month', () => {
    expect(planStep('2026-12-16', 'month', 1)).toBe('2027-01-16');
    expect(planStep('2026-01-31', 'month', 1)).toBe('2026-02-28');
    expect(planStep('2028-03-31', 'month', -1)).toBe('2028-02-29');
    expect(planStep('2026-05-31', 'month', -1)).toBe('2026-04-30');
    expect(planStep('2026-12-16', 'year', -1)).toBe('2025-12-16');
    expect(planStep('2028-02-29', 'year', 1)).toBe('2029-02-28');
  });
});

describe('planDaysOf', () => {
  it('is the day, its week from Monday, or its whole month', () => {
    expect(planDaysOf('day', '2026-11-20')).toEqual(['2026-11-20']);
    expect(planDaysOf('week', '2026-11-20')).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22']);
    expect(planDaysOf('week', '2026-12-31')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    const feb = planDaysOf('month', '2028-02-17');
    expect(feb).toHaveLength(29);
    expect([feb[0], feb.at(-1)]).toEqual(['2028-02-01', '2028-02-29']);
    expect(planDaysOf('month', '2026-12-31')).toHaveLength(31);
  });
});

describe('entriesByDay', () => {
  const entry = (id: string, date: string, start?: string, allDay = false): TimeEntryItem => ({ id, date, all_day: allDay, ...(start ? { start } : {}) }) as TimeEntryItem;
  it('groups by day, the whole days first, then by the beginning', () => {
    const got = entriesByDay([entry('a', '2026-11-20', '14:00'), entry('b', '2026-11-20', '09:00'), entry('c', '2026-11-21', '08:00'), entry('d', '2026-11-20', undefined, true), entry('e', '2026-11-20')]);
    expect(got.get('2026-11-20')?.map((e) => e.id)).toEqual(['d', 'b', 'a', 'e']);
    expect(got.get('2026-11-21')?.map((e) => e.id)).toEqual(['c']);
    expect(got.has('2026-11-22')).toBe(false);
  });
});
