// What Worktime shows at once, read back from what was stored.
import { describe, expect, it } from 'vitest';
import { planStep, worktimeSpan } from './worktime';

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
