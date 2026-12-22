import { describe, expect, it } from 'vitest';
import { DEFAULT_GRID, GRIDS, lineOf, MIN_DRAWN_PX, minDrawnMinutes, openLineMinutes, parseGridMemory, pxPerHour, serializeGridMemory, stepOf } from './gridStep';
import { MIN_DRAWN } from './timeEntries';

describe('the grid of the hour grid', () => {
  it('names the step of each grid, and none for whole days', () => {
    expect(GRIDS.map(stepOf)).toEqual([1, 15, 30, 60, null]);
    expect(DEFAULT_GRID).toBe('quarter');
  });
  it('draws a line at every step, but at least a quarter hour apart, and every hour for whole days', () => {
    expect(GRIDS.map(lineOf)).toEqual([15, 15, 30, 60, 60]);
  });
  it('zooms with the step: the height of an hour, and the minutes one line of text stands for', () => {
    expect(GRIDS.map(pxPerHour)).toEqual([192, 48, 40, 32, 24]);
    expect(MIN_DRAWN_PX).toBe(20);
    expect(GRIDS.map(minDrawnMinutes)).toEqual([6.25, 25, 30, 37.5, 50]);
    // the quarter hour keeps the span of before
    expect(minDrawnMinutes('quarter')).toBe(MIN_DRAWN);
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

describe('the line of an open entry', () => {
  it('is a step of the grid, but at least as high as a button', () => {
    expect(GRIDS.map((g) => [g, openLineMinutes(g)])).toEqual([
      ['minute', 7.5],
      ['quarter', 30],
      ['half', 36],
      ['hour', 60],
      ['day', 60],
    ]);
  });
});
