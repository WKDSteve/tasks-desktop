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

async function week(caps: string[] = CAPS): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: NOW });
  made = m;
  m.hub.capabilities = caps;
  m.hub.timeItems = [ENTRY];
  m.hub.timeSums = [];
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(CalendarView, { target: root, props: { app: m.app } });
  await settle();
  press(root.querySelector(`td[data-day="${TODAY}"]`)!, 'w');
  await until(() => root.querySelector(`.entry[data-time-entry="${ENTRY.id}"]`) !== null);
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
