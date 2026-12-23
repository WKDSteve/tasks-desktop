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
});
