// @vitest-environment jsdom
// The month of Worktime with imported entries a hand-made one covers (engine `counted`, `covered`): a covered one is
// hatched and names what covers it, a partly covered one says how much of it counts, in the same words as the hour grid.
// Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem } from '../lib/contract';
import WorktimeMonth from './WorktimeMonth.svelte';

const NOW = new Date('2026-11-20T10:00:00').getTime();
const DAY = '2026-11-20';
const DAYS = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);

function entry(n: number, start: string, end: string, more: Partial<TimeEntryItem>): TimeEntryItem {
  return {
    id: `Zeit/${DAY}#${n}`,
    day: `Zeit/${DAY}`,
    area: 'Zeit',
    date: DAY,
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

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function month(): Promise<HTMLElement> {
  const m = make({ token: 't', now: NOW });
  made = m;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(WorktimeMonth, { target: root, props: { app: m.app, days: DAYS, items: ITEMS, onday: () => undefined } });
  await tick();
  flushSync();
  return root;
}

const block = (root: HTMLElement, n: number): HTMLElement => root.querySelector<HTMLElement>(`[data-month-cell="${DAY}"] [data-time-entry="Zeit/${DAY}#${n}"]`)!;

describe('covered imported time in the month of Worktime', () => {
  it('hatches a covered import and names the hand-made entry over it', async () => {
    const root = await month();
    const covered = block(root, 2);
    expect(covered.classList.contains('covered')).toBe(true);
    expect(covered.dataset.covered).toBe('');
    expect(covered.dataset.hint).toBe('Arbeitszeit · 10:00–11:00 · Block 2 · überdeckt von 09:00–12:00 Review: zählt keine Minute');
    expect(covered.getAttribute('aria-label')).toContain('überdeckt von 09:00–12:00 Review');
  });

  it('says how much of a partly covered import counts, and leaves the hand-made one as it is', async () => {
    const root = await month();
    expect(block(root, 3).classList.contains('partial')).toBe(true);
    expect(block(root, 3).getAttribute('aria-label')).toContain('zählt 1:00 von 1:30 h, darüber liegt 09:00–12:00 Review');
    expect(block(root, 1).classList.contains('covered') || block(root, 1).classList.contains('partial')).toBe(false);
    expect(block(root, 1).dataset.hint).toBeUndefined();
  });
});
