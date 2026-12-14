import { describe, expect, it } from 'vitest';
import { DEFAULT_GRID, GRIDS, lineOf, parseGridMemory, serializeGridMemory, stepOf } from './gridStep';

describe('the grid of the hour grid', () => {
  it('names the step of each grid, and none for whole days', () => {
    expect(GRIDS.map(stepOf)).toEqual([1, 15, 30, 60, null]);
    expect(DEFAULT_GRID).toBe('quarter');
  });
  it('draws a line at every step, but at least a quarter hour apart, and every hour for whole days', () => {
    expect(GRIDS.map(lineOf)).toEqual([15, 15, 30, 60, 60]);
  });
  it('reads the choice of each vault back, and leaves damaged pairs out', () => {
    const memory = new Map([
      ['main', 'hour' as const],
      ['', 'minute' as const],
    ]);
    expect(parseGridMemory(serializeGridMemory(memory))).toEqual(memory);
    expect(parseGridMemory('[["a","hour"],["b","week"],["c"],[1,"day"],"x"]')).toEqual(new Map([['a', 'hour']]));
    expect(parseGridMemory('{"__proto__":"hour"}')).toEqual(new Map());
    expect(parseGridMemory('not json')).toEqual(new Map());
    expect(parseGridMemory(null)).toEqual(new Map());
  });
});
