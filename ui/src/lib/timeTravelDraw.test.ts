import { describe, expect, it } from 'vitest';
import type { ActualBar } from './timelineActual';
import { emptySeries, type Series } from './timeTravelData';
import { APPEAR_DAYS, MIN_DAYS, areaPaths, laneAt, lanesOf, monthsIn, mostOpen, openAt } from './timeTravelDraw';

const bar = (id: string, from: string, to: string, done: boolean): ActualBar => ({
  key: `${done ? 'done' : 'open'}:${id}`,
  id,
  title: id,
  done,
  from,
  to,
  days: 0,
  area: 'a',
  late: false,
});

const series = (open: (number | null)[]): Series => {
  const s = emptySeries('2026-01-01', `2026-01-${String(open.length).padStart(2, '0')}`);
  return { ...s, days: s.days.map((d, i) => ({ ...d, open: open[i] ?? null })) };
};

describe('lanesOf', () => {
  it('keeps the bars that touch the series, the earlier first, in days since its first day', () => {
    const lanes = lanesOf(
      [
        bar('a/late', '2026-01-05', '2026-01-08', true),
        bar('a/before', '2025-12-01', '2025-12-20', true),
        bar('a/early', '2025-12-28', '2026-01-10', false),
        bar('a/after', '2026-02-01', '2026-02-02', true),
        bar('a/mid', '2026-01-05', '2026-01-10', false),
      ],
      '2026-01-01',
      '2026-01-10',
    );
    expect(lanes).toEqual([
      { id: 'a/early', from: -4, done: null },
      { id: 'a/late', from: 4, done: 7 },
      { id: 'a/mid', from: 4, done: null },
    ]);
  });
});

describe('laneAt', () => {
  it('is not there before it was made, fades in, grows to the head and stops when finished', () => {
    const lane = { id: 'x', from: 4, done: 7 };
    expect(laneAt(lane, 3.9, 7)).toBeNull();
    const fresh = laneAt(lane, 4 + APPEAR_DAYS / 2, 7)!;
    expect(fresh.alpha).toBeCloseTo(0.5);
    expect(fresh.kind).toBe('fresh');
    expect(fresh.x1 - fresh.x0).toBeCloseTo(MIN_DAYS);
    const growing = laneAt(lane, 6.5, 7)!;
    expect([growing.x0, growing.x1, growing.alpha]).toEqual([4, 6.5, 1]);
    const finished = laneAt(lane, 20, 7)!;
    expect([finished.x0, finished.x1, finished.kind]).toEqual([4, 7, 'done']);
  });

  it('is new only while it was made inside the window behind the head', () => {
    const lane = { id: 'x', from: 4, done: null };
    expect(laneAt(lane, 10, 7)!.kind).toBe('fresh');
    expect(laneAt(lane, 11, 7)!.kind).toBe('open');
    expect(laneAt(lane, 4.5, 1)!.kind).toBe('fresh');
    expect(laneAt(lane, 5, 1)!.kind).toBe('open');
  });

  it('draws a lane made before the series from its first day, there at once', () => {
    const look = laneAt({ id: 'x', from: -4, done: null }, 0, 7)!;
    expect([look.x0, look.alpha]).toEqual([0, 1]);
  });
});

describe('the area of the open tasks', () => {
  it('follows the head between two days without a jump', () => {
    const s = series([10, 20, 30]);
    expect(openAt(s, 0)).toBe(10);
    expect(openAt(s, 0.5)).toBe(15);
    expect(openAt(s, 1.25)).toBe(22.5);
    expect(openAt(s, 9)).toBe(30);
    expect(openAt(series([null, 1]), 0.5)).toBeNull();
    expect(mostOpen(s)).toBe(30);
  });

  it('is a line and an area in a box of 1000 by 100, none without the open numbers', () => {
    const { line, area } = areaPaths(series([0, 50, 100]));
    expect(line).toBe('M0.0,100.0 L500.0,54.0 L1000.0,8.0');
    expect(area).toBe('M0,100 L0.0,100.0 L500.0,54.0 L1000.0,8.0 L1000,100 Z');
    expect(areaPaths(series([1, null]))).toEqual({ line: '', area: '' });
  });
});

describe('monthsIn', () => {
  it('names the first day of each month of the series', () => {
    expect(monthsIn('2026-01-30', 35)).toEqual([
      { pos: 2, day: '2026-02-01' },
      { pos: 30, day: '2026-03-01' },
    ]);
  });
});
