// @vitest-environment jsdom
// Imported calendar entries a hand-made one covers (engine `counted`, `covered`), in the hour grid of the calendar: a
// covered one is hatched and says what covers it, a partly covered one says how much of it counts, and the sum of the
// day is the engine's, not the minutes of the blocks added up. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem, TimeSum } from '../lib/contract';
import CalendarView from './CalendarView.svelte';

type Made = ReturnType<typeof make>;

/** Friday 2026-11-20, 10:00 on the wall of this machine. */
const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const CAPS = ['meetings', 'meeting', 'meeting_ops', 'time_entries', 'time_ops'];

function entry(n: number, start: string, end: string, more: Partial<TimeEntryItem>): TimeEntryItem {
  return {
    id: `Zeit/${TODAY}#${n}`,
    day: `Zeit/${TODAY}`,
    area: 'Zeit',
    date: TODAY,
    all_day: false,
    start,
    end,
    type: 'work',
    title: `Block ${n}`,
    tags: [],
    edited: false,
    etag: 'sha256:0123456789abcdef',
    ...more,
  } as TimeEntryItem;
}

const ITEMS = [
  entry(1, '09:00', '12:00', { minutes: 180, counted: 180, title: 'Review' }),
  entry(2, '10:00', '11:00', { minutes: 60, counted: 0, covered: true, source: 'casedesk', key: 'k2' }),
  entry(3, '11:30', '13:00', { minutes: 90, counted: 60, source: 'casedesk', key: 'k3' }),
];
/** As the engine counted: 3 h by hand and the hour of the third after noon; never the 5:30 of the blocks. */
const SUMS: TimeSum[] = [{ date: TODAY, type: 'work', minutes: 240, days: 0, count: 3 }];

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

async function week(): Promise<HTMLElement> {
  const m = make({ token: 't', now: NOW });
  made = m;
  m.hub.capabilities = CAPS;
  m.hub.timeItems = ITEMS;
  m.hub.timeSums = SUMS;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(CalendarView, { target: root, props: { app: m.app } });
  await settle();
  root.querySelector(`td[data-day="${TODAY}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true }));
  await until(() => root.querySelector('[data-timegrid]') !== null);
  await settle();
  return root;
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const block = (root: HTMLElement, n: number): HTMLElement => root.querySelector<HTMLElement>(`.entry[data-time-entry="Zeit/${TODAY}#${n}"]`)!;

describe('covered imported time in the hour grid', () => {
  it('hatches a covered import and names the hand-made entry over it', async () => {
    const root = await week();
    const covered = block(root, 2);
    expect(covered.classList.contains('covered')).toBe(true);
    expect(covered.dataset.covered).toBe('');
    expect(covered.getAttribute('aria-label')).toContain('überdeckt von 09:00–12:00 Review: zählt keine Minute');
    // one tooltip, not two: the hint says what the title of the other blocks says
    expect(covered.dataset.hint).toBe(covered.getAttribute('aria-label'));
    expect(covered.hasAttribute('title')).toBe(false);
    // the hatching says that nothing counts; its text keeps the length of the file
    expect(covered.querySelector('[data-span]')?.textContent).toBe('10:00 1:00');
  });

  it('says how much of a partly covered import counts, and leaves the hand-made one as it is', async () => {
    const root = await week();
    const part = block(root, 3);
    expect(part.classList.contains('partial')).toBe(true);
    expect(part.classList.contains('covered')).toBe(false);
    expect(part.getAttribute('aria-label')).toContain('zählt 1:00 von 1:30 h, darüber liegt 09:00–12:00 Review');
    // in the block itself what counts and the whole, as the engine gave them
    expect(part.querySelector('[data-span]')?.textContent).toBe('11:30 1:00/1:30');
    const hand = block(root, 1);
    expect(hand.querySelector('[data-span]')?.textContent).toBe('09:00 3:00');
    expect(hand.classList.contains('covered') || hand.classList.contains('partial')).toBe(false);
    expect(hand.dataset.hint).toBeUndefined();
    expect(hand.title).toBe(hand.getAttribute('aria-label'));
  });

  it('names the sum of the day the engine counted', async () => {
    const root = await week();
    expect(root.querySelector(`[data-time-sums="${TODAY}"]`)?.textContent).toBe('Arbeitszeit: 4:00 h');
  });
});
