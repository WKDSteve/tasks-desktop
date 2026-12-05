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

  it('says when the history could not be read', async () => {
    const { root } = await show(['finished', 'activity'], true);
    expect(q(root, '[data-timetravel-failed]').getAttribute('role')).toBe('alert');
    expect(root.querySelector('[data-timetravel-scrubber]')).toBeNull();
  });
});
