// What Worktime shows at once, read back from what was stored.
import { describe, expect, it } from 'vitest';
import { worktimeSpan } from './worktime';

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
