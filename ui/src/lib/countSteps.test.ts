import { describe, expect, it } from 'vitest';
import { countSteps } from './countSteps';

describe('countSteps', () => {
  it('counts what a loop visits: a loop in a loop grows with the square', () => {
    const work = (n: number) => {
      const xs = Array.from({ length: n }, (_, i) => i);
      return countSteps(() => xs.map((x) => xs.filter((y) => y < x).length)).steps;
    };
    expect(work(20) / work(10)).toBeGreaterThan(3.5);
    const lookups = countSteps(() => {
      const m = new Map([[1, 'a']]);
      for (const [k] of m) m.get(k);
      return [3, 1, 2].toSorted((a, b) => a - b);
    });
    expect(lookups.value).toEqual([1, 2, 3]);
    expect(lookups.steps).toBeGreaterThan(3);
  });

  it('gives the built-ins back, also when the function throws', () => {
    const before = [Array.prototype.map, Array.prototype[Symbol.iterator], Map.prototype.get, Set.prototype.has, Array.prototype.sort];
    expect(() =>
      countSteps(() => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect([Array.prototype.map, Array.prototype[Symbol.iterator], Map.prototype.get, Set.prototype.has, Array.prototype.sort]).toEqual(before);
    expect(countSteps(() => [1, 2].map((x) => x)).steps).toBe(2);
  });
});
