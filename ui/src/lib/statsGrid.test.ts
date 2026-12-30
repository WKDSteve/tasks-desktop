import { describe, expect, it } from 'vitest';
import { freshFilter, matches } from './filter';
import { task } from './fixtures';
import { DAYS } from './stats';
import { ageFilter, ageSpans, agesOf, countAt, stepOf, worthFilter, worthOf } from './statsGrid';

const RANGES = { efforts: ['XS', 'S', 'M', 'L', 'XL'], values: [1, 2, 3, 4, 5] };

describe('effort by value', () => {
  const tasks = [
    task('pub/a', { effort: 'S', value: 4 }),
    task('pub/b', { effort: 'S', value: 4 }),
    task('pub/c', { effort: 'L', value: 1 }),
    task('pub/d', { effort: '3d', value: 4 }),
    task('pub/e', { effort: '2d', value: 1 }),
    task('pub/f', { effort: 'S' }),
    task('pub/g', { value: 5 }),
  ];

  it('counts each task in one cell, the highest value first, and says how many are in none', () => {
    const grid = worthOf(tasks, RANGES);
    expect(grid.efforts).toEqual(['XS', 'S', 'M', 'L', 'XL', DAYS]);
    expect(grid.values).toEqual([5, 4, 3, 2, 1]);
    expect([countAt(grid, 'S', 4), countAt(grid, 'L', 1), countAt(grid, DAYS, 4), countAt(grid, 'XS', 5)]).toEqual([2, 1, 1, 0]);
    expect(grid.most).toBe(2);
    expect(grid.without).toBe(2);
  });

  it('takes the sizes and values of the vault, and has no column for days nobody wrote', () => {
    const grid = worthOf([task('pub/a', { effort: 'huge', value: 8 })], { efforts: ['tiny', 'huge'], values: [1, 2] });
    expect(grid.efforts).toEqual(['tiny', 'huge']);
    expect(grid.values).toEqual([8, 2, 1]);
    expect(countAt(grid, 'huge', 8)).toBe(1);
  });

  it('opens exactly the tasks of a cell, with the filter that is on', () => {
    const grid = worthOf(tasks, RANGES);
    for (const effort of grid.efforts) {
      for (const value of grid.values) {
        const filter = worthFilter(freshFilter(), tasks, RANGES.efforts, effort, value);
        if (countAt(grid, effort, value) > 0) expect(tasks.filter((t) => matches(t, filter))).toHaveLength(countAt(grid, effort, value));
      }
    }
    expect(worthFilter({ ...freshFilter(), areas: ['pub'] }, tasks, RANGES.efforts, DAYS, 4)).toMatchObject({
      areas: ['pub'],
      fields: { effort: ['3d'], value: ['4'] },
    });
  });

  it('tints in four steps, the largest number the last', () => {
    expect([0, 1, 25, 26, 100].map((n) => stepOf(n, 100))).toEqual([0, 1, 1, 2, 4]);
  });
});

describe('the age of the open tasks', () => {
  const today = '2026-12-30';
  const made = (days: number) => new Date(Date.UTC(2026, 11, 30 - days)).toISOString().slice(0, 10);
  const tasks = [-2, 0, 7, 8, 14, 15, 30, 31, 60, 61, 90, 91, 400].map((days) => task(`pub/d${days}`, { created: made(days) }));

  it('puts a task into one class by the days since it was made, one dated ahead into the youngest', () => {
    const { rows, without } = agesOf([...tasks, task('pub/none')], today);
    expect(rows.map((r) => [r.id, r.count])).toEqual([
      ['week', 3],
      ['weeks', 2],
      ['month', 2],
      ['months2', 2],
      ['months3', 2],
      ['older', 2],
    ]);
    expect(without).toBe(1);
  });

  it('opens exactly the tasks of a class', () => {
    for (const row of agesOf(tasks, today).rows) {
      const filter = ageFilter(freshFilter(), row.span);
      expect(tasks.filter((t) => matches(t, filter, today))).toHaveLength(row.count);
    }
  });

  it('keeps the days of the filter that is on: a class only narrows them', () => {
    const base = { ...freshFilter(), dates: { created: { from: '2026-12-01', to: '2026-12-20' }, updated: { from: '2026-01-01' } } };
    const spans = ageSpans(today);
    expect(ageFilter(base, spans[0]!.span).dates).toEqual({ created: { from: '2026-12-23', to: '2026-12-20' }, updated: { from: '2026-01-01' } });
    expect(ageFilter(base, spans[2]!.span).dates.created).toEqual({ from: '2026-12-01', to: '2026-12-15' });
    expect(ageFilter(base, spans[5]!.span).dates.created).toEqual({ from: '2026-12-01', to: '2026-09-30' });
  });
});
