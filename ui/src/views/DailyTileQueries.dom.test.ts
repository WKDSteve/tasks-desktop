// @vitest-environment jsdom
// The tile Today asks the engine for the finished tasks: the figures need one question of one entry (the engine counts
// all that match), the entries are read, page after page, only for what is counted from them or for a list.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FinishedQuery } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { Snapshot } from '../lib/contract';
import { task } from '../lib/fixtures';
import DailyTile from './DailyTile.svelte';

let mounted: ReturnType<typeof mount>[] = [];
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  for (const m of mounted) void unmount(m);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const TOTAL = 250;
const ITEMS = Array.from({ length: TOTAL }, (_, i) => ({
  id: `pub/t${i}`,
  area: 'pub',
  slug: `t${i}`,
  title: `Task ${i}`,
  done: '2026-11-20',
  tags: [],
  effort_days: i % 2 === 0 ? 0.5 : 2,
  file: `pub/t${i}.md`,
}));

function finishedFor(query: FinishedQuery) {
  const offset = query.offset ?? 0;
  return {
    kind: 'tasks.finished',
    total: TOTAL,
    offset,
    limit: query.limit ?? 100,
    items: ITEMS.slice(offset, offset + (query.limit ?? 100)),
    undated: 0,
    incomplete: [],
    stats: { effort_days: 375, without_effort: 0, by_area: [], by_kind: [], by_prio: [], by_month: [], by_week: [] },
  };
}

async function tile(metrics: string[]): Promise<{ root: HTMLElement; hub: ReturnType<typeof make>['hub'] }> {
  const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime() });
  made = m;
  m.hub.capabilities = ['finished'];
  m.hub.finishedDoc = finishedFor;
  m.hub.doc = { ...snapshot([task('pub/open', { title: 'Open one' })]), plans: [], projects: [] } as unknown as Snapshot;
  await m.app.start(null);
  await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());
  m.app.setDailyPrefs({ mode: 'month', metrics: metrics as never });
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(DailyTile, { target: root, props: { app: m.app } }));
  flushSync();
  return { root, hub: m.hub };
}

describe('the tile Today, the finished tasks', () => {
  it('asks one question of one entry for the figures of a month', async () => {
    const { root, hub } = await tile(['finished', 'created', 'changed', 'effort']);
    await vi.waitFor(() => expect(root.querySelector('[data-figure="finished"] .num')?.textContent).toBe(`${TOTAL}`));
    expect(hub.finishedQueries.map((q) => [q.limit, q.offset ?? 0])).toEqual([[1, 0]]);
  });

  it('reads the pages of entries only when the quick wins are counted from them', async () => {
    const { root, hub } = await tile(['finished', 'quick']);
    await vi.waitFor(() => expect(root.querySelector('[data-figure="quick"] .num')?.textContent).toBe('125'));
    expect(hub.finishedQueries.map((q) => q.offset ?? 0)).toEqual([0, 100, 200]);
  });
});
