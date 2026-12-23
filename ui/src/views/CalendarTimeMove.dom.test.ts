// @vitest-environment jsdom
// Calendar entries move in the hour grid like meetings (Stefan's wish of 2026-12-14, "az im Kalender ziehen"): Shift
// with up or down moves by a step of the grid, with left or right by a day, Ctrl+Shift with up or down changes the
// length; each goes out as the write of the form (`time_set` on the version read, another day `time_add` and
// `time_remove`). Without `time_ops` nothing moves and there is no edge to pull. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { setCalendarGrid } from '../lib/calendarGrid.svelte';
import type { TimeEntryItem } from '../lib/contract';
import CalendarView from './CalendarView.svelte';

type Made = ReturnType<typeof make>;

const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const CAPS = ['meetings', 'meeting', 'meeting_ops', 'time_entries', 'time_ops'];
const ETAG = 'sha256:0123456789abcdef';

const ENTRY = {
  id: `Zeit/${TODAY}#1`,
  day: `Zeit/${TODAY}`,
  area: 'Zeit',
  date: TODAY,
  all_day: false,
  start: '09:00',
  end: '10:00',
  minutes: 60,
  type: 'work',
  title: 'Case m001',
  tags: ['sap-1'],
  edited: false,
  etag: ETAG,
} as TimeEntryItem;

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

const press = (el: Element, key: string, mods: KeyboardEventInit = {}): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));

async function week(caps: string[] = CAPS, item: TimeEntryItem = ENTRY, now = NOW): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now });
  made = m;
  m.hub.capabilities = caps;
  m.hub.timeItems = [item];
  m.hub.timeSums = [];
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(CalendarView, { target: root, props: { app: m.app } });
  await settle();
  press(root.querySelector(`td[data-day="${TODAY}"]`)!, 'w');
  await until(() => root.querySelector(`.entry[data-time-entry="${item.id}"]`) !== null);
  await settle();
  return { m, root };
}

const entryEl = (root: HTMLElement): HTMLElement => root.querySelector<HTMLElement>(`.entry[data-time-entry="${ENTRY.id}"]`)!;
const sent = (m: Made) => m.hub.sent.flatMap((r) => r.ops).filter((op) => String(op.op).startsWith('time_'));

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('an open entry in the week of the calendar', () => {
  it('is one line at its beginning on the right of the column, however long it runs, never in the row of whole days', async () => {
    const open = { ...ENTRY, start: '06:00', minutes: 240, open: true } as TimeEntryItem;
    delete open.end;
    const { m, root } = await week([...CAPS, 'time_open_entries'], open);
    const el = entryEl(root);
    // 06:00 at 0.8 px a minute; it runs since four hours
    expect([el.style.top, el.style.height]).toEqual(['288px', '24px']);
    expect(el.classList.contains('unended')).toBe(true);
    expect(el.dataset.running).toBe('');
    expect(el.getAttribute('aria-label')).toBe('Arbeitszeit · 06:00–Ende offen · Case m001 · läuft');
    expect(el.querySelector('[data-span]')!.textContent).toMatch(/^06:00.*4:00$/);
    // a part of the column of its own, at its right end: the lane of the ended entries is not opened for it
    const col = root.querySelector<HTMLElement>(`[data-col="${TODAY}"]`)!;
    expect(col.style.getPropertyValue('--open-lane')).toBe('30%');
    expect(col.style.getPropertyValue('--lane')).toBe('0%');
    expect(el.style.left).toBe('calc(100% - var(--foreign, 0%) - var(--open-lane) * 1)');
    expect(root.querySelector(`[data-allday="${TODAY}"] [data-time-entry]`)).toBeNull();
    expect(root.querySelector('[data-time-legend-open]')!.textContent).toContain('Ende offen');
    // a coarser grid: one of its steps
    setCalendarGrid(m.app, 'hour');
    await settle();
    expect(entryEl(root).style.height).toBe('32px');
  });

  it('on a day gone by stands at its beginning as well and names no length', async () => {
    const day = '2026-11-18';
    const gone = { ...ENTRY, id: `Zeit/${day}#1`, day: `Zeit/${day}`, date: day, minutes: 0, open: true } as TimeEntryItem;
    delete gone.end;
    const { root } = await week([...CAPS, 'time_open_entries'], gone);
    const el = root.querySelector<HTMLElement>(`.entry[data-time-entry="${gone.id}"]`)!;
    expect([el.style.top, el.style.height]).toEqual(['432px', '24px']);
    expect(el.dataset.running).toBeUndefined();
    expect(el.querySelector('[data-span]')!.textContent).toBe('09:00');
  });

  it('with an open beginning is one line that ends at its end, on the right, and says so', async () => {
    const ended = { ...ENTRY, end: '10:00', minutes: 0, open_start: true } as TimeEntryItem;
    delete ended.start;
    const { m, root } = await week([...CAPS, 'time_open_entries', 'time_open_start'], ended);
    const el = entryEl(root);
    // 10:00 is at 480 px; the line of 24 px stands above it
    expect([el.style.top, el.style.height]).toEqual(['456px', '24px']);
    expect(el.classList.contains('unended')).toBe(true);
    expect(el.dataset.running).toBeUndefined();
    expect(el.getAttribute('aria-label')).toBe('Arbeitszeit · Anfang offen–10:00 · Case m001');
    expect(el.querySelector('[data-span]')!.textContent).toBe('→10:00');
    expect(el.style.left).toBe('calc(100% - var(--foreign, 0%) - var(--open-lane) * 1)');
    expect(el.querySelector('[data-time-resize]')).toBeNull();
    expect(root.querySelector('[data-time-legend-open-start]')!.textContent).toContain('Anfang offen');
    setCalendarGrid(m.app, 'hour');
    await settle();
    // 10 h at 32 px an hour, one step high
    expect([entryEl(root).style.top, entryEl(root).style.height]).toEqual(['288px', '32px']);
  });

  it('an ended entry stays in its lane on the left; without the capability the legend names no open one', async () => {
    const { root } = await week();
    const col = root.querySelector<HTMLElement>(`[data-col="${TODAY}"]`)!;
    expect(col.style.getPropertyValue('--open-lane')).toBe('0%');
    expect([entryEl(root).style.left, entryEl(root).style.height]).toEqual(['calc(var(--lane) * 0)', '48px']);
    expect(entryEl(root).classList.contains('unended')).toBe(false);
    expect(root.querySelector('[data-time-legend]')).not.toBeNull();
    expect(root.querySelector('[data-time-legend-open]')).toBeNull();
  });
});

describe('a calendar entry moved in the hour grid', () => {
  it('Shift with down moves it by a quarter hour, on the version read', async () => {
    const { m, root } = await week();
    press(entryEl(root), 'ArrowDown', { shiftKey: true });
    await settle();
    expect(sent(m)).toEqual([{ op: 'time_set', id: ENTRY.id, patch: { start: '09:15', end: '10:15' }, if_match: ETAG }]);
    // the toast takes it back with the engine's inverse
    expect(m.app.toast?.undo).toEqual([{ op: 'time_set', id: ENTRY.id, patch: { start: '09:00', end: '10:00' }, if_match: 't-after' }]);
  });

  it('Ctrl+Shift with down makes it longer by a step of the grid chosen', async () => {
    const { m, root } = await week();
    setCalendarGrid(m.app, 'hour');
    await settle();
    press(entryEl(root), 'ArrowDown', { shiftKey: true, ctrlKey: true });
    await settle();
    expect(sent(m)).toEqual([{ op: 'time_set', id: ENTRY.id, patch: { start: '09:00', end: '11:00' }, if_match: ETAG }]);
  });

  it('Shift with right moves it to the next day: added there, taken from its day', async () => {
    const { m, root } = await week();
    press(entryEl(root), 'ArrowRight', { shiftKey: true });
    await settle();
    const ops = sent(m);
    expect(ops.map((op) => op.op)).toEqual(['time_add', 'time_remove']);
    expect(ops[0]).toMatchObject({ area: 'Zeit', date: '2026-11-21', entry: { start: '09:00', end: '10:00', title: 'Case m001' } });
    expect(ops[1]).toEqual({ op: 'time_remove', id: ENTRY.id, if_match: ETAG });
    // both ways back: the one added goes, the one removed comes again
    expect(m.app.toast?.undo?.map((op) => op.op).toSorted()).toEqual(['time_add', 'time_remove']);
  });

  it('moves an open entry late in the day: only its beginning counts, it stays open', async () => {
    // begun 18:30, it is 23:50 now: it runs for 5 h 20 min, which would not fit below 18:40 if its length held it
    const open = { ...ENTRY, start: '18:30', end: '23:50', minutes: 320, open: true } as TimeEntryItem;
    const { m, root } = await week([...CAPS, 'time_open_entries'], open, new Date('2026-11-20T23:50:00').getTime());
    press(entryEl(root), 'ArrowDown', { shiftKey: true });
    await settle();
    const ops = sent(m);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'time_set', id: ENTRY.id });
    expect(JSON.stringify(ops[0])).toContain('"start":"18:45"');
    expect(JSON.stringify(ops[0])).toContain('"open":true');
  });

  it('an open entry has no length to change: no edge to pull, and Ctrl+Shift with an arrow leaves it open', async () => {
    const open = { ...ENTRY, minutes: 60, open: true } as TimeEntryItem;
    delete open.end;
    const { m, root } = await week([...CAPS, 'time_open_entries'], open);
    expect(entryEl(root).querySelector('[data-time-resize]')).toBeNull();
    press(entryEl(root), 'ArrowDown', { shiftKey: true, ctrlKey: true });
    press(entryEl(root), 'ArrowUp', { shiftKey: true, ctrlKey: true });
    await settle();
    expect(sent(m)).toEqual([]);
  });

  it('a drag moves the beginning of an open entry and leaves it open; put back where it was it writes nothing', async () => {
    const open = { ...ENTRY, minutes: 60, open: true } as TimeEntryItem;
    delete open.end;
    const { m, root } = await week([...CAPS, 'time_open_entries'], open);
    const point = (type: string, y: number): boolean => entryEl(root).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 5, clientY: y }));
    // jsdom has no layout: no column under the pointer, so the entry stays in its own
    document.elementsFromPoint = () => [];
    point('pointerdown', 100);
    point('pointermove', 124);
    point('pointermove', 100);
    point('pointerup', 100);
    await settle();
    expect(sent(m)).toEqual([]);
    point('pointerdown', 100);
    // 24 px are half an hour at the zoom of the quarter hours; on its way it is one line high too
    point('pointermove', 124);
    await settle();
    expect([entryEl(root).style.top, entryEl(root).style.height]).toEqual(['456px', '24px']);
    point('pointerup', 124);
    await settle();
    expect(sent(m)).toEqual([{ op: 'time_set', id: ENTRY.id, patch: { start: '09:30', open: true }, if_match: ETAG }]);
  });

  it('a key and a drag move the end of an entry with an open beginning and leave its beginning open', async () => {
    const ended = { ...ENTRY, end: '10:00', minutes: 0, open_start: true } as TimeEntryItem;
    delete ended.start;
    const { m, root } = await week([...CAPS, 'time_open_entries', 'time_open_start'], ended);
    const point = (type: string, y: number): boolean => entryEl(root).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 5, clientY: y }));
    document.elementsFromPoint = () => [];
    point('pointerdown', 100);
    point('pointermove', 124);
    point('pointermove', 100);
    point('pointerup', 100);
    press(entryEl(root), 'ArrowDown', { shiftKey: true, ctrlKey: true });
    await settle();
    expect(sent(m)).toEqual([]);
    point('pointerdown', 100);
    point('pointermove', 124);
    await settle();
    expect([entryEl(root).style.top, entryEl(root).style.height]).toEqual(['480px', '24px']);
    point('pointerup', 124);
    await settle();
    expect(sent(m)).toEqual([{ op: 'time_set', id: ENTRY.id, patch: { end: '10:30', open_start: true }, if_match: ETAG }]);
    press(entryEl(root), 'ArrowRight', { shiftKey: true });
    await settle();
    expect(sent(m)[1]).toMatchObject({ op: 'time_add', date: '2026-11-21', entry: { end: '10:00', open_start: true } });
    expect(JSON.stringify(sent(m)[1])).not.toContain('"start"');
  });

  it('has an edge to pull; without time_ops neither the edge nor a key moves it', async () => {
    let { m, root } = await week();
    expect(entryEl(root).querySelector(`[data-time-resize="${ENTRY.id}"]`)).not.toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    m.app.stop();
    document.body.replaceChildren();
    ({ m, root } = await week(['meetings', 'meeting', 'meeting_ops', 'time_entries']));
    expect(entryEl(root).querySelector('[data-time-resize]')).toBeNull();
    press(entryEl(root), 'ArrowDown', { shiftKey: true });
    await settle();
    expect(sent(m)).toEqual([]);
  });
});

describe('the grid of the week while a write is on its way', () => {
  it('says so with aria-busy, so that a test or a reader of the screen waits for the end before it moves again', async () => {
    const { m, root } = await week();
    const grid = root.querySelector<HTMLElement>('[data-timegrid="week"]')!;
    expect(grid.getAttribute('aria-busy')).toBe('false');
    m.app.saving = true;
    await settle();
    expect(grid.getAttribute('aria-busy')).toBe('true');
    m.app.saving = false;
    await settle();
    expect(grid.getAttribute('aria-busy')).toBe('false');
  });
});
