import { describe, expect, it } from 'vitest';
import type { MilestoneEntry } from './contract';
import { newlyReached, parseKnown } from './milestoneReached.svelte';

const m = (id: string, status: MilestoneEntry['status'], reached?: string) => ({ id, status, ...(reached ? { reached } : {}) }) as MilestoneEntry;
const ids = (list: MilestoneEntry[]) => list.map((x) => x.id);

describe('what is newly reached', () => {
  it('is nothing at the first look, else what was not reached at the last one', () => {
    const items = [m('a/x', 'done', '2026-04-01'), m('a/y', 'doing'), m('a/z', 'done')];
    expect(ids(newlyReached(undefined, items))).toEqual([]);
    expect(ids(newlyReached(new Map(), items))).toEqual(['a/x', 'a/z']);
    expect(ids(newlyReached(new Map([['a/x', '2026-04-01'], ['a/z', '']]), items))).toEqual([]);
    // reached on another day than the one known: another reaching
    expect(ids(newlyReached(new Map([['a/x', '2026-03-01'], ['a/z', '']]), items))).toEqual(['a/x']);
  });
});

describe('what was kept', () => {
  it('is read back, and what is damaged goes', () => {
    expect([...parseKnown('[["v",[["a/x","2026-04-01"],["a/y"],3]],["w"],7,["__proto__",[]]]')].map(([v, k]) => [v, [...k]])).toEqual([
      ['v', [['a/x', '2026-04-01']]],
      ['__proto__', []],
    ]);
    for (const text of [null, '', '{', '{}', '3']) expect(parseKnown(text).size, String(text)).toBe(0);
  });
});
