// @vitest-environment jsdom
// The layer "time" of the calendar (calendar entries that are no meetings, capability `time_entries`), in a DOM: the
// timed entries in a lane of the hour grid beside the meetings, the day-long ones above, the engine's sums under the name
// of the day, the switch and the type filter, the month with a chip and the work of the day, a click that opens the form,
// and nothing of it without the capability. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem, TimeSum } from '../lib/contract';
import CalendarView from './CalendarView.svelte';
import OfficeDouble from './OfficeDouble.svelte';
import OptionsCalendar from './OptionsCalendar.svelte';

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
  entry(1, null, null, { type: 'absence', reason: 'vacation', title: '' }),
  entry(2, '09:00', '10:00', { tags: ['sap-1'] }),
  entry(3, '09:30', '10:30', { type: 'away', title: '' }),
  entry(4, '13:00', '14:00', { source: 'casedesk', edited: true }),
];
const SUMS: TimeSum[] = [
  { date: TODAY, type: 'work', minutes: 120, days: 0, count: 2 },
  { date: TODAY, type: 'away', minutes: 60, days: 0, count: 1 },
  { date: TODAY, type: 'absence', minutes: 0, days: 1, count: 1 },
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

async function show(caps: string[] = CAPS, items: TimeEntryItem[] = ITEMS, prefs = new Map<string, string>()): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: NOW, prefs });
  made = m;
  m.hub.capabilities = caps;
  m.hub.timeItems = items;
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

describe('the layer time in the hour grid', () => {
  it('puts the timed entries in a lane, overlapping ones side by side, and the day-long one above', async () => {
    const { root } = await week();
    const col = root.querySelector<HTMLElement>(`[data-col="${TODAY}"]`)!;
    // two entries side by side: room for both in a narrow column
    expect(col.style.getPropertyValue('--lane')).toBe('min(50%, max(30%, 52px))');
    const lane = [...col.querySelectorAll<HTMLElement>('.entry[data-time-entry]')];
    expect(lane.map((e) => e.dataset.timeEntry)).toEqual([`Zeit/${TODAY}#2`, `Zeit/${TODAY}#3`, `Zeit/${TODAY}#4`]);
    // 09:00-10:00 and 09:30-10:30 overlap: two columns of the lane
    expect(lane[0]!.style.width).toContain('/ 2');
    expect(lane[1]!.classList.contains('faint')).toBe(true);
    expect(lane[2]!.classList.contains('edited')).toBe(true);
    expect(lane[2]!.getAttribute('aria-label')).toContain('von Hand geändert');
    const bar = root.querySelector(`[data-allday="${TODAY}"]`)!;
    expect(bar.querySelector(`[data-time-entry="Zeit/${TODAY}#1"]`)?.textContent).toContain('Urlaub');
    // another day has no entries: no lane
    const other = root.querySelector<HTMLElement>('[data-col]:not([data-col="2026-11-20"])')!;
    expect(other.style.getPropertyValue('--lane')).toBe('0%');
  });

  it('says which entry has a note, in the grid, the bar above and the month', async () => {
    const items = [entry(1, null, null, { type: 'absence', reason: 'vacation', title: '', note: 'x' }), entry(2, '09:00', '10:00', { note: 'x' }), entry(4, '13:00', '14:00')];
    const { root } = await show(CAPS, items);
    const chip = cell(root, TODAY).querySelector(`[data-time-entry="Zeit/${TODAY}#1"]`)!;
    expect(chip.textContent).toMatch(/mit Notiz.*≡/s);
    press(cell(root, TODAY), 'w');
    await until(() => root.querySelector('.entry[data-time-entry]') !== null);
    const at = (n: number): HTMLElement => root.querySelector<HTMLElement>(`[data-timegrid] [data-time-entry="Zeit/${TODAY}#${n}"]`)!;
    expect(at(1).textContent).toMatch(/mit Notiz.*≡/s);
    expect(at(2).getAttribute('aria-label')).toContain('mit Notiz');
    expect(at(2).textContent).toContain('≡');
    expect(at(4).getAttribute('aria-label')).not.toContain('mit Notiz');
    expect(at(4).textContent).not.toContain('≡');
  });

  it('names the work of the day under its name in a week', async () => {
    const { root } = await week();
    expect(root.querySelector(`[data-time-sums="${TODAY}"]`)?.textContent).toBe('Arbeitszeit: 2:00 h');
  });

  it('opens the form of an entry on a click, with its fields', async () => {
    const { m, root } = await week();
    root.querySelector<HTMLElement>(`.entry[data-time-entry="Zeit/${TODAY}#2"]`)!.click();
    expect(m.app.timeDraft?.entry?.id).toBe(`Zeit/${TODAY}#2`);
    expect(m.app.timeDraft?.form).toMatchObject({ start: '09:00', end: '10:00', title: 'Case 2', tags: 'sap-1', type: 'work' });
  });

  it('hides the layer with the switch and keeps only a type with the filter', async () => {
    const { root } = await week();
    const type = root.querySelector<HTMLSelectElement>('[data-calendar-time-type]')!;
    type.value = 'away';
    type.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect([...root.querySelectorAll<HTMLElement>('.entry[data-time-entry]')].map((e) => e.dataset.timeEntry)).toEqual([
      `Zeit/${TODAY}#3`,
    ]);
    expect(root.querySelector(`[data-time-sums="${TODAY}"]`)).toBeNull();
    root.querySelector<HTMLInputElement>('[data-calendar-time]')!.click();
    await settle();
    expect(root.querySelectorAll('[data-time-entry]')).toHaveLength(0);
  });
});

describe('the layer time, kept per vault', () => {
  const KEY = 'tasks-desktop.calendar-time';
  const LEFT = { on: true, shown: false, type: 'away' };

  it('keeps the switch and the type for the next start', async () => {
    const { m, root } = await show();
    const type = root.querySelector<HTMLSelectElement>('[data-calendar-time-type]')!;
    type.value = 'away';
    type.dispatchEvent(new Event('change', { bubbles: true }));
    root.querySelector<HTMLInputElement>('[data-calendar-time]')!.click();
    await settle();
    expect(JSON.parse(m.prefs.get(KEY) ?? '[]')).toEqual([['main', LEFT]]);
    void unmount(mounted!);
    m.app.stop();
    document.body.replaceChildren();
    const again = await show(CAPS, ITEMS, new Map([[KEY, m.prefs.get(KEY)!]]));
    expect(again.root.querySelector<HTMLInputElement>('[data-calendar-time]')!.checked).toBe(false);
    expect(again.root.querySelector<HTMLSelectElement>('[data-calendar-time-type]')!.value).toBe('away');
    expect(again.root.querySelectorAll('[data-time-entry]')).toHaveLength(0);
    expect(again.m.hub.timeQueries).toHaveLength(0);
  });

  it('is as at first in another vault, and with a damaged memory', async () => {
    const other = await show(CAPS, ITEMS, new Map([[KEY, JSON.stringify([['work', LEFT], ['main', { on: 'no' }]])]]));
    expect(other.root.querySelector<HTMLInputElement>('[data-calendar-time]')!.checked).toBe(true);
    expect(other.root.querySelectorAll('[data-time-entry]').length).toBeGreaterThan(0);
  });

  it('switched off in the options: no bar, no entries, nothing read; on again at once', async () => {
    const { m, root } = await show(CAPS, ITEMS, new Map([[KEY, JSON.stringify([['main', { on: false, shown: true, type: '' }]])]]));
    expect(root.querySelector('[data-calendar-time], [data-time-new]')).toBeNull();
    expect(root.querySelectorAll('[data-time-entry]')).toHaveLength(0);
    expect(m.hub.timeQueries).toHaveLength(0);
    const options = document.createElement('div');
    document.body.append(options);
    const dialog = mount(OptionsCalendar, { target: options, props: { app: m.app } });
    await settle();
    const box = options.querySelector<HTMLInputElement>('[data-pref="calendar-time"]')!;
    expect(box.checked).toBe(false);
    box.click();
    await until(() => root.querySelector('[data-time-entry]') !== null);
    expect(root.querySelector('[data-calendar-time]')).not.toBeNull();
    void unmount(dialog);
  });

  it('a kept choice of all further training hides nothing where no study time is kept', async () => {
    const { root } = await show(CAPS, ITEMS, new Map([[KEY, JSON.stringify([['main', { on: true, shown: true, type: '+learning' }]])]]));
    expect(root.querySelector<HTMLSelectElement>('[data-calendar-time-type]')!.value).toBe('');
    expect(root.querySelectorAll('[data-time-entry]').length).toBeGreaterThan(0);
  });
});

describe('the layer time in the month', () => {
  it('shows a day-long entry as a chip and the work of the day', async () => {
    const { m, root } = await show();
    const chip = cell(root, TODAY).querySelector<HTMLElement>(`[data-time-entry="Zeit/${TODAY}#1"]`)!;
    expect(chip.textContent).toContain('Urlaub');
    expect(root.querySelector(`[data-time-sum="${TODAY}"]`)?.textContent).toBe('Arbeitszeit: 2:00 h');
    chip.click();
    expect(m.app.timeDraft?.entry?.id).toBe(`Zeit/${TODAY}#1`);
  });

  it('offers a new entry for the chosen day and the import', async () => {
    const { m, root } = await show();
    root.querySelector<HTMLButtonElement>('[data-time-new]')!.click();
    expect(m.app.timeDraft?.entry).toBeNull();
    expect(m.app.timeDraft?.form.date).toBe(TODAY);
    root.querySelector<HTMLButtonElement>('[data-time-import-open]')!.click();
    expect(m.app.timeImportOpen).toBe(true);
  });

  it('a new entry for today has its end open, with an engine that keeps one', async () => {
    const { m, root } = await show([...CAPS, 'time_open_entries']);
    root.querySelector<HTMLButtonElement>('[data-time-new]')!.click();
    expect(m.app.timeDraft?.form).toMatchObject({ date: TODAY, open: true });
  });

  it('shows nothing of the layer without the capability, and no writing without time_ops', async () => {
    const { m, root } = await show(['meetings', 'meeting']);
    expect(root.querySelector('[data-calendar-time]')).toBeNull();
    expect(root.querySelectorAll('[data-time-entry]')).toHaveLength(0);
    expect(m.hub.timeQueries).toHaveLength(0);
    if (mounted) void unmount(mounted);
    mounted = undefined;
    m.app.stop();
    document.body.replaceChildren();
    const read = await show(['time_entries']);
    expect(read.root.querySelector('[data-calendar-time]')).not.toBeNull();
    expect(read.root.querySelector('[data-time-new]')).toBeNull();
    expect(read.root.querySelector('[data-time-import-open]')).toBeNull();
  });
});

describe('an entry with attachments', () => {
  const assets: TimeEntryItem['assets'] = [1, 2].map((i) => ({ name: `shot-${i}.png`, kind: 'image', link: `Zeit/TIME/assets/a1/image/shot-${i}.png` }));

  it('is marked in the month, a screen reader hears how many', async () => {
    const { root } = await show(CAPS, [entry(1, null, null, { title: 'With', assets }), entry(2, null, null, { title: 'Without' })]);
    const chip = (n: number): HTMLElement => cell(root, TODAY).querySelector<HTMLElement>(`[data-time-entry="Zeit/${TODAY}#${n}"]`)!;
    await until(() => chip(1) !== null);
    expect(chip(1).querySelector('.sr-only')!.textContent).toContain(', 2 Anhänge:');
    expect(chip(1).querySelector('[aria-hidden="true"]')!.textContent).toBe('▤ 📎');
    expect(chip(2).textContent).not.toMatch(/📎|Anh/);
  });
});
