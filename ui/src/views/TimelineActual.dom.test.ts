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

function finishedFor(query: FinishedQuery) {
  return {
    kind: 'tasks.finished',
    total: FINISHED.length,
    offset: 0,
    limit: 100,
    items: FINISHED.filter((i) => (!query.area || i.area === query.area)),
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

async function showActual(): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: Date.now() });
  made = m;
  m.hub.capabilities = ['finished'];
  m.hub.finishedDoc = finishedFor;
  m.hub.doc = snapshot([
    task('pub/late', { title: 'Late one', kind: 'task', created: '2026-11-08', start: '2026-11-10', due: '2026-11-12', etag: 'e1' }),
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
    // the table says the same in words
    const row = root.querySelector<HTMLElement>('[data-actual-row="pub/built"]')!;
    expect([...row.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['2026-10-20', '2026-11-10', '21', '']);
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
});
