import { describe, expect, it } from 'vitest';
import type { TimeStats, TimeStatsSum } from './contract';
import { busyQuarters, cutOf, daysIn, lastDay, MAX_DAYS, minutesIn, typesIn, type TimeBar } from './worktimeFigures';

const sum = (type: string, minutes: number, more: Partial<TimeStatsSum> = {}): TimeStatsSum => ({ type, minutes, days: 0, count: 1, ...more });
const bar = (key: string, ...by_type: TimeStatsSum[]): TimeBar => ({ key, name: key, tick: key, by_type });

describe('the window of the statistics', () => {
  it('counts both ends, and no window that is none', () => {
    expect(daysIn('2026-11-20', '2026-11-20')).toBe(1);
    // over the change to winter time: days, not hours
    expect(daysIn('2026-10-24', '2026-10-26')).toBe(3);
    expect([daysIn('2026-11-20', '2026-11-19'), daysIn('', '2026-11-19'), daysIn('2026-11-20', '')]).toEqual([0, 0, 0]);
    expect(daysIn('2026-01-01', lastDay('2026-01-01'))).toBe(MAX_DAYS);
  });

  it('is cut into days up to a month, weeks up to half a year, else months', () => {
    expect(cutOf('2026-10-01', '2026-10-31')).toBe('days');
    expect(cutOf('2026-10-01', '2026-11-01')).toBe('weeks');
    expect(cutOf('2026-07-01', '2026-12-31')).toBe('weeks');
    expect(cutOf('2026-01-01', '2026-12-31')).toBe('months');
  });
});

describe('the bars', () => {
  it('are as high as all their timed minutes', () => {
    expect(minutesIn(bar('a', sum('work', 60), sum('lunch_break', 30), sum('pto', 0, { days: 1 })))).toBe(90);
  });

  it('name each type with something in it once, in the order of the engine, an absence per reason, unknown ones last', () => {
    const bars = [
      bar('a', sum('later', 5), sum('absence', 0, { days: 1, reason: 'vacation' }), sum('work', 60)),
      bar('b', sum('work', 30), sum('absence', 60, { reason: 'sick' }), sum('travel', 0)),
    ];
    expect(typesIn(bars, ['work', 'absence', 'travel'])).toEqual([{ type: 'work' }, { type: 'absence', reason: 'sick' }, { type: 'absence', reason: 'vacation' }, { type: 'later' }]);
  });

  it('of the quarter hours run over whole hours from the first to the last with an entry', () => {
    const quarters = Array.from({ length: 96 }, (_, slot) => ({
      slot,
      start: `${String(Math.floor(slot / 4)).padStart(2, '0')}:${String((slot % 4) * 15).padStart(2, '0')}`,
      first: 0,
      last: 0,
      by_type: slot === 37 || slot === 48 ? [sum('work', 15)] : [],
    })) as TimeStats['quarters'];
    const busy = busyQuarters(quarters);
    expect([busy[0]?.start, busy.at(-1)?.start, busy.length]).toEqual(['09:00', '12:45', 16]);
    expect(busyQuarters(quarters.map((q) => ({ ...q, by_type: [] })))).toEqual([]);
  });
});
