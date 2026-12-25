import { afterEach, describe, expect, it, vi } from 'vitest';
import { make } from './appDouble';
import type { MilestoneEntry } from './contract';
import { lookForReached, newlyReached, parseKnown } from './milestoneReached.svelte';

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

describe('the look', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is taken in a browser without locks too, whether it has no such name or nothing behind it', async () => {
    for (const nav of [{}, { locks: undefined }]) {
      vi.stubGlobal('navigator', nav);
      const { app, hub } = make({ token: 't' });
      hub.milestoneItems = [];
      const asked = vi.spyOn(app, 'milestones');
      await expect(lookForReached(app, new AbortController().signal)).resolves.toEqual([]);
      expect(asked).toHaveBeenCalledTimes(1);
      app.stop();
    }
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
