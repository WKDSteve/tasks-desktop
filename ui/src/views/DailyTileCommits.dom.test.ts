// @vitest-environment jsdom
// The figure "commits" of the tile Today is the sum of the repos of the tiles where the hub tells it.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';
import DailyTile from './DailyTile.svelte';

let drop: (() => void) | undefined;
afterEach(() => {
  drop?.();
  drop = undefined;
  localStorage.clear();
  document.body.replaceChildren();
});

describe('the commits of the tile Today', () => {
  it('counts the commits of the repos of the tiles', async () => {
    const m = make({ token: 't' });
    let answer: (doc: unknown) => void = () => {};
    // The hub takes its time with the repos; the finished tasks are there long before.
    m.hub.commitDoc = new Promise((done) => (answer = done));
    const told = {
      kind: 'hub.commits',
      repos: [{ id: 'aaaaaaaa', name: 'lib', times: [1, 2, 3], truncated: false }],
      skipped: { work: 0, failed: [] },
    };
    m.hub.capabilities = ['finished'];
    m.hub.finishedDoc = {
      kind: 'tasks.finished',
      total: 1,
      items: [{ id: 'a/x', area: 'a', slug: 'x', title: 't', tags: [], done_in: 'abc1234' }],
      stats: { effort_days: 0, by_kind: [], by_prio: [] },
    };
    await m.app.start(null);
    await m.app.setLang('en');
    m.app.setDailyPrefs({ ...m.app.dailyPrefs, metrics: ['commits'] });
    const root = document.createElement('div');
    document.body.append(root);
    const view = mount(DailyTile, { target: root, props: { app: m.app } });
    drop = () => {
      void unmount(view);
      m.app.stop();
    };
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
      flushSync();
    }
    // While the repos are asked, no other figure stands in for theirs.
    expect(root.querySelector('[data-figure="commits"] .num')!.textContent).toBe('–');
    answer(told);
    await vi.waitFor(
      async () => {
        await tick();
        flushSync();
        expect(root.querySelector('[data-figure="commits"] .num')!.textContent).toBe('3');
        expect(root.querySelector('[data-repo-commits]')!.textContent).toContain('counted: 1.');
      },
      { timeout: 10_000 },
    );
    // No list behind it: the finished tasks that name a commit are another thing.
    expect(root.querySelector('[data-figure="commits"] button')).toBeNull();
  });
});
