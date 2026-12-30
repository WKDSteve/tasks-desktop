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

describe('the tile Today, the day before', () => {
  it('is read once the day itself is there and the tile rests, and shown at once when turned to', async () => {
    const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime() });
    made = m;
    m.hub.capabilities = ['finished', 'finished_created', 'finished_window'];
    m.hub.finishedDoc = (query: FinishedQuery) => ({ ...finishedFor(query), total: query.since === '2026-11-20' ? 7 : 2, items: [] });
    m.hub.doc = { ...snapshot([task('pub/open')]), plans: [], projects: [] } as unknown as Snapshot;
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());
    const root = document.createElement('div');
    document.body.append(root);
    mounted.push(mount(DailyTile, { target: root, props: { app: m.app } }));
    flushSync();
    const days = () => m.hub.finishedQueries.map((q) => q.since);
    await vi.waitFor(() => expect(days()).toHaveLength(2));
    expect(new Set(days())).toEqual(new Set(['2026-11-21']));
    await vi.waitFor(() => expect(days()).toHaveLength(4), { timeout: 4000 });
    // The day after is in the future: not asked.
    expect(days().slice(2)).toEqual(['2026-11-20', '2026-11-20']);
    await new Promise((r) => setTimeout(r, 0));
    m.hub.finished = () => new Promise(() => undefined);
    root.querySelector<HTMLButtonElement>('[data-turn="prev"]')!.click();
    flushSync();
    expect(root.querySelector('[data-figure="finished"] .num')?.textContent).toBe('7');
  });
});

describe('the tile Today, before the person chose anything', () => {
  it('shows the open balance beside finished, new and changed, with the two questions those need anyway', async () => {
    const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime() });
    made = m;
    m.hub.capabilities = ['finished', 'finished_created', 'finished_window'];
    m.hub.finishedDoc = (query: FinishedQuery) => ({ ...finishedFor(query), total: query.window === 'created' ? 5 : 2, items: [] });
    m.hub.doc = { ...snapshot([task('pub/open', { title: 'Open one', created: '2026-11-21' })]), plans: [], projects: [] } as unknown as Snapshot;
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());
    const root = document.createElement('div');
    document.body.append(root);
    mounted.push(mount(DailyTile, { target: root, props: { app: m.app } }));
    flushSync();
    await vi.waitFor(() => expect(root.querySelector('[data-figure="balance"] .num')?.textContent).toBe('+4'));
    const shown = [...root.querySelectorAll('[data-figure]')].map((li) => li.getAttribute('data-figure'));
    expect(shown).toEqual(['finished', 'created', 'changed', 'balance']);
    expect(m.hub.finishedQueries.map((q) => [q.window ?? 'finished', q.limit]).toSorted()).toEqual([
      ['created', 1],
      ['finished', 1],
    ]);
  });
});

describe('the tile Today, the tasks made in the period', () => {
  async function madeTile(capabilities: string[]) {
    const m = make({ token: 't', now: new Date('2026-12-10T10:00:00').getTime() });
    made = m;
    m.hub.capabilities = capabilities;
    // Done in November: two; made in November, whenever finished: three (one of them finished in December).
    m.hub.finishedDoc = (query: FinishedQuery) => ({
      ...finishedFor(query),
      total: query.window === 'created' ? 3 : 2,
      items: [],
      stats: { ...finishedFor(query).stats, created_in_window: 1 },
    });
    m.hub.doc = { ...snapshot([task('pub/open', { title: 'Open one', created: '2026-11-05' })]), plans: [], projects: [] } as unknown as Snapshot;
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());
    // November, a past month: the anchor is turned back once from December.
    m.app.setDailyPrefs({ mode: 'month', metrics: ['finished', 'created', 'balance'] as never });
    const root = document.createElement('div');
    document.body.append(root);
    mounted.push(mount(DailyTile, { target: root, props: { app: m.app } }));
    flushSync();
    (root.querySelector('[data-turn="prev"]') as HTMLButtonElement).click();
    flushSync();
    return { root, hub: m.hub };
  }
  const num = (root: HTMLElement, name: string) => root.querySelector(`[data-figure="${name}"] .num`)?.textContent;
  const hint = (root: HTMLElement, name: string) => root.querySelector(`[data-figure="${name}"]`)?.getAttribute('data-hint') ?? '';

  it('asks by the day made and counts those finished after the period too (finished_window)', async () => {
    const { root, hub } = await madeTile(['finished', 'finished_created', 'finished_window']);
    await vi.waitFor(() => expect(num(root, 'created')).toBe('4'));
    expect(num(root, 'finished')).toBe('2');
    expect(num(root, 'balance')).toBe('+2');
    const asked = hub.finishedQueries.filter((q) => q.since === '2026-11-01');
    expect(asked.some((q) => q.window === 'created' && q.limit === 1)).toBe(true);
    expect(hint(root, 'balance')).not.toMatch(/fehlt hier/);
  });

  it('without the capability counts only those made and finished in the period, and says so', async () => {
    const { root, hub } = await madeTile(['finished', 'finished_created']);
    await vi.waitFor(() => expect(num(root, 'created')).toBe('2'));
    expect(num(root, 'balance')).toBe('0');
    expect(hub.finishedQueries.some((q) => q.window !== undefined)).toBe(false);
    expect(hint(root, 'balance')).toMatch(/fehlt hier/);
  });
});

describe('the tile Today, the made ones narrowed on the page', () => {
  it('does not narrow an answer of one entry: made waits for the entries once the search narrows', async () => {
    const m = make({ token: 't', now: new Date('2026-12-10T10:00:00').getTime() });
    made = m;
    m.hub.capabilities = ['finished', 'finished_created', 'finished_window'];
    const entry = (slug: string, title: string) => ({ ...ITEMS[0], id: `pub/${slug}`, slug, title, created: '2026-12-02' });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    m.hub.finishedDoc = (query: FinishedQuery) => {
      const base = { ...finishedFor(query), total: 3 };
      // The figure alone: one entry, and it is one the search keeps.
      if (query.limit === 1) return { ...base, items: [entry('m1', 'Match one')] };
      // The entries, held until the test lets them go: two of the three are kept by the search.
      return held.then(() => ({ ...base, items: [entry('m1', 'Match one'), entry('m2', 'Match two'), entry('o1', 'Other')] }));
    };
    m.hub.doc = { ...snapshot([task('pub/open', { title: 'Open one', created: '2026-11-05' })]), plans: [], projects: [] } as unknown as Snapshot;
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());
    m.app.setDailyPrefs({ mode: 'month', metrics: ['created'] as never });
    const root = document.createElement('div');
    document.body.append(root);
    mounted.push(mount(DailyTile, { target: root, props: { app: m.app } }));
    flushSync();
    const num = () => root.querySelector('[data-figure="created"] .num')?.textContent;
    await vi.waitFor(() => expect(num()).toBe('3'));
    m.app.setQuery('Match');
    flushSync();
    // The answer of one entry is not taken for the narrowed figure (it would say "at least 1"): at least what is open.
    await vi.waitFor(() => expect(m.hub.finishedQueries.some((q) => q.limit !== 1)).toBe(true));
    expect(num()).toBe('≥ 0');
    release();
    await vi.waitFor(() => expect(num()).toBe('2'));
  });
});

describe('the tile Today, a question that fails', () => {
  it('says so instead of a dash, and asks again on a press', async () => {
    const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime() });
    made = m;
    m.hub.capabilities = ['finished'];
    m.hub.finishedDoc = null; // the call fails
    m.hub.doc = { ...snapshot([task('pub/open', { title: 'Open one' })]), plans: [], projects: [] } as unknown as Snapshot;
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());
    m.app.setDailyPrefs({ mode: 'month', metrics: ['finished'] as never });
    const root = document.createElement('div');
    document.body.append(root);
    mounted.push(mount(DailyTile, { target: root, props: { app: m.app } }));
    flushSync();
    await vi.waitFor(() => expect(root.querySelector('[data-daily-failed]')).not.toBeNull());
    expect(root.querySelector('[data-daily-failed]')?.getAttribute('data-hint')).not.toBe('');
    expect(root.querySelector('[data-figure="finished"] .num')?.textContent).toBe('!');
    m.hub.finishedDoc = finishedFor;
    (root.querySelector('[data-daily-retry]') as HTMLButtonElement).click();
    flushSync();
    await vi.waitFor(() => expect(root.querySelector('[data-figure="finished"] .num')?.textContent).toBe(`${TOTAL}`));
    expect(root.querySelector('[data-daily-failed]')).toBeNull();
  });
});
