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
    m.hub.commitDoc = {
      kind: 'hub.commits',
      repos: [{ id: 'aaaaaaaa', name: 'lib', times: [1, 2, 3], truncated: false }],
      skipped: { work: 0, failed: [] },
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
    // While the repos are asked, no other figure stands in for theirs.
    flushSync();
    expect(root.querySelector('[data-figure="commits"] .num')!.textContent).toBe('–');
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
