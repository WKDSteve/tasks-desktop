// @vitest-environment jsdom
// The view Worktime and the categories of the engine in a DOM: the total counts the types that count as work time (a
// meeting, not the lunch break), the sums per category stand under it, and a day of PTO or vacation is an absence like
// the older `absence`. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem, TimeStatsPeriod } from '../lib/contract';
import WorktimeView from './WorktimeView.svelte';

type Made = ReturnType<typeof make>;

/** Friday 2026-11-20, 10:00 on the wall of this machine. */
const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const CAPS = ['time_entries', 'time_ops', 'time_stats'];

const DAYS: Array<[string, Partial<TimeStatsPeriod>]> = [
  ['2026-11-19', { work: 120, by_type: [{ type: 'meeting', minutes: 60, days: 0, count: 1 }, { type: 'customer_call', minutes: 60, days: 0, count: 1 }, { type: 'lunch_break', minutes: 30, days: 0, count: 1 }] }],
  ['2026-11-23', { work: 0, by_type: [{ type: 'pto', minutes: 0, days: 1, count: 1 }], all_day: [{ id: 'Zeit/2026-11-23#1', area: 'Zeit', type: 'pto', title: '' }] }],
];

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
  }
}
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i += 1) await settle();
  expect(ok()).toBe(true);
}

async function show(caps: string[] = CAPS, prefs = new Map<string, string>(), now = NOW, items: TimeEntryItem[] = [], open = false): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now, prefs });
  made = m;
  m.hub.capabilities = caps;
  m.hub.statsDays = new Map(DAYS);
  m.hub.statsRest = {
    totals: [
      { type: 'meeting', minutes: 60, days: 0, count: 1 },
      { type: 'customer_call', minutes: 60, days: 0, count: 1 },
      { type: 'lunch_break', minutes: 30, days: 0, count: 1 },
      { type: 'pto', minutes: 0, days: 1, count: 1 },
    ],
    by_category: [
      { category: 'work_time', minutes: 120, days: 0, count: 2 },
      { category: 'break', minutes: 30, days: 0, count: 1 },
      { category: 'absence', minutes: 0, days: 1, count: 1 },
    ],
  };
  m.hub.timeItems = items;
  m.hub.timeSums = [{ date: TODAY, type: 'work', minutes: 75, days: 0, count: 1 }];
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(WorktimeView, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

const press = (el: Element, key: string): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const cell = (root: HTMLElement, day: string): HTMLElement => root.querySelector<HTMLElement>(`td[data-day="${day}"]`)!;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('Worktime: the categories', () => {
  it('counts the types that count as work, not the lunch break, and names the sums per category', async () => {
    const { root } = await show();
    expect(root.querySelector('[data-worktime-status]')?.textContent).toContain('Arbeit: 2:00 h');
    expect(root.querySelector('[data-worktime-categories]')?.textContent).toBe('Arbeitszeit: 2:00 h · Pausen: 0:30 h · Abwesenheit: 1 T.');
  });

  it('takes a day of PTO for an absence, named with its type', async () => {
    const { root } = await show();
    const away = cell(root, '2026-11-23');
    expect(away.classList.contains('away')).toBe(true);
    expect(away.getAttribute('aria-label')).toContain('PTO');
    expect(root.querySelector('[data-worktime-absent]')?.textContent).toBe('· Tage abwesend: 1');
  });
});
