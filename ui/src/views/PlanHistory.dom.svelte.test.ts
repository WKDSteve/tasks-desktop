// @vitest-environment jsdom
// The card "Course of the plan" (capability `plan_history`): two step lines named at their ends, the same numbers in the
// readout and in the table, what the counting rests on, and how seldom the engine is asked (it reads the git history).
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { PlanHistory as Doc } from '../lib/contract';
import { task } from '../lib/fixtures';
import PlanHistory from './PlanHistory.svelte';

globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver;

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made;

const doc = (id: string, more: Partial<Doc> = {}): Doc =>
  ({
    kind: 'tasks.plan_history',
    id,
    title: 'A plan',
    finished: false,
    start: '2026-02-27',
    basis: 'git',
    undated: 0,
    points: [
      { day: '2026-02-27', total: 2, done: 0 },
      { day: '2026-03-01', total: 5, done: 1 },
      { day: '2026-03-03', total: 5, done: 1 },
    ],
    incomplete: [],
    ...more,
  }) as unknown as Doc;

async function wait(ms = 400): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  flushSync();
}

async function show(capabilities = ['plan_history']): Promise<{ root: HTMLElement; props: { app: Made['app']; id: string } }> {
  made = make({ token: 't' });
  made.hub.capabilities = [...(made.hub.capabilities ?? []), ...capabilities];
  made.hub.planHistories.set('pub/a', doc('pub/a'));
  made.hub.planHistories.set('pub/b', doc('pub/b', { basis: 'created', unavailable: 'no_git', undated: 2, incomplete: ['x.md'] }));
  made.hub.doc = snapshot([task('pub/1', { title: 'One', etag: 'e', plan: 'pub/a' }), task('pub/2', { title: 'Two', etag: 'e' })]);
  await made.app.start(null);
  made.app.setLang('en');
  const props = $state({ app: made.app, id: 'pub/a' });
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(PlanHistory, { target: root, props });
  flushSync();
  return { root, props };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made.app.stop();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('the course of a plan', () => {
  it('is two lines named at their ends, with the gap named as open, and the numbers as a table', async () => {
    const { root } = await show();
    expect(root.querySelector('[role="status"]')?.textContent).toContain('Reading the history');
    await wait();
    expect(root.querySelector('[data-line="total"]')?.getAttribute('d')).toMatch(/^M0 [\d.]+H[\d.]+V[\d.]+H[\d.]+$/);
    expect(root.querySelector('[data-line="done"]')).not.toBeNull();
    expect([...root.querySelectorAll('[data-name]')].map((x) => x.textContent)).toEqual(['Tasks 5', 'Open 4', 'Finished 1']);
    expect([...root.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent))).toEqual([
      ['27 Feb 2026', '2', '0', '2'],
      ['1 Mar 2026', '5', '1', '4'],
      ['3 Mar 2026', '5', '1', '4'],
    ]);
    expect(root.querySelector('[data-basis="git"]')?.textContent).toContain('joined the plan');
    expect(root.querySelector('[data-undated], [data-incomplete]')).toBeNull();
  });

  it('says the numbers of every day with the arrow keys, also of a day without a change', async () => {
    const { root } = await show();
    await wait();
    const keys = root.querySelector('[data-probe-keys]') as HTMLElement;
    for (const key of ['End', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']) keys.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    flushSync();
    expect(root.querySelector('[data-probe-readout]')?.getAttribute('data-probe-day')).toBe('2026-02-28');
    expect(keys.getAttribute('aria-valuetext')).toBe('Sat, 28 Feb 2026: Tasks 2, Finished 0, Open 2');
  });

  it('without a history of git counts from the day the tasks were made, and says so and what is left out', async () => {
    const { root, props } = await show();
    props.id = 'pub/b';
    await wait();
    expect(root.querySelector('[data-basis="created"]')?.textContent).toContain('from the day it was created');
    expect(root.querySelector('[data-undated]')?.textContent).toContain('2');
    expect(root.querySelector('[data-incomplete]')?.textContent).toContain('1');
  });

  it('asks once for the plan that stays chosen, never for one passed by, and again only when its tasks change', async () => {
    const { props } = await show();
    await wait(100);
    props.id = 'pub/b';
    flushSync();
    await wait(100);
    props.id = 'pub/a';
    await wait();
    expect(made.hub.planHistoryCalls).toEqual(['pub/a']);
    const one = task('pub/1', { title: 'One', etag: 'e', plan: 'pub/a' });
    made.hub.doc = snapshot([one, task('pub/2', { title: 'Two, renamed', etag: 'f' })], 'rev:2');
    await made.app.refresh();
    await wait();
    expect(made.app.tasks.some((x) => x.title === 'Two, renamed')).toBe(true);
    expect(made.hub.planHistoryCalls).toEqual(['pub/a']);
    made.hub.doc = snapshot([one, task('pub/2', { title: 'Two', etag: 'g', plan: 'pub/a' })], 'rev:3');
    await made.app.refresh();
    await wait();
    expect(made.hub.planHistoryCalls).toEqual(['pub/a', 'pub/a']);
  });

  it('never stands under another plan, and a failed read can be tried again', async () => {
    const { root, props } = await show();
    await wait();
    made.hub.planHistories.delete('pub/b');
    props.id = 'pub/b';
    flushSync();
    expect(root.querySelector('svg [data-line]')).toBeNull();
    await wait();
    expect(root.querySelector('[data-plan-history-failed]')).not.toBeNull();
    made.hub.planHistories.set('pub/b', doc('pub/b'));
    root.querySelector<HTMLButtonElement>('.retry')?.click();
    await wait();
    expect(root.querySelector('[data-plan-history-failed]')).toBeNull();
    expect(root.querySelector('[data-line="done"]')).not.toBeNull();
  });

  it('of a plan without tasks is a sentence, and an engine without the call has no card', async () => {
    const { root, props } = await show();
    made.hub.planHistories.set('pub/b', doc('pub/b', { points: [{ day: '2026-03-01', total: 0, done: 0 }] }));
    props.id = 'pub/b';
    await wait();
    expect(root.querySelector('[data-plan-history-none]')).not.toBeNull();
    expect(root.querySelector('[data-line]')).toBeNull();
    if (mounted) void unmount(mounted);
    made.app.stop();
    const old = await show([]);
    await wait();
    expect(old.root.textContent).toBe('');
    expect(made.hub.planHistoryCalls).toEqual([]);
  });
});
