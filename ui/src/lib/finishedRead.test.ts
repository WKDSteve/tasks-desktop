import { describe, expect, it } from 'vitest';
import type { Finished, FinishedItem } from './contract';
import { readFinished, uniqueFinished } from './finishedRead';

const item = (id: string, done = '2026-12-01'): FinishedItem => ({ id, area: 'a', slug: id.split('/')[1]!, title: id, tags: [], file: `${id}.md`, done });

describe('the pages of the finished tasks', () => {
  it('takes a task that two pages both carry once, and keeps the count of the engine', async () => {
    // a task finished between the two reads moved the list on: the entry at the edge of the first page comes again
    const read = async (q: { offset?: number }): Promise<Finished> => {
      const offset = q.offset ?? 0;
      const items = offset === 0 ? [item('a/x'), item('a/y')] : [item('a/y'), item('a/z')];
      return { kind: 'tasks.finished', items, total: 3, ...(offset === 0 ? { next_offset: 2 } : {}) } as unknown as Finished;
    };
    const got = await readFinished(read, {}, new AbortController().signal);
    expect(got?.items.map((i) => i.id)).toEqual(['a/x', 'a/y', 'a/z']);
    expect(got?.total).toBe(3);
  });

  it('keeps a task finished twice on one day, which are two files', () => {
    const other = { ...item('a/x'), file: 'other/2026-12-01_x.md' };
    expect(uniqueFinished([item('a/x'), other, item('a/x')]).map((i) => i.file)).toEqual(['a/x.md', 'other/2026-12-01_x.md']);
  });

  it('keeps the same task finished on two days (it was opened again), as the views key by id and day', () => {
    expect(uniqueFinished([item('a/x', '2026-11-01'), item('a/x', '2026-12-01'), item('a/x', '2026-12-01')]).map((i) => i.done)).toEqual(['2026-11-01', '2026-12-01']);
  });

  /** `total` finished tasks, 100 a page, newest first; `fails` is the offset of a page that cannot be read. */
  const pages = (total: number, fails = -1) => async (q: { offset?: number }): Promise<Finished> => {
    const offset = q.offset ?? 0;
    if (offset === fails) throw new Error('gone');
    const n = Math.min(100, total - offset);
    const items = Array.from({ length: n }, (_, i) => item(`a/t${offset + i}`));
    return { kind: 'tasks.finished', items, total, ...(offset + n < total ? { next_offset: offset + n } : {}) } as unknown as Finished;
  };

  it('reads every page of a long list, past 3000 entries', async () => {
    const got = await readFinished(pages(3055), {}, new AbortController().signal);
    expect([got?.items.length, got?.total, got?.complete]).toEqual([3055, 3055, true]);
  });

  it('hands out the first page at once and then a few growing parts, not one per page', async () => {
    const parts: [number, boolean][] = [];
    const got = await readFinished(pages(2500), {}, new AbortController().signal, undefined, (p) => parts.push([p.items.length, p.complete]));
    expect(parts).toEqual([
      [100, false],
      [400, false],
      [1600, false],
    ]);
    expect(got?.complete).toBe(true);
  });

  it('says that a list is not whole when a later page fails or the pages run out', async () => {
    const failed = await readFinished(pages(500, 200), {}, new AbortController().signal);
    expect([failed?.items.length, failed?.total, failed?.complete]).toEqual([200, 500, false]);
    const stopped = await readFinished(pages(500), {}, new AbortController().signal, 1);
    expect([stopped?.items.length, stopped?.complete]).toEqual([100, false]);
  });
});
