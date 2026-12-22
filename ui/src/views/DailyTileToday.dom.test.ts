// @vitest-environment jsdom
// The way back to today in the tile Today: there only while the period shown does not hold today, back to the period of
// the same length, from days that were named to the day of today; after it the tile follows the day again, and the focus
// stays in the row of the buttons.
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
async function tile(prefs: Partial<DailyPrefs>) {
  const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime() });
  made = m;
  m.hub.doc = { ...snapshot([]), plans: [], projects: [] } as unknown as Snapshot;
  await m.app.start(null);
  await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());
  m.app.setDailyPrefs({ mode: 'day', metrics: ['created'], ...prefs });
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(DailyTile, { target: root, props: { app: m.app } });
  flushSync();
  const press = async (what: string): Promise<void> => {
    root.querySelector<HTMLButtonElement>(`[${what}]`)!.click();
    await tick();
    flushSync();
  };
  return {
    app: m.app,
    root,
    press,
    range: () => root.querySelector('[data-range]')!.textContent,
    back: () => root.querySelector<HTMLButtonElement>('[data-today]'),
  };
}

describe('the way back to today', () => {
  it.each([
    ['day', '2026-11-21', '2026-11-20'],
    ['week', '2026-11-16 – 2026-11-22', '2026-11-09 – 2026-11-15'],
    ['month', '2026-11-01 – 2026-11-30', '2026-10-01 – 2026-10-31'],
  ] as const)('of a %s goes back to the one of today, and is there only while turned away', async (mode, now, before) => {
    const t = await tile({ mode });
    expect(t.back()).toBeNull();
    await t.press('data-turn="prev"');
    expect(t.range()).toBe(before);
    expect(t.back()!.getAttribute('aria-label')).toBe('Zurück zu heute');
    // it stands before the arrows
    expect(t.back()!.nextElementSibling?.getAttribute('data-turn')).toBe('prev');
    await t.press('data-turn="prev"');
    t.back()!.focus();
    await t.press('data-today');
    expect([t.range(), t.back(), t.app.dailyPrefs.mode]).toEqual([now, null, mode]);
    expect(document.activeElement?.getAttribute('data-turn')).toBe('prev');
  });

  it('follows the day again over midnight, after the button as after the arrow', async () => {
    const t = await tile({});
    await t.press('data-turn="prev"');
    await t.press('data-today');
    t.app.today = '2026-11-22';
    flushSync();
    expect([t.range(), t.back()]).toEqual(['2026-11-22', null]);
    await t.press('data-turn="prev"');
    await t.press('data-turn="next"');
    t.app.today = '2026-11-23';
    flushSync();
    expect([t.range(), t.back()]).toEqual(['2026-11-23', null]);
  });

  it('is there for a period that lies after today too', async () => {
    const t = await tile({ mode: 'custom', from: '2026-12-01', to: '2026-12-05' });
    expect(t.back()).not.toBeNull();
  });

  it('from days that were named goes to the day of today and keeps them', async () => {
    const t = await tile({ mode: 'custom', from: '2026-01-01', to: '2026-01-31' });
    expect(t.back()).not.toBeNull();
    await t.press('data-today');
    expect([t.range(), t.back()]).toEqual(['2026-11-21', null]);
    expect(t.app.dailyPrefs).toMatchObject({ mode: 'day', from: '2026-01-01', to: '2026-01-31' });
  });

  it('is not there for named days that hold today', async () => {
    const t = await tile({ mode: 'custom', from: '2026-11-01', to: '2026-11-21' });
    expect(t.back()).toBeNull();
  });
});
