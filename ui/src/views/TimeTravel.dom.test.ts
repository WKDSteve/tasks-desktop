// @vitest-environment jsdom
// The player of the time travel in the timeline "actual", in a DOM: it is there only when the engine says what happened
// per day, starts held at today and never on its own, plays and holds by its button and by Space, steps and jumps by
// the arrows, Home and End, holds when the filter of the list changes, asks the hub once for the series however it is
// played, says its stand only while it holds, and gives single steps with reduced motion. The frames come from a clock
// of the test (`requestAnimationFrame` stubbed); the real engine and axe are the browser tests'.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinishedQuery } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import TimelineView from './TimelineView.svelte';

// jsdom has no ResizeObserver (the stage measures its width with bind:clientWidth).
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver;

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

/** The frames waiting for the clock of the test. */
let frames: FrameRequestCallback[] = [];
let clock = 0;

function finishedFor(query: FinishedQuery) {
  void query;
  return {
    kind: 'tasks.finished',
    total: 1,
    offset: 0,
    limit: 100,
    items: [{ id: 'pub/fixed', area: 'pub', slug: 'fixed', title: 'Fixed bug', created: '2026-10-01', done: '2026-11-06', tags: [], file: 'x.md' }],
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

/** Run the frames waiting, `ms` apart, `n` times. */
function run(n: number, ms = 16): void {
  for (let i = 0; i < n; i += 1) {
    clock += ms;
    const now = frames;
    frames = [];
    for (const f of now) f(clock);
  }
  flushSync();
}

async function show(capabilities: string[] = ['finished', 'activity'], fail = false): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: Date.now() });
  made = m;
  m.hub.capabilities = capabilities;
  m.hub.activityFail = fail;
  m.hub.finishedDoc = finishedFor;
  m.hub.areaList = [{ name: 'pub', data_class: 'public', open: 40 }];
  m.hub.doc = snapshot([task('pub/open', { title: 'Open one', kind: 'task', created: '2026-11-01', etag: 'e1' })]);
  await m.app.start(null);
  m.app.hubAreas = m.hub.areaList;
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

const q = <T extends Element = HTMLElement>(root: HTMLElement, sel: string): T => root.querySelector<T>(sel)!;
const date = (root: HTMLElement): string => q(root, '[data-timetravel-date]').dataset.timetravelDate!;
const pressed = (root: HTMLElement): string | null => q(root, '[data-timetravel-play]').getAttribute('data-playing');
const key = (el: Element, k: string): boolean => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

function reducedMotion(on: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: on && query.includes('reduce'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 18, 12, 0, 0));
  frames = [];
  clock = 0;
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => {
    frames.push(f);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  reducedMotion(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.innerHTML = '';
});

describe('TimeTravel', () => {
  it('is there only when the engine says what happened per day', async () => {
    const { root } = await show(['finished']);
    expect(root.querySelector('[data-timetravel]')).toBeNull();
  });

  it('starts held at today, asks the series once, and nothing runs on its own', async () => {
    const { m, root } = await show();
    expect(date(root)).toBe('2026-11-18');
    expect(pressed(root)).toBe('false');
    expect(frames).toHaveLength(0);
    expect(m.hub.activityCalls).toEqual([{ since: '2026-07-22', until: '2026-11-18', by: 'day' }]);
    // the stand of the window, from the series: 40 open today, one made a day by the double
    expect(q(root, '[data-timetravel-open]').textContent).toBe('40');
    expect(q(root, '[data-timetravel-created]').textContent).toBe('7');
    expect(q(root, '[data-timetravel-said]').textContent).toContain('40');
    // the tasks of the picture: the open one and the finished one, both in the period
    expect(q(root, '[data-timetravel-lanes]').dataset.timetravelLanes).toBe('2');
  });

  it('plays and holds by its button and by Space, steps and jumps by the keys, and asks the hub nothing more', async () => {
    const { m, root } = await show();
    const section = q(root, '[data-timetravel]');
    key(section, 'Home');
    run(40);
    expect(date(root)).toBe('2026-07-22');
    q<HTMLButtonElement>(root, '[data-timetravel-play]').click();
    flushSync();
    expect(pressed(root)).toBe('true');
    // smooth at 1x: three days a second
    run(70, 1000 / 60);
    expect(date(root)).toBe('2026-07-25');
    // nothing is said while it plays
    expect(q(root, '[data-timetravel-said]').textContent).toBe('');
    key(section, ' ');
    flushSync();
    expect(pressed(root)).toBe('false');
    expect(q(root, '[data-timetravel-said]').textContent).not.toBe('');
    key(section, 'ArrowRight');
    run(40);
    expect(date(root)).toBe('2026-08-01');
    key(section, 'ArrowLeft');
    run(40);
    expect(date(root)).toBe('2026-07-25');
    key(section, 'End');
    run(40);
    expect(date(root)).toBe('2026-11-18');
    expect(m.hub.activityCalls).toHaveLength(1);
  });

  it('leaves the keys of a field to the field: an arrow on the speed changes no day', async () => {
    const { root } = await show();
    const speed = q(root, '[data-timetravel-speed]');
    expect(key(speed, 'ArrowLeft')).toBe(true);
    run(40);
    expect(date(root)).toBe('2026-11-18');
  });

  it('holds when the filter of the list changes', async () => {
    const { m, root } = await show();
    q<HTMLButtonElement>(root, '[data-timetravel-play]').click();
    run(5);
    expect(pressed(root)).toBe('true');
    m.app.filter = { ...m.app.filter, query: 'bug' };
    await settle();
    expect(pressed(root)).toBe('false');
    const at = date(root);
    run(30);
    expect(date(root)).toBe(at);
  });

  describe('while the view is open', () => {
    const quiet = async (): Promise<void> => {
      await new Promise((r) => setTimeout(r, 450));
      await settle();
    };

    it('counts what was finished meanwhile, plays on, and asks once for a run of changes, nothing for other ones', async () => {
      const { m, root } = await show();
      key(q(root, '[data-timetravel]'), 'Home');
      run(40);
      q<HTMLButtonElement>(root, '[data-timetravel-play]').click();
      run(5);
      const at = date(root);
      m.app.snapshot = { ...m.app.snapshot!, rev: 'rev:other' as never, tasks: m.app.snapshot!.tasks.map((x) => ({ ...x, title: 'New title' })) };
      await quiet();
      expect(m.hub.activityCalls).toHaveLength(1);

      const before = m.hub.activityDoc as (query: unknown) => { rows: { finished: number }[] };
      m.hub.activityDoc = (query: unknown) => {
        const doc = before(query);
        return { ...doc, rows: doc.rows.map((r) => ({ ...r, finished: 2 })) };
      };
      const pause = () => new Promise((r) => setTimeout(r, 60));
      m.app.finishedTick += 1;
      flushSync();
      await pause();
      m.app.snapshot = { ...m.app.snapshot!, tasks: [] };
      flushSync();
      await pause();
      m.app.finishedTick += 1;
      await quiet();
      expect(m.hub.activityCalls).toHaveLength(2);
      expect(pressed(root)).toBe('true');
      expect(date(root)).toBe(at);
      expect(q(root, '[data-timetravel-finished]').textContent).not.toBe('0');
    });

    it('takes the days of another vault, held at them', async () => {
      const { m, root } = await show();
      m.app.snapshot = { ...m.app.snapshot!, vault: { id: 'another' } };
      await settle();
      expect(m.hub.activityCalls).toHaveLength(2);
      expect(pressed(root)).toBe('false');
      expect(q(root, '[data-timetravel-scrubber]')).not.toBeNull();
    });
  });

  it('with reduced motion has no smooth mode and Play takes a single step, held', async () => {
    reducedMotion(true);
    const { root } = await show();
    expect(q<HTMLInputElement>(root, '[data-timetravel-mode="smooth"]').disabled).toBe(true);
    expect(q<HTMLInputElement>(root, '[data-timetravel-mode="steps"]').checked).toBe(true);
    key(q(root, '[data-timetravel]'), 'Home');
    flushSync();
    // no glide: there at once, without a frame
    expect(date(root)).toBe('2026-07-22');
    q<HTMLButtonElement>(root, '[data-timetravel-play]').click();
    flushSync();
    expect(date(root)).toBe('2026-07-29');
    expect(pressed(root)).toBe('false');
    expect(frames).toHaveLength(0);
  });

  describe('with a project in the filter (its milestones)', () => {
    const CAPS = ['finished', 'activity', 'history', 'history_events'];
    const EVENTS = [
      { day: '2026-07-25', kind: 'phase_done', id: 'pub/roll-out', area: 'pub', phase: 'build', project: 'pub/x' },
      { day: '2026-07-25', kind: 'plan_done', id: 'pub/other', area: 'pub', project: 'pub/y' },
      { day: '2026-11-17', kind: 'project_done', id: 'pub/x', area: 'pub' },
    ];
    async function withProject(caps = CAPS): Promise<{ m: Made; root: HTMLElement }> {
      const { m, root } = await show(caps);
      m.app.snapshot = { ...m.app.snapshot!, plans: [], projects: [] };
      m.hub.historyDoc = { ...(m.hub.historyDoc as object), events: EVENTS };
      m.app.filter = { ...m.app.filter, fields: { project: ['pub/x'] } };
      await settle();
      return { m, root };
    }
    const reached = (root: HTMLElement): string => q(root, '[data-timetravel-milestones]').textContent!.trim();
    const said = (root: HTMLElement): string => q(root, '[data-timetravel-said]').textContent!;
    const now = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('.gem.now')].map((x) => x.dataset.timetravelGem!);

    it('stays at a milestone while it plays, names it, and runs on by itself', async () => {
      const { m, root } = await withProject();
      expect(m.hub.historyCalls).toEqual([{ since: '2026-07-22', until: '2026-11-18' }]);
      // only those of the project: 25 July and 17 November
      expect([...root.querySelectorAll<HTMLElement>('[data-timetravel-gem]')].map((x) => x.dataset.timetravelGem)).toEqual(['3', '118']);
      key(q(root, '[data-timetravel]'), 'Home');
      run(40);
      q<HTMLButtonElement>(root, '[data-timetravel-play]').click();
      run(80); // 1.3 s at three days a second
      expect(date(root)).toBe('2026-07-25');
      expect(pressed(root)).toBe('true');
      expect(now(root)).toEqual(['3']);
      expect(reached(root)).toContain('roll out');
      expect(reached(root)).not.toContain('other');
      expect(said(root)).toBe(reached(root));
      run(40);
      expect(date(root)).toBe('2026-07-25');
      run(80);
      expect(date(root) > '2026-07-25').toBe(true);
      expect(pressed(root)).toBe('true');
      expect(now(root)).toEqual([]);
      expect(said(root)).toBe('');
      expect(m.hub.historyCalls).toHaveLength(1);
    });

    it('asks the engine nothing more for another project of the same period', async () => {
      const { m, root } = await withProject();
      m.app.filter = { ...m.app.filter, fields: { project: ['pub/y'] } };
      await settle();
      expect([...root.querySelectorAll<HTMLElement>('[data-timetravel-gem]')].map((x) => x.dataset.timetravelGem)).toEqual(['3']);
      expect(m.hub.historyCalls).toHaveLength(1);
    });

    const gems = (root: HTMLElement): (string | undefined)[] => [...root.querySelectorAll<HTMLElement>('[data-timetravel-gem]')].map((x) => x.dataset.timetravelGem);

    it('draws nothing of the vault before when the hub reads another one', async () => {
      const { m, root } = await withProject();
      expect(gems(root)).toEqual(['3', '118']);
      let answer = (_doc: unknown): void => undefined;
      m.hub.history = (query) => {
        m.hub.historyCalls.push(query);
        return new Promise((r) => (answer = r as typeof answer));
      };
      m.app.snapshot = { ...m.app.snapshot!, vault: { id: 'another' } };
      await settle();
      expect(m.hub.historyCalls).toHaveLength(2);
      expect(gems(root)).toEqual([]);
      answer({ ...(m.hub.historyDoc as object), events: [{ ...EVENTS[0], day: '2026-07-30' }] });
      await settle();
      expect(gems(root)).toEqual(['8']);
    });

    it('shows a plan finished today while it is open, plays on, and asks nothing for other changes', async () => {
      const { m, root } = await withProject();
      key(q(root, '[data-timetravel]'), 'Home');
      run(40);
      q<HTMLButtonElement>(root, '[data-timetravel-play]').click();
      run(5);
      // a task was changed: another revision, nothing finished
      m.app.snapshot = { ...m.app.snapshot!, rev: 'rev:other' as never, tasks: m.app.snapshot!.tasks.map((x) => ({ ...x, title: 'New title' })) };
      await settle();
      expect(m.hub.historyCalls).toHaveLength(1);
      // the hub says that a Backlog changed
      m.hub.historyDoc = { ...(m.hub.historyDoc as object), events: [...EVENTS, { day: '2026-11-18', kind: 'plan_done', id: 'pub/late', area: 'pub', project: 'pub/x' }] };
      m.app.finishedTick += 1;
      await settle();
      expect(m.hub.historyCalls).toHaveLength(2);
      expect(gems(root)).toEqual(['3', '118', '119']);
      expect(pressed(root)).toBe('true');
      // the web variant has no such word: there a plan that is open no more says it
      m.app.snapshot = { ...m.app.snapshot!, projects: [{ id: 'pub/new' }] as never };
      await settle();
      expect(m.hub.historyCalls).toHaveLength(3);
    });

    it('names those of the window while it holds, with reduced motion too', async () => {
      reducedMotion(true);
      const { root } = await withProject();
      expect(reached(root)).toContain('x');
      expect(now(root)).toEqual(['118']);
      key(q(root, '[data-timetravel]'), 'Home');
      flushSync();
      expect(now(root)).toEqual([]);
      q<HTMLButtonElement>(root, '[data-timetravel-play]').click();
      flushSync();
      // the single step passes 25 July: it is in the window, said, and no frame was needed
      expect(date(root)).toBe('2026-07-29');
      expect(now(root)).toEqual(['3']);
      expect(said(root)).toContain('roll out');
      expect(frames).toHaveLength(0);
    });

    it('plays as before without a project, and from an engine that knows no milestones', async () => {
      const { m, root } = await withProject(['finished', 'activity', 'history']);
      expect(root.querySelector('[data-timetravel-milestones]')).toBeNull();
      expect(m.hub.historyCalls).toHaveLength(0);
      m.hub.capabilities = CAPS;
      m.app.filter = { ...m.app.filter, fields: {} };
      await settle();
      expect(m.hub.historyCalls).toHaveLength(0);
    });

    it('says that they could not be read, and plays without them', async () => {
      const { m, root } = await show(CAPS);
      m.hub.history = () => Promise.reject(new Error('x'));
      m.app.filter = { ...m.app.filter, fields: { project: ['pub/x'] } };
      await settle();
      expect(q(root, '[data-timetravel-events-failed]').getAttribute('role')).toBe('status');
      expect(q(root, '[data-timetravel-scrubber]')).not.toBeNull();
    });
  });

  it('says when the history could not be read', async () => {
    const { root } = await show(['finished', 'activity'], true);
    expect(q(root, '[data-timetravel-failed]').getAttribute('role')).toBe('alert');
    expect(root.querySelector('[data-timetravel-scrubber]')).toBeNull();
  });
});
