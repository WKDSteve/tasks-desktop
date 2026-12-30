// @vitest-environment jsdom
// The timeline in the mode "actual" in a DOM: finished tasks from made to finished and open ones from made to today,
// the plan of an open one above its bar, the days at the end, the filter of the list, the keys over the rows, nothing
// to drag. The real engine is the browser tests'.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinishedQuery } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { FinishedItem } from '../lib/contract';
import { task } from '../lib/fixtures';
import TimelineView from './TimelineView.svelte';

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

const FINISHED: FinishedItem[] = [
  { id: 'pub/fixed', area: 'pub', slug: 'fixed', title: 'Fixed bug', kind: 'bug', created: '2026-11-01', done: '2026-11-06', tags: [], file: 'pub/Backlog/TASKS/2026-11-06_fixed.md' },
  { id: 'pub/built', area: 'pub', slug: 'built', title: 'Built feature', kind: 'feature', created: '2026-10-20', done: '2026-11-10', tags: [], file: 'pub/Backlog/TASKS/2026-11-10_built.md' },
];

/** The same finished tasks as an engine with `finished_dates` and `started` sends them. */
const DATED: FinishedItem[] = [
  { ...FINISHED[0]!, started: '2026-11-03', start: '2026-11-02', due: '2026-11-04' },
  { ...FINISHED[1]!, due: '2026-11-30' },
];

function finishedFor(query: FinishedQuery, all: readonly FinishedItem[] = FINISHED) {
  return {
    kind: 'tasks.finished',
    total: all.length,
    offset: 0,
    limit: 100,
    items: all.filter((i) => (!query.area || i.area === query.area)),
    undated: 0,
    incomplete: [],
    stats: { effort_days: 0, without_effort: 0, by_area: [], by_kind: [], by_prio: [], by_month: [], by_week: [] },
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await Promise.resolve();
    flushSync();
  }
}

async function showActual(dated = false): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: Date.now() });
  made = m;
  m.hub.capabilities = dated ? ['finished', 'finished_dates', 'started'] : ['finished'];
  m.hub.finishedDoc = (query: FinishedQuery) => finishedFor(query, dated ? DATED : FINISHED);
  m.hub.doc = snapshot([
    task('pub/late', { title: 'Late one', kind: 'task', created: '2026-11-08', start: '2026-11-10', due: '2026-11-12', etag: 'e1', ...(dated ? { started: '2026-11-11' } : {}) }),
    task('pub/nodate', { title: 'No date', kind: 'task', etag: 'e1' }),
  ]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(TimelineView, { target: root, props: { app: m.app } });
  flushSync();
  const mode = root.querySelector<HTMLSelectElement>('[data-timeline-mode]')!;
  mode.value = 'actual';
  mode.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  return { m, root };
}

const names = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('[data-actual]')].map((el) => el.dataset.actual!);
const press = (el: Element, key: string): boolean => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 18, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.innerHTML = '';
});

describe('TimelineView, actual', () => {
  it('asks for the finished tasks of the year and draws made to finished and made to today, with the days', async () => {
    const { m, root } = await showActual();
    expect(m.hub.finishedQueries.at(-1)).toMatchObject({ since: '2025-11-17', until: '2026-11-18', limit: 100, offset: 0 });
    // grouped by plan: none has one, so one group, the earlier made first
    expect(names(root)).toEqual(['pub/built', 'pub/fixed', 'pub/late']);
    expect(root.querySelector('[data-actual-days="pub/built"]')?.textContent).toBe('21 T');
    expect(root.querySelector('[data-actual-days="pub/late"]')?.textContent).toBe('10 T');
    expect(root.querySelector('[data-actual="pub/fixed"]')?.getAttribute('aria-label')).toContain('5 Tage');
    // the plan above the open one, which is past its due day; none above a finished one
    expect(root.querySelector('[data-actual-plan="pub/late"]')).not.toBeNull();
    expect(root.querySelector('[data-actual-bar="pub/late"]')?.classList.contains('late')).toBe(true);
    expect(root.querySelector('[data-actual-plan="pub/built"]')).toBeNull();
    // the one without the day it was made is counted, nothing in the picture can be dragged
    expect(root.querySelector('[data-timeline-actual-status]')?.textContent).toContain('1 Tasks ohne');
    expect(root.querySelectorAll('[draggable="true"], .grip')).toHaveLength(0);
    // an engine without the day begun: no choice of the beginning, and the note says why
    expect(root.querySelector('[data-timeline-actual-start]')).toBeNull();
    expect(root.querySelector('[data-timeline-actual-no-started]')).not.toBeNull();
    // the table says the same in words
    const row = root.querySelector<HTMLElement>('[data-actual-row="pub/built"]')!;
    expect([...row.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['2026-10-20', '2026-11-10', '21', '']);
  });

  it('begins the bars on the day begun by choice, and draws the plan above a finished task (started, finished_dates)', async () => {
    const { root } = await showActual(true);
    expect(root.querySelector('[data-timeline-actual-no-started]')).toBeNull();
    // by the day made all three, the plan above the finished one that has one, late: finished after its due day
    expect(names(root)).toEqual(['pub/built', 'pub/fixed', 'pub/late']);
    expect(root.querySelector('[data-actual-plan="pub/fixed"]')).not.toBeNull();
    expect(root.querySelector('[data-actual-bar="pub/fixed"]')?.classList.contains('late')).toBe(true);
    expect(root.querySelector('[data-actual-bar="pub/built"]')?.classList.contains('late')).toBe(false);
    const start = root.querySelector<HTMLSelectElement>('[data-timeline-actual-start]')!;
    start.value = 'started';
    start.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    // by the day begun: the one never begun is counted, not drawn
    expect(names(root)).toEqual(['pub/fixed', 'pub/late']);
    expect(root.querySelector('[data-actual="pub/fixed"]')?.getAttribute('aria-label')).toContain('begonnen');
    expect(root.querySelector('[data-actual-days="pub/fixed"]')?.textContent).toBe('3 T');
    expect(root.querySelector('[data-timeline-actual-unstarted]')?.textContent).toContain('1 Tasks');
  });

  it('keeps to the span chosen and to the filter of the list', async () => {
    const { m, root } = await showActual();
    const span = root.querySelector<HTMLSelectElement>('[data-timeline-actual-span]')!;
    span.value = 'open';
    span.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(names(root)).toEqual(['pub/late']);
    span.value = 'finished';
    span.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(names(root)).toEqual(['pub/built', 'pub/fixed']);
    m.app.filter = { ...m.app.filter, fields: { ...m.app.filter.fields, kind: ['bug'] } };
    await settle();
    expect(names(root)).toEqual(['pub/fixed']);
  });

  it('goes over the rows with the keys, one stop, and opens a task', async () => {
    const { m, root } = await showActual();
    const first = root.querySelector<HTMLElement>('[data-actual="pub/built"]')!;
    expect(root.querySelectorAll('[data-actual][tabindex="0"]')).toHaveLength(1);
    expect(first.tabIndex).toBe(0);
    press(first, 'End');
    await settle();
    const last = root.querySelector<HTMLElement>('[data-actual="pub/late"]')!;
    expect(document.activeElement).toBe(last);
    press(last, 'ArrowUp');
    await settle();
    expect(document.activeElement).toBe(root.querySelector('[data-actual="pub/fixed"]'));
    last.click();
    await settle();
    expect(m.app.selectedId).toBe('pub/late');
    root.querySelector<HTMLElement>('[data-actual="pub/fixed"]')!.click();
    await vi.waitFor(() => expect(m.app.finishedPeek?.id).toBe('pub/fixed'));
  });

  /** `n` finished tasks, the newest first, one a day apart in fours; read as pages of 100, each behind a gate of its own. */
  function many(n: number): { items: FinishedItem[]; gates: (() => void)[]; doc: (q: FinishedQuery) => Promise<unknown>; fail: { at: number } } {
    const items = Array.from({ length: n }, (_, i): FinishedItem => {
      const at = (back: number): string => new Date(Date.UTC(2026, 10, 18 - back)).toISOString().slice(0, 10);
      const done = at(Math.floor(i / 40));
      return { id: `pub/n${i}`, area: 'pub', slug: `n${i}`, title: `N ${i}`, kind: 'task', created: at(Math.floor(i / 40) + 3), done, tags: [], file: `pub/Backlog/TASKS/${done}_n${i}.md` };
    });
    const gates: (() => void)[] = [];
    const fail = { at: -1 };
    const doc = async (q: FinishedQuery): Promise<unknown> => {
      const offset = q.offset ?? 0;
      await new Promise<void>((go) => gates.push(go));
      if (offset === fail.at) throw new Error('gone');
      const page = items.slice(offset, offset + 100);
      return { ...finishedFor({}, page), total: items.length, offset, ...(offset + 100 < items.length ? { next_offset: offset + 100 } : {}) };
    };
    return { items, gates, doc, fail };
  }
  async function showMany(n: number): Promise<{ m: Made; root: HTMLElement; list: ReturnType<typeof many> }> {
    const list = many(n);
    const { m, root } = await showActual();
    // another area is another question: it is asked anew, page by page
    m.hub.finishedDoc = list.doc;
    m.hub.finishedQueries.length = 0;
    const span = root.querySelector<HTMLSelectElement>('[data-timeline-actual-span]')!;
    for (const value of ['open', 'finished']) {
      span.value = value;
      span.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    }
    return { m, root, list };
  }
  async function pass(list: ReturnType<typeof many>, times = 1): Promise<void> {
    for (let i = 0; i < times; i += 1) {
      list.gates.shift()?.();
      await settle();
    }
  }
  const status = (root: HTMLElement): string => root.querySelector('[data-timeline-actual-status]')!.textContent!;

  it('shows the newest finished tasks after the first page and all of a year with more than 3000 at the end', async () => {
    const { root, list } = await showMany(3055);
    expect(status(root)).toContain('0 Tasks');
    await pass(list);
    expect(status(root)).toMatch(/100 Tasks.*lese/s);
    // while pages are read nothing is said to be missing
    expect(root.querySelector('[data-timeline-actual-cut]')).toBeNull();
    await pass(list, 30);
    expect(status(root)).toContain('3055 Tasks');
    expect(status(root)).not.toContain('lese');
    expect(root.querySelector('[data-timeline-actual-cut]')).toBeNull();
    expect(list.gates).toHaveLength(0);
  });

  it('draws of a long list the rows in sight only, each at its place, and the keys reach both ends', async () => {
    const { root, list } = await showMany(1000);
    await pass(list, 10);
    expect(names(root).length).toBeLessThan(150);
    const place = (id: string): string => root.querySelector<HTMLElement>(`[data-actual="${id}"]`)!.closest<HTMLElement>('.row')!.style.top;
    // the head of the group is the first row, the earliest made comes after it
    const first = names(root)[0]!;
    expect(place(first)).toBe('30px');
    root.querySelector<HTMLElement>(`[data-actual="${first}"]`)!.focus();
    press(document.activeElement!, 'End');
    await settle();
    expect((document.activeElement as HTMLElement).closest<HTMLElement>('.row')!.style.top).toBe('30000px');
    press(document.activeElement!, 'Home');
    await settle();
    expect((document.activeElement as HTMLElement).dataset.actual).toBe(first);
    const box = root.querySelector<HTMLElement>('.scroll')!;
    box.scrollTop = 15000;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    expect(root.querySelector<HTMLElement>('.row[style*="top: 15000px"]')).not.toBeNull();
    // the one the keys stand on stays, wherever the list is
    expect((document.activeElement as HTMLElement).dataset.actual).toBe(first);
  });

  it('keeps what is looked at in its place when older tasks come in above it', async () => {
    const { root, list } = await showMany(1000);
    await pass(list);
    const box = root.querySelector<HTMLElement>('.scroll')!;
    box.scrollTop = 1500;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    const top = (): string => [...root.querySelectorAll<HTMLElement>('.rows > .row')].find((el) => el.style.top === `${box.scrollTop}px`)!.querySelector<HTMLElement>('[data-actual]')!.dataset.actual!;
    const before = top();
    await pass(list, 9);
    expect(status(root)).toContain('1000 Tasks');
    expect(box.scrollTop).toBeGreaterThan(1500);
    box.dispatchEvent(new Event('scroll'));
    await settle();
    expect(top()).toBe(before);
  });

  it('reads on when the Backlog changes meanwhile, then once more, and keeps the whole list until the new one is whole', async () => {
    const { m, root, list } = await showMany(250);
    const asked = (): (number | undefined)[] => m.hub.finishedQueries.map((q) => q.offset);
    await pass(list);
    m.app.finishedTick += 1;
    await settle();
    m.app.finishedTick += 1;
    await settle();
    await pass(list, 2);
    expect(status(root)).toContain('250 Tasks');
    // the pages of the first reading, none asked twice, then the first page of one more
    expect(asked()).toEqual([0, 100, 200, 0]);
    await pass(list);
    expect(status(root)).toContain('250 Tasks');
    // one that breaks off takes nothing away
    list.fail.at = 100;
    await pass(list);
    expect(status(root)).toContain('250 Tasks');
    expect(status(root)).not.toContain('lese');
    expect(root.querySelector('[data-timeline-actual-cut]')).toBeNull();
  });

  it('reads nothing again when an open task changes', async () => {
    const { m, list } = await showMany(150);
    await pass(list, 2);
    const asked = m.hub.finishedQueries.length;
    m.app.snapshot = { ...m.app.snapshot!, rev: 'another' };
    await settle();
    expect(m.hub.finishedQueries).toHaveLength(asked);
  });

  it('names the day before which tasks are missing when a page cannot be read', async () => {
    const { m, root, list } = await showMany(500);
    list.fail.at = 200;
    await pass(list, 3);
    // 200 read, forty a day from the 18th back: the last one is of the 14th
    expect(root.querySelector('[data-timeline-actual-cut]')?.textContent).toMatch(/14\..*200 von 500/);
    // it is tried again with the next change of the vault
    list.fail.at = -1;
    m.app.snapshot = { ...m.app.snapshot!, rev: 'another' };
    await settle();
    await pass(list, 5);
    expect(status(root)).toContain('500 Tasks');
    expect(root.querySelector('[data-timeline-actual-cut]')).toBeNull();
  });

  it('says when the finished tasks cannot be read at all, and shows them once they can', async () => {
    const { m, root, list } = await showMany(150);
    list.fail.at = 0;
    await pass(list);
    expect(root.querySelector('[data-timeline-actual-failed]')).not.toBeNull();
    list.fail.at = -1;
    m.app.snapshot = { ...m.app.snapshot!, rev: 'another' };
    await settle();
    await pass(list, 2);
    expect(root.querySelector('[data-timeline-actual-failed]')).toBeNull();
    expect(status(root)).toContain('150 Tasks');
  });

  it('draws a task that was finished twice as two bars', async () => {
    const { m, root } = await showActual();
    const twice = [FINISHED[0]!, { ...FINISHED[0]!, done: '2026-11-12', file: 'pub/Backlog/TASKS/2026-11-12_fixed.md' }];
    m.hub.finishedDoc = (query: FinishedQuery) => finishedFor(query, twice);
    m.app.finishedTick += 1;
    await settle();
    expect(names(root)).toEqual(['pub/fixed', 'pub/fixed', 'pub/late']);
    expect(root.querySelectorAll('[data-actual][tabindex="0"]')).toHaveLength(1);
  });
});
