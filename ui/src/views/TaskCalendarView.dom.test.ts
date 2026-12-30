// @vitest-environment jsdom
// The task calendar in a DOM: open and finished tasks on their days by the date chosen, the filter of the list on both,
// the year as a density, the keys over the days and the list of a day. The real engine is the browser tests'.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinishedQuery } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { FinishedItem } from '../lib/contract';
import { task } from '../lib/fixtures';
import TaskCalendarView from './TaskCalendarView.svelte';

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

const FINISHED: FinishedItem[] = [
  { id: 'pub/fixed', area: 'pub', slug: 'fixed', title: 'Fixed bug', kind: 'bug', created: '2026-11-02', done: '2026-11-10', tags: [], file: 'pub/Backlog/TASKS/2026-11-10_fixed.md' },
  { id: 'pub/built', area: 'pub', slug: 'built', title: 'Built feature', kind: 'feature', created: '2026-10-01', done: '2026-11-10', tags: [], file: 'pub/Backlog/TASKS/2026-11-10_built.md' },
];

/** The same finished tasks as an engine with `finished_dates` and `started` sends them. */
const DATED: FinishedItem[] = [
  { ...FINISHED[0]!, due: '2026-11-20', start: '2026-11-03', actor: 'me', severity: 'high' },
  { ...FINISHED[1]!, actor: 'cdx' },
];

function finishedFor(query: FinishedQuery, all: readonly FinishedItem[] = FINISHED) {
  // the engine's window: the day finished, or that day of the file (`window: created`, `due`, ...); a task without it is
  // in no window
  const dayOf = (i: FinishedItem): string | undefined => (query.window && query.window !== 'done' ? i[query.window] : i.done) ?? undefined;
  const windowed = query.since !== undefined || query.until !== undefined;
  const items = all.filter((i) => {
    const day = dayOf(i);
    if (day === undefined) return !windowed;
    return (!query.since || day >= query.since) && (!query.until || day <= query.until);
  });
  return {
    kind: 'tasks.finished',
    total: items.length,
    offset: 0,
    limit: 100,
    items,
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

async function show(dated = false, windowDates = false): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: Date.now() });
  made = m;
  m.hub.capabilities = dated ? ['finished', 'finished_dates', 'finished_window', 'started'] : ['finished'];
  if (windowDates) m.hub.capabilities.push('finished_window_dates');
  m.hub.finishedDoc = (query: FinishedQuery) => finishedFor(query, dated ? DATED : FINISHED);
  m.hub.doc = snapshot([
    task('pub/due', { title: 'Due one', kind: 'task', due: '2026-11-20', created: '2026-11-02' }),
    task('pub/bugopen', { title: 'Open bug', kind: 'bug', created: '2026-11-10' }),
  ]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(TaskCalendarView, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

const cell = (root: HTMLElement, day: string): HTMLElement => root.querySelector<HTMLElement>(`td[data-day="${day}"]`)!;
const idsOn = (root: HTMLElement, day: string): string[] => [...cell(root, day).querySelectorAll<HTMLElement>('[data-task]')].map((el) => el.dataset.task!);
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

describe('TaskCalendarView', () => {
  it('shows the finished tasks on the day they were finished, as tiles of the month', async () => {
    const { m, root } = await show();
    expect(m.hub.finishedQueries.at(-1)).toMatchObject({ since: '2026-11-01', until: '2026-11-30', limit: 100, offset: 0 });
    expect(idsOn(root, '2026-11-10')).toEqual(['pub/built', 'pub/fixed']);
    expect(cell(root, '2026-11-10').getAttribute('aria-label')).toContain('2');
    expect(root.querySelectorAll('[data-task][data-done]')).toHaveLength(2);
  });

  it('puts open and finished tasks on the day they were made, and keeps the choice', async () => {
    const { m, root } = await show();
    const select = root.querySelector<HTMLSelectElement>('[data-taskcal-field]')!;
    select.value = 'created';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    // made in the month: asked from its first day on, with no end (a task is finished after it was made)
    expect(m.hub.finishedQueries.at(-1)).toMatchObject({ since: '2026-11-01' });
    expect(m.hub.finishedQueries.at(-1)?.until).toBeUndefined();
    expect(idsOn(root, '2026-11-02')).toEqual(['pub/due', 'pub/fixed']);
    expect(idsOn(root, '2026-11-10')).toEqual(['pub/bugopen']);
    expect(m.app.taskCalendarPrefs.field).toBe('created');
    expect(m.prefs.get('tasks-desktop.task-calendar')).toContain('"created"');
  });

  it('says that finished tasks carry no due date and shows the open ones', async () => {
    const { root } = await show();
    const select = root.querySelector<HTMLSelectElement>('[data-taskcal-field]')!;
    select.value = 'due';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(idsOn(root, '2026-11-20')).toEqual(['pub/due']);
    expect(root.querySelector('[data-taskcal-open-only]')).not.toBeNull();
    expect(root.querySelectorAll('[data-task][data-done]')).toHaveLength(0);
  });

  it('asks for the tasks made in the month when the engine looks at the day made (finished_window)', async () => {
    const { m, root } = await show(true);
    const select = root.querySelector<HTMLSelectElement>('[data-taskcal-field]')!;
    select.value = 'created';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(m.hub.finishedQueries.at(-1)).toMatchObject({ since: '2026-11-01', until: '2026-11-30', window: 'created' });
    expect(idsOn(root, '2026-11-02')).toEqual(['pub/due', 'pub/fixed']);
  });

  it('puts finished tasks on their due day too (finished_dates), and a step reads nothing again', async () => {
    const { m, root } = await show(true);
    const select = root.querySelector<HTMLSelectElement>('[data-taskcal-field]')!;
    select.value = 'due';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    // no window for the due day: every finished task, newest first
    const asked = m.hub.finishedQueries.at(-1)!;
    expect(asked.since).toBeUndefined();
    expect(asked.until).toBeUndefined();
    expect(idsOn(root, '2026-11-20')).toEqual(['pub/due', 'pub/fixed']);
    expect(root.querySelector('[data-taskcal-open-only]')).toBeNull();
    // the finished one without a due day is counted as such, beside the open one without
    expect(root.querySelector('[data-taskcal-status]')?.textContent).toContain('2 Tasks ohne');
    const before = m.hub.finishedQueries.length;
    [...root.querySelectorAll<HTMLButtonElement>('.nav button')].at(-1)!.click();
    await settle();
    expect(m.hub.finishedQueries.length).toBe(before);
  });

  it('asks for exactly the month by due day when the engine looks at that day (finished_window_dates)', async () => {
    const { m, root } = await show(true, true);
    const select = root.querySelector<HTMLSelectElement>('[data-taskcal-field]')!;
    select.value = 'due';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(m.hub.finishedQueries.at(-1)).toMatchObject({ since: '2026-11-01', until: '2026-11-30', window: 'due' });
    expect(idsOn(root, '2026-11-20')).toEqual(['pub/due', 'pub/fixed']);
    // only the newest were read is never said: the engine was asked for the month
    expect(root.querySelector('[data-taskcal-cut]')).toBeNull();
    // a step to the next month asks again, for that month
    [...root.querySelectorAll<HTMLButtonElement>('.nav button')].at(-1)!.click();
    await settle();
    expect(m.hub.finishedQueries.at(-1)).toMatchObject({ since: '2026-12-01', until: '2026-12-31', window: 'due' });
  });

  it('narrows the finished tasks by who they are for and their severity (finished_dates)', async () => {
    const { m, root } = await show(true);
    m.app.filter = { ...m.app.filter, actors: ['me'] };
    await settle();
    expect(root.querySelectorAll('[data-task][data-done]')).toHaveLength(1);
    expect(idsOn(root, '2026-11-10')).toEqual(['pub/fixed']);
    m.app.filter = { ...m.app.filter, actors: [], fields: { ...m.app.filter.fields, severity: ['high'] } };
    await settle();
    expect(idsOn(root, '2026-11-10')).toEqual(['pub/fixed']);
    expect(root.querySelector('[data-ignored]')).toBeNull();
  });

  it('narrows open and finished tasks by the filter of the list', async () => {
    const { m, root } = await show();
    m.app.filter = { ...m.app.filter, fields: { ...m.app.filter.fields, kind: ['bug'] } };
    await settle();
    expect(idsOn(root, '2026-11-10')).toEqual(['pub/fixed']);
  });

  it('draws the year as a density with a number per day', async () => {
    const { m, root } = await show();
    m.app.setTaskCalendarPrefs({ ...m.app.taskCalendarPrefs, span: 'year' });
    await settle();
    expect(m.hub.finishedQueries.at(-1)).toMatchObject({ since: '2026-01-01', until: '2026-12-31' });
    const day = cell(root, '2026-11-10');
    expect(day.textContent?.trim()).toBe('2');
    expect(day.className).toContain('level-4');
    expect(root.querySelectorAll('[data-taskcal-year] table')).toHaveLength(12);
    // each small month names its weekdays, and today is marked
    expect([...root.querySelectorAll('[data-taskcal-year] table')].every((t) => t.querySelectorAll('thead th').length === 7)).toBe(true);
    expect(cell(root, '2026-11-18').classList.contains('today')).toBe(true);
  });

  it('goes over the days with the arrow keys and lists a day with Enter', async () => {
    const { root } = await show();
    const today = cell(root, '2026-11-18');
    expect(today.tabIndex).toBe(0);
    expect(root.querySelectorAll('td[tabindex="0"]')).toHaveLength(1);
    press(today, 'ArrowUp');
    await settle();
    expect(cell(root, '2026-11-11').tabIndex).toBe(0);
    press(cell(root, '2026-11-11'), 'ArrowLeft');
    await settle();
    expect(document.activeElement).toBe(cell(root, '2026-11-10'));
    press(cell(root, '2026-11-10'), 'Enter');
    await settle();
    const side = root.querySelector<HTMLElement>('[data-taskcal-side]')!;
    expect([...side.querySelectorAll<HTMLElement>('[data-task]')].map((el) => el.dataset.task)).toEqual(['pub/built', 'pub/fixed']);
    // a task of the list is reachable with Tab; in the tile it is not (one stop for the grid)
    expect(side.querySelector<HTMLElement>('[data-task]')!.tabIndex).toBe(0);
    expect(cell(root, '2026-11-10').querySelector<HTMLElement>('[data-task]')!.tabIndex).toBe(-1);
  });

  it('opens a finished task read only and an open one in the detail', async () => {
    const { m, root } = await show();
    cell(root, '2026-11-10').querySelector<HTMLElement>('[data-task="pub/fixed"]')!.click();
    expect(m.app.finishedPeek?.id).toBe('pub/fixed');
    const select = root.querySelector<HTMLSelectElement>('[data-taskcal-field]')!;
    select.value = 'due';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    cell(root, '2026-11-20').querySelector<HTMLElement>('[data-task="pub/due"]')!.click();
    await settle();
    expect(m.app.selectedId).toBe('pub/due');
  });

  it('lists a range of its own by day and steps it by its length', async () => {
    const { m, root } = await show();
    m.app.setTaskCalendarPrefs({ ...m.app.taskCalendarPrefs, span: 'range' });
    await settle();
    const from = root.querySelector<HTMLInputElement>('[data-taskcal-from]')!;
    from.value = '2026-11-09';
    from.dispatchEvent(new Event('change', { bubbles: true }));
    const to = root.querySelector<HTMLInputElement>('[data-taskcal-to]')!;
    to.value = '2026-11-11';
    to.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect([...root.querySelectorAll<HTMLElement>('[data-daylist]')].map((el) => el.dataset.daylist)).toEqual(['2026-11-10']);
    [...root.querySelectorAll<HTMLButtonElement>('.nav button')].at(-1)!.click();
    await settle();
    expect(m.hub.finishedQueries.at(-1)).toMatchObject({ since: '2026-11-12', until: '2026-11-14' });
  });

  it('shows the first page of a full month at once and every day of it at the end, past 3000 finished tasks', async () => {
    const { m, root } = await show();
    // 3055 of November, the newest first: the last ones lie on the 1st
    const items = Array.from({ length: 3055 }, (_, i): FinishedItem => {
      const done = `2026-11-${String(18 - Math.min(17, Math.floor(i / 176))).padStart(2, '0')}`;
      return { id: `pub/n${i}`, area: 'pub', slug: `n${i}`, title: `N ${i}`, created: '2026-10-01', done, tags: [], file: `pub/Backlog/TASKS/${done}_n${i}.md` };
    });
    const gates: (() => void)[] = [];
    m.hub.finishedDoc = async (q: FinishedQuery) => {
      const offset = q.offset ?? 0;
      await new Promise<void>((go) => gates.push(go));
      return { ...finishedFor({}, items.slice(offset, offset + 100)), total: items.length, ...(offset + 100 < items.length ? { next_offset: offset + 100 } : {}) };
    };
    const box = root.querySelector<HTMLInputElement>('[data-taskcal-finished]')!;
    for (const on of [false, true]) {
      box.checked = on;
      box.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    }
    gates.shift()!();
    await settle();
    expect(cell(root, '2026-11-18').getAttribute('aria-label')).toContain('100');
    expect(root.querySelector('[data-taskcal-cut]')).toBeNull();
    while (gates.length > 0) {
      gates.shift()!();
      await settle();
    }
    expect(cell(root, '2026-11-01').getAttribute('aria-label')).toContain('63');
    expect(root.querySelector('[data-taskcal-cut]')).toBeNull();
  });

  it('puts a task that was finished twice on the day it was made as two entries', async () => {
    const { m, root } = await show(true);
    const twice = [DATED[0]!, { ...DATED[0]!, done: '2026-11-12', file: 'pub/Backlog/TASKS/2026-11-12_fixed.md' }];
    m.hub.finishedDoc = (query: FinishedQuery) => finishedFor(query, twice);
    const select = root.querySelector<HTMLSelectElement>('[data-taskcal-field]')!;
    select.value = 'created';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(idsOn(root, '2026-11-02')).toEqual(['pub/due', 'pub/fixed', 'pub/fixed']);
  });
});
