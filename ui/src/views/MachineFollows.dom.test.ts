// @vitest-environment jsdom
// The views beyond the finished lists that follow the chosen machine: the period of the statistics, the finished column
// of the areas, the timeline of what happened and the task calendar. What the engine cannot narrow is not shown as if it
// were, and the page says which pages do not follow.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activityOf, activityRow, make, snapshot } from '../lib/appDouble';
import type { ActivityQuery } from '../lib/api';
import { task } from '../lib/fixtures';
import MachineNotice from './MachineNotice.svelte';
import Today from './Today.svelte';
import StatsActivity from './StatsActivity.svelte';
import StatsView from './StatsView.svelte';
import TaskCalendarView from './TaskCalendarView.svelte';
import TimelineView from './TimelineView.svelte';

let mounted: ReturnType<typeof mount>[] = [];
let made: ReturnType<typeof make> | undefined;

Element.prototype.scrollIntoView ??= function () {};
// jsdom has no layout: the time travel of the timeline watches its width
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

afterEach(() => {
  for (const component of mounted) void unmount(component);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const sum = { finished: 1, by_finish: 1, closed: 1, days: [], areas: [], claims: [] };
const none = { kind: 'tasks.finished', items: [], total: 0, offset: 0, limit: 100, undated: 0, incomplete: [], stats: { effort_days: 0, without_effort: 0, by_area: [], by_kind: [], by_prio: [], by_month: [], by_week: [] } };

async function start(machine = 'box-a') {
  const m = make({ token: 't', now: Date.parse('2026-11-12T12:00:00') });
  made = m;
  m.hub.capabilities = [...(m.hub.capabilities ?? []), 'finished', 'machines', 'activity', 'activity_sessions', 'activity_commits'];
  m.hub.doc = snapshot([task('pub/alpha', { status: 'open' })]);
  m.hub.machinesDoc = { machines: [{ ...sum, name: 'box-a' }], unknown: sum, total: 2 };
  m.hub.finishedDoc = none;
  m.hub.activityDoc = (query: ActivityQuery) =>
    query.by === 'session'
      ? { ...activityOf(query, []), sessions: [], gap: 60, total: { ...activityOf(query, []).total, commits: 7 } }
      : activityOf(query, [activityRow(query.since ?? '', 2, 3, query.until)]);
  await m.app.start(null);
  m.app.setMachine(machine);
  return m;
}

function draw(component: unknown, app: unknown): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(component as typeof MachineNotice, { target: root, props: { app: app as never } }));
  flushSync();
  return root;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await Promise.resolve();
    flushSync();
  }
}

const figures = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-activity-figure]')].map((el) => el.dataset.activityFigure);

describe('the period of the statistics with a machine chosen', () => {
  it('asks for the finished tasks of it, not for its sessions, and drops the figures that mix', async () => {
    const m = await start();
    const root = draw(StatsActivity, m.app);
    await vi.waitFor(() => expect(figures(root)).toContain('finished'));
    const counted = m.hub.activityCalls.filter((q) => q.by !== 'session');
    expect(counted.length).toBeGreaterThan(0);
    expect(counted.every((q) => q.machine?.[0] === 'box-a')).toBe(true);
    expect(m.hub.activityCalls.filter((q) => q.by === 'session').some((q) => q.machine !== undefined)).toBe(false);
    expect(figures(root)).toEqual(['created', 'finished', 'effort', 'lead']);
    expect(root.querySelector('[data-activity-machine]')?.textContent).toContain('box-a');
  });

  it('shows every figure and says nothing for all machines', async () => {
    const m = await start('');
    const root = draw(StatsActivity, m.app);
    await vi.waitFor(() => expect(figures(root)).toContain('balance'));
    expect(figures(root)).toContain('commits');
    expect(m.hub.activityCalls.some((q) => q.machine !== undefined)).toBe(false);
    expect(root.querySelector('[data-activity-machine]')).toBeNull();
  });
});

describe('the other views of the finished tasks with a machine chosen', () => {
  const asked = () => made!.hub.finishedQueries.filter((q) => q.since !== undefined);

  it('narrows the finished column of the areas and offers the choice there', async () => {
    const m = await start();
    m.app.setView('stats');
    const root = draw(StatsView, m.app);
    await vi.waitFor(() => expect(asked().some((q) => q.limit === 1)).toBe(true));
    expect(asked().filter((q) => q.limit === 1).every((q) => q.machine?.[0] === 'box-a')).toBe(true);
    await vi.waitFor(() => expect(root.querySelector('.machine-filter')).not.toBeNull());
  });

  it('offers the choice of the statistics in the cards that follow it, and nowhere else', async () => {
    const m = await start();
    m.app.setView('stats');
    const root = draw(StatsView, m.app);
    const where = () => [...root.querySelectorAll('.machine-filter')].map((el) => el.closest<HTMLElement>('[data-card]')?.dataset.card ?? 'outside');
    await vi.waitFor(() => expect(where()).toEqual(['figures', 'activity', 'table']));
    // a folded card draws nothing that follows
    m.app.setStatsCardOpen('activity', false);
    m.app.setStatsCardOpen('table', false);
    flushSync();
    expect(where()).toEqual(['figures']);
    // nor do the numbers once the tile of the finished tasks is taken away
    m.app.setStatsTiles({ on: [], off: ['n:finished'] });
    flushSync();
    expect(where()).toEqual([]);
    const notice = draw(MachineNotice, m.app);
    expect(notice.querySelector('.machine-notice')).not.toBeNull();
  });

  it('narrows the task calendar and offers the choice there', async () => {
    const m = await start();
    const root = draw(TaskCalendarView, m.app);
    await vi.waitFor(() => expect(asked().length).toBeGreaterThan(0));
    expect(asked().every((q) => q.machine?.[0] === 'box-a')).toBe(true);
    await vi.waitFor(() => expect(root.querySelector('.machine-filter')).not.toBeNull());
  });

  it('narrows the timeline of what happened, and the notice knows it is shown', async () => {
    const m = await start();
    m.app.setView('timeline');
    const notice = draw(MachineNotice, m.app);
    const root = draw(TimelineView, m.app);
    await settle();
    // planned: nothing there follows the choice
    expect(notice.querySelector('.machine-notice')).not.toBeNull();
    const mode = root.querySelector<HTMLSelectElement>('[data-timeline-mode]')!;
    mode.value = 'actual';
    mode.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await vi.waitFor(() => expect(asked().length).toBeGreaterThan(0));
    expect(asked().every((q) => q.machine?.[0] === 'box-a')).toBe(true);
    await vi.waitFor(() => expect(root.querySelector('.machine-filter')).not.toBeNull());
    expect(notice.querySelector('.machine-notice')).toBeNull();
  });

  it('puts the choice of Today under the overview, and into the tile of the day without one', async () => {
    const m = await start();
    // what the overview draws its numbers from: the figures the engine gives with every list
    m.app.snapshot = {
      ...m.app.snapshot!,
      plans: [],
      projects: [],
      plan: { summary: { tasks: 1, ready: 1, decision: 0, waiting: 0, stuck: 0, freed: 0, parked: 0 }, critical_path: { days: 0, path: [], unknown_effort: 0 }, stage_sizes: [], cycles: [], conflict_groups: [], warnings: [] },
      estimate: { tasks: 1, days: 0, n_with_effort: 0, n_without_effort: 1, value: 0, n_with_value: 0, quick_wins: [], unestimated: [] },
    } as never;
    const root = draw(Today, m.app);
    const places = () => [...root.querySelectorAll('.machine-filter')].map((el) => (el.closest('[data-tile="daily"]') ? 'daily' : el.closest('.side') ? 'side' : 'outside'));
    await vi.waitFor(() => expect(places()).toEqual(['side']));
    expect(root.querySelector('.side > aside.overview + .machine-filter')).not.toBeNull();
    m.app.hideTile('counts');
    await vi.waitFor(() => expect(places()).toEqual(['daily']));
    m.app.hideTile('daily');
    await vi.waitFor(() => expect(places()).toEqual([]));
  });

  it('keeps the choice under the overview for its count of open CI when the tile of the day is gone', async () => {
    const m = await start();
    m.app.capabilities = [...(m.app.capabilities ?? []), 'finished_ci'];
    m.app.snapshot = {
      ...m.app.snapshot!,
      plans: [],
      projects: [],
      plan: { summary: { tasks: 1, ready: 1, decision: 0, waiting: 0, stuck: 0, freed: 0, parked: 0 }, critical_path: { days: 0, path: [], unknown_effort: 0 }, stage_sizes: [], cycles: [], conflict_groups: [], warnings: [] },
      estimate: { tasks: 1, days: 0, n_with_effort: 0, n_without_effort: 1, value: 0, n_with_value: 0, quick_wins: [], unestimated: [] },
    } as never;
    m.app.hideTile('daily');
    const notice = draw(MachineNotice, m.app);
    const root = draw(Today, m.app);
    await vi.waitFor(() => expect(m.app.ciOpen).toBe(0));
    // a machine is chosen: its count of zero is the narrowed one, so the way back stays
    expect(root.querySelector('.side > .machine-filter')).not.toBeNull();
    expect(notice.querySelector('.machine-notice')).toBeNull();
    m.app.setMachine('');
    await settle();
    // all machines and nothing to count: the choice would change nothing
    await vi.waitFor(() => expect(root.querySelector('.machine-filter')).toBeNull());
  });

  it('keeps the notice on the pages that follow nothing, and drops it on those that do', async () => {
    const m = await start();
    const notice = draw(MachineNotice, m.app);
    const shown = (view: string) => {
      m.app.setView(view as never);
      flushSync();
      return notice.querySelector('.machine-notice') !== null;
    };
    expect([shown('plan'), shown('board')]).toEqual([true, true]);
    // the figures have the tile of the finished tasks of 30 days
    expect([shown('stats'), shown('statsfigures'), shown('statshistory'), shown('statsareas'), shown('taskcalendar')]).toEqual([false, false, false, false, false]);
  });
});
