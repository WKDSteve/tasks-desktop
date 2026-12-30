import { describe, expect, it } from 'vitest';
import { daysOf, gridStep, historyKey, linesOf, MAX_DAYS, spread } from './planHistory';

const points = [
  { day: '2026-02-27', total: 2, done: 0 },
  { day: '2026-03-01', total: 4, done: 1 },
  { day: '2026-03-03', total: 4, done: 1 },
];

describe('the days of a plan', () => {
  it('are all of them, each with the figures of the last change', () => {
    expect(daysOf(points).map((d) => [d.day, d.total, d.done, d.at])).toEqual([
      ['2026-02-27', 2, 0, 0],
      ['2026-02-28', 2, 0, 0.25],
      ['2026-03-01', 4, 1, 0.5],
      ['2026-03-02', 4, 1, 0.75],
      ['2026-03-03', 4, 1, 1],
    ]);
  });

  it('of a plan made today are the one day, at the end', () => {
    expect(daysOf([{ day: '2026-03-01', total: 1, done: 0 }])).toEqual([{ day: '2026-03-01', total: 1, done: 0, at: 1 }]);
  });

  it('of a file with a day far away are only those with a change', () => {
    const far = [{ day: '1970-01-01', total: 1, done: 0 }, ...points];
    expect(daysOf(far)).toHaveLength(4);
    expect(daysOf([{ day: '2016-03-01', total: 1, done: 0 }, ...points.slice(1, 2)]).length).toBeLessThanOrEqual(MAX_DAYS + 1);
  });
});

describe('the lines of a plan', () => {
  it('are steps: level up to the day of the change, never a slope', () => {
    const { total, done, max } = linesOf(points, 100, 80);
    expect(max).toBe(4);
    expect(total).toBe('M0 40H50V0H100');
    expect(done).toBe('M0 80H50V60H100');
    expect(total).not.toMatch(/L/);
  });

  it('of one day go over the whole width', () => {
    expect(linesOf([{ day: '2026-03-01', total: 1, done: 0 }], 100, 80).total).toBe('M0 0H100');
  });

  it('stand on a grid of whole numbers from zero', () => {
    expect([1, 3, 4, 7, 23, 325].map(gridStep)).toEqual([1, 1, 1, 2, 10, 100]);
    for (const n of [1, 5, 23, 99, 325]) {
      const { ticks, max } = linesOf([{ day: '2026-03-01', total: n, done: 0 }], 100, 80);
      expect(ticks[0]).toEqual({ value: 0, y: 80 });
      expect(ticks.at(-1)).toEqual({ value: max, y: 0 });
      expect(ticks.every((t) => Number.isInteger(t.value))).toBe(true);
      expect(ticks.length).toBeLessThanOrEqual(6);
    }
  });
});

describe('the names at the ends', () => {
  it('keep their distance and stay inside', () => {
    expect(spread([10, 50, 90], 16, 100)).toEqual([10, 50, 90]);
    expect(spread([50, 50, 50], 16, 100)).toEqual([50, 66, 82]);
    expect(spread([98, 99, 100], 16, 100)).toEqual([68, 84, 100]);
  });
});

it('a change of another task is no reason to read the history again, one of the plan and a new day are', () => {
  const tasks = [{ id: 'a/2', plan: 'a/p' }, { id: 'a/1', plan: 'a/p' }, { id: 'a/x' }];
  const key = historyKey('a/p', tasks, '2026-03-01');
  expect(historyKey('a/p', [...tasks.toReversed(), { id: 'b/y', plan: 'a/q' }], '2026-03-01')).toBe(key);
  expect(historyKey('a/p', tasks.slice(1), '2026-03-01')).not.toBe(key);
  expect(historyKey('a/p', tasks, '2026-03-02')).not.toBe(key);
});
