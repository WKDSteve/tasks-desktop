// @vitest-environment jsdom
// The types of the calendar entries that are no meetings in the hour grid, in a DOM: the filter groups the types by the
// categories of the engine, one colour class per category, a mark that tells the types of a category apart, and the work
// of the day adds up the types that count as work time (the lunch break does not). Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem, TimeSum } from '../lib/contract';
import CalendarView from './CalendarView.svelte';
import OfficeDouble from './OfficeDouble.svelte';

type Made = ReturnType<typeof make>;

/** Friday 2026-11-20, 10:00 on the wall of this machine. */
const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const CAPS = ['meetings', 'meeting', 'meeting_ops', 'time_entries', 'time_ops'];

function entry(n: number, start: string | null, end: string | null, more: Partial<TimeEntryItem> = {}): TimeEntryItem {
  return {
    id: `Zeit/${TODAY}#${n}`,
    day: `Zeit/${TODAY}`,
    area: 'Zeit',
    date: TODAY,
    all_day: start === null,
    ...(start !== null ? { start, end } : {}),
    minutes: 60,
    type: 'work',
    title: `Case ${n}`,
    tags: [],
    edited: false,
    etag: 'sha256:0123456789abcdef',
    ...more,
  } as TimeEntryItem;
}

const ITEMS = [
  entry(1, null, null, { type: 'vacation', title: '' }),
  entry(2, '09:00', '10:00', { type: 'meeting' }),
  entry(3, '10:00', '11:00', { type: 'customer_call' }),
  entry(4, '12:00', '12:30', { type: 'lunch_break', title: '' }),
  entry(5, '13:00', '14:00', { type: 'work' }),
];
const SUMS: TimeSum[] = [
  { date: TODAY, type: 'work', minutes: 60, days: 0, count: 1 },
  { date: TODAY, type: 'meeting', minutes: 60, days: 0, count: 1 },
  { date: TODAY, type: 'customer_call', minutes: 60, days: 0, count: 1 },
  { date: TODAY, type: 'lunch_break', minutes: 30, days: 0, count: 1 },
  { date: TODAY, type: 'vacation', minutes: 0, days: 1, count: 1 },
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

async function show(caps: string[] = CAPS): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: NOW });
  made = m;
  m.hub.capabilities = caps;
  m.hub.timeItems = ITEMS;
  m.hub.timeSums = SUMS;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(OfficeDouble, { target: root, props: { app: m.app, view: CalendarView, name: 'calendar', sections: ['month', 'show', 'people'] } });
  await settle();
  return { m, root };
}

const press = (el: Element, key: string): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const cell = (root: HTMLElement, day: string): HTMLElement => root.querySelector<HTMLElement>(`td[data-day="${day}"]`)!;

async function week(caps: string[] = CAPS): Promise<{ m: Made; root: HTMLElement }> {
  const shown = await show(caps);
  press(cell(shown.root, TODAY), 'w');
  await until(() => shown.root.querySelector('[data-timegrid]') !== null);
  await settle();
  return shown;
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the types of the layer time', () => {
  it('groups the filter by the categories of the engine', async () => {
    const { root } = await week();
    const groups = [...root.querySelectorAll<HTMLOptGroupElement>('[data-calendar-time-type] optgroup')];
    expect(groups.map((g) => g.label)).toEqual(['Arbeitszeit', 'Pause', 'Abwesenheit', 'Sonstiges']);
    expect([...groups[0]!.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Arbeitszeit',
      'Meeting',
      'Remote-Kundencall',
      'Interner Call',
      'Online-Meeting',
      'Weiterbildung',
      'Online-Weiterbildung',
      'Administratives',
    ]);
    expect([...groups[1]!.querySelectorAll('option')].map((o) => o.value)).toEqual(['break', 'lunch_break']);
  });

  it('colours by category and marks the type', async () => {
    const { root } = await week();
    const block = (n: number): HTMLElement => root.querySelector<HTMLElement>(`.entry[data-time-entry="Zeit/${TODAY}#${n}"]`)!;
    for (const n of [2, 3, 5]) expect(block(n).classList.contains('tc-work_time')).toBe(true);
    expect(block(4).classList.contains('tc-break')).toBe(true);
    expect(block(2).textContent).toContain('M ');
    expect(block(3).textContent).toContain('K ');
    expect(block(4).textContent).toContain('L ');
    expect(block(5).textContent).not.toMatch(/^[A-Z] /);
    expect(root.querySelector(`[data-allday="${TODAY}"] [data-time-entry]`)?.classList.contains('tc-absence')).toBe(true);
  });

  it('adds up the work of the day over the types that count as work, not the lunch break', async () => {
    const { root } = await week();
    expect(root.querySelector(`[data-time-sums="${TODAY}"]`)?.textContent).toBe('Arbeitszeit: 3:00 h');
  });

  it('explains the marks in a legend', async () => {
    const { root } = await week();
    const legend = root.querySelector('[data-time-legend]')!;
    expect(legend.querySelector('[data-time-legend-type="customer_call"] .mark')?.textContent).toBe('K');
    const marks = [...legend.querySelectorAll('.mark')].map((x) => x.textContent);
    expect(new Set(marks).size).toBe(marks.length);
  });
});
