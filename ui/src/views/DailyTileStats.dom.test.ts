// @vitest-environment jsdom
// The way from the tile Today into the statistics: "see this period in the statistics" opens the section "Period and
// sessions" with the period the tile shows, and is there only when the engine can count a period.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { Snapshot } from '../lib/contract';
import type { DailyPrefs } from '../lib/daily';
import DailyTile from './DailyTile.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

/** The tile on Saturday 2026-11-21. */
async function tile(prefs: Partial<DailyPrefs>, caps: string[]) {
  const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime() });
  made = m;
  m.hub.capabilities = [...(m.hub.capabilities ?? []), ...caps];
  m.hub.doc = { ...snapshot([]), plans: [], projects: [] } as unknown as Snapshot;
  await m.app.start(null);
  await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());
  m.app.setDailyPrefs({ mode: 'day', metrics: ['created'], ...prefs });
  m.app.setView('today');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(DailyTile, { target: root, props: { app: m.app } });
  flushSync();
  const press = async (what: string): Promise<void> => {
    root.querySelector<HTMLButtonElement>(`[${what}]`)!.click();
    await tick();
    flushSync();
  };
  return { app: m.app, root, press, link: () => root.querySelector<HTMLButtonElement>('[data-daily-stats]') };
}

describe('the tile Today and the statistics', () => {
  it('has no link without an engine that counts a period', async () => {
    const t = await tile({}, []);
    expect(t.link()).toBeNull();
  });

  it('opens the statistics with the period it shows, turned as it is turned', async () => {
    const t = await tile({ mode: 'week' }, ['activity']);
    expect(t.link()?.getAttribute('data-hint')).toBeTruthy();
    await t.press('data-turn="prev"');
    await t.press('data-daily-stats');
    expect(t.app.view).toBe('stats');
    expect(t.app.statsActivity.mode).toBe('week');
    // a day inside the week before: the section shows the 9th to the 15th
    expect(t.app.statsActivityAnchor).toBe('2026-11-14');
    expect(t.app.activityShown).toBe(1);
  });

  it('hands on the period of today as one that follows today, and named days as they are', async () => {
    const today = await tile({ mode: 'month' }, ['activity']);
    await today.press('data-daily-stats');
    expect([today.app.statsActivity.mode, today.app.statsActivityAnchor]).toEqual(['month', null]);
    if (mounted) void unmount(mounted);
    mounted = undefined;
    today.app.stop();
    document.body.replaceChildren();

    const named = await tile({ mode: 'custom', from: '2026-11-03', to: '2026-11-07' }, ['activity']);
    await named.press('data-daily-stats');
    expect(named.app.statsActivity).toMatchObject({ mode: 'custom', from: '2026-11-03', to: '2026-11-07' });
    expect(named.app.statsActivityAnchor).toBeNull();
  });
});
