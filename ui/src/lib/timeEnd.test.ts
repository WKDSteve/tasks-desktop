import { describe, expect, it } from 'vitest';
import { endNow, openEnd, runningAt } from './timeEnd';

describe('end open, end now and a running entry (way A)', () => {
  it('end open: the beginning and a step, a quarter hour without one, at most midnight', () => {
    expect(openEnd('09:10', 15)).toBe('09:25');
    expect(openEnd('09:10', 1)).toBe('09:11');
    expect(openEnd('09:10', null)).toBe('09:25');
    expect(openEnd('23:30', 60)).toBe('00:00');
    expect(openEnd('', 15)).toBeNull();
  });

  it('end now: the minute of now, on the day and after the beginning only', () => {
    expect(endNow('2026-11-24', '09:10', '2026-11-24T10:37')).toBe('10:37');
    expect(endNow('2026-11-23', '09:10', '2026-11-24T10:37')).toBeNull();
    expect(endNow('2026-11-24', '10:37', '2026-11-24T10:37')).toBeNull();
    expect(endNow('2026-11-24', 'x', '2026-11-24T10:37')).toBeNull();
  });

  it('a running entry: today, begun and not ended; midnight is the end of the day', () => {
    const e = { date: '2026-11-24', all_day: false, start: '09:00', end: '09:15' };
    expect(runningAt(e, '2026-11-24T09:00')).toBe(true);
    expect(runningAt(e, '2026-11-24T09:14')).toBe(true);
    expect(runningAt(e, '2026-11-24T09:15')).toBe(false);
    expect(runningAt(e, '2026-11-25T09:05')).toBe(false);
    expect(runningAt({ ...e, end: '00:00' }, '2026-11-24T23:59')).toBe(true);
    expect(runningAt({ ...e, all_day: true }, '2026-11-24T09:05')).toBe(false);
  });
});
