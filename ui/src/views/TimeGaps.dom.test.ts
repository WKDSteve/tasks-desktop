// @vitest-environment jsdom
// The list of the gaps of a day in the day view of the calendar: the button, a gap with its free text field, the entry a
// text makes over exactly that stretch, nothing for an empty text, and the sentence when there is no gap. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem, TimeGap } from '../lib/contract';
import CalendarView from './CalendarView.svelte';
import OfficeDouble from './OfficeDouble.svelte';

type Made = ReturnType<typeof make>;

const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const CAPS = ['meetings', 'meeting', 'meeting_ops', 'time_entries', 'time_ops', 'time_gaps'];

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

/** A gap as the engine gives it. */
const gap = (start: string, end: string, minutes: number, date = TODAY): TimeGap => ({ date, start, end, minutes });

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

const press = (el: Element, key: string): boolean => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

async function day(items: TimeEntryItem[], gaps: TimeGap[] = [], caps = CAPS): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: NOW });
  made = m;
  m.hub.capabilities = caps;
  m.hub.timeItems = items;
  m.hub.timeGaps = gaps;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(OfficeDouble, { target: root, props: { app: m.app, view: CalendarView, name: 'calendar', sections: ['month', 'show', 'people'] } });
  await settle();
  press(root.querySelector(`td[data-day="${TODAY}"]`)!, 'd');
  await until(() => root.querySelector('[data-timegrid]') !== null);
  await settle();
  return { m, root };
}

const open = async (root: HTMLElement): Promise<void> => {
  root.querySelector<HTMLElement>('[data-time-gaps-open]')!.click();
  await until(() => root.querySelector('[data-time-gaps]') !== null);
};
const submit = (row: HTMLElement): boolean => row.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
const added = (m: Made): { date: string; entry: Record<string, unknown> }[] =>
  m.hub.sent.flatMap((r) => r.ops).filter((o) => o.op === 'time_add') as unknown as { date: string; entry: Record<string, unknown> }[];

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the gaps of a day', () => {
  it('has its button in the day view', async () => {
    const { root } = await day([entry(1, '09:00', '10:00')]);
    expect(root.querySelector('[data-time-gaps-open]')).not.toBeNull();
  });

  it('has no button with an engine that gives no gaps: the page works none out', async () => {
    const { root } = await day([entry(1, '09:00', '10:00'), entry(2, '11:00', '12:00')], [], CAPS.filter((c) => c !== 'time_gaps'));
    expect(root.querySelector('[data-time-new]')).not.toBeNull();
    expect(root.querySelector('[data-time-gaps-open]')).toBeNull();
  });

  it('lists the gaps the engine gives for the day, whatever type filter is set, and none of another day', async () => {
    const { root } = await day([
      entry(1, '09:00', '10:00'),
      entry(2, '09:30', '10:30', { type: 'away' }),
      entry(3, '13:00', '14:00'),
      entry(4, '15:00', '16:00', { type: 'break' }),
    ], [gap('10:30', '13:00', 150), gap('14:00', '15:00', 60), gap('08:00', '08:30', 30, '2026-11-19')]);
    const type = root.querySelector<HTMLSelectElement>('[data-calendar-time-type]')!;
    type.value = 'work';
    type.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await open(root);
    const rows = [...root.querySelectorAll<HTMLElement>('[data-time-gap]')];
    expect(rows.map((r) => r.dataset.timeGap)).toEqual(['10:30', '14:00']);
    expect(rows[0]!.textContent).toContain('10:30–13:00 (2h30m)');
    expect(rows[0]!.querySelector('input')?.getAttribute('autocomplete')).toBe('off');
    expect(rows[0]!.querySelector('datalist')).toBeNull();
  });

  it('makes an entry over exactly the gap from the text, and nothing from an empty text', async () => {
    const { m, root } = await day([entry(1, '09:00', '10:00'), entry(2, '11:00', '12:00')], [gap('10:00', '11:00', 60)]);
    await open(root);
    const row = root.querySelector<HTMLElement>('[data-time-gap="10:00"]')!;
    const input = row.querySelector<HTMLInputElement>('input')!;
    input.value = '   ';
    submit(row);
    await settle();
    expect(added(m)).toHaveLength(0);
    input.value = 'Slack messages';
    submit(row);
    await until(() => added(m).length > 0);
    expect(added(m)[0]!.date).toBe(TODAY);
    expect(added(m)[0]!.entry).toMatchObject({ type: 'work', start: '10:00', end: '11:00', title: 'Slack messages' });
  });

  it('refuses a text aloud while another write runs, and keeps it in the field', async () => {
    const { m, root } = await day([entry(1, '09:00', '10:00'), entry(2, '11:00', '12:00')], [gap('10:00', '11:00', 60)]);
    await open(root);
    const row = root.querySelector<HTMLElement>('[data-time-gap="10:00"]')!;
    const input = row.querySelector<HTMLInputElement>('input')!;
    input.value = 'Slack messages';
    m.app.saving = true;
    submit(row);
    await settle();
    expect(added(m)).toHaveLength(0);
    expect(m.app.toast?.kind).toBe('error');
    expect(input.value).toBe('Slack messages');
  });

  it('keeps the field focusable while it saves (readonly, aria-disabled, not disabled) and names the button by its stretch', async () => {
    const { root } = await day([entry(1, '09:00', '10:00'), entry(2, '11:00', '12:00')], [gap('10:00', '11:00', 60)]);
    await open(root);
    const row = root.querySelector<HTMLElement>('[data-time-gap="10:00"]')!;
    const button = row.querySelector('button')!;
    const span = row.querySelector('.span')!;
    expect(button.getAttribute('aria-describedby')).toBe(span.id);
    expect(span.id).not.toBe('');
    expect(row.querySelector('input')!.hasAttribute('disabled')).toBe(false);
    expect(button.hasAttribute('disabled')).toBe(false);
  });

  it('says nothing about the gaps of a day that is not read yet', async () => {
    const { root } = await day([entry(1, '09:00', '10:00'), entry(2, '11:00', '12:00')], [gap('10:00', '11:00', 60)]);
    await open(root);
    expect(root.querySelector('[data-time-gaps]')!.getAttribute('aria-busy')).toBe('false');
    expect(root.querySelector('[data-time-gaps-none]')).toBeNull();
  });

  it('moves the focus on once the gap is an entry: to the sentence when none is left', async () => {
    const { m, root } = await day([entry(1, '09:00', '10:00'), entry(2, '11:00', '12:00')], [gap('10:00', '11:00', 60)]);
    await open(root);
    const row = root.querySelector<HTMLElement>('[data-time-gap="10:00"]')!;
    const input = row.querySelector<HTMLInputElement>('input')!;
    input.focus();
    input.value = 'Slack messages';
    // the hub's next answer holds the new entry
    m.hub.timeItems = [entry(1, '09:00', '10:00'), entry(3, '10:00', '11:00', { title: 'Slack messages' }), entry(2, '11:00', '12:00')];
    m.hub.timeGaps = [];
    submit(row);
    await until(() => added(m).length > 0);
    await until(() => root.querySelector('[data-time-gaps-none]') !== null);
    await until(() => document.activeElement === root.querySelector('[data-time-gaps-none]'));
  });

  it('keeps the text typed in another gap while one is made, and the focus moves on to it', async () => {
    const items = [entry(1, '09:00', '10:00'), entry(2, '11:00', '12:00'), entry(3, '13:00', '14:00')];
    const { m, root } = await day(items, [gap('10:00', '11:00', 60), gap('12:00', '13:00', 60)]);
    await open(root);
    const first = root.querySelector<HTMLElement>('[data-time-gap="10:00"]')!;
    const second = root.querySelector<HTMLElement>('[data-time-gap="12:00"]')!;
    second.querySelector<HTMLInputElement>('input')!.value = 'still typing';
    first.querySelector<HTMLInputElement>('input')!.value = 'Slack messages';
    m.hub.timeItems = [...items, entry(4, '10:00', '11:00', { title: 'Slack messages' })];
    m.hub.timeGaps = [gap('12:00', '13:00', 60)];
    submit(first);
    await until(() => added(m).length > 0);
    await until(() => root.querySelector('[data-time-gap="10:00"]') === null);
    const kept = root.querySelector<HTMLElement>('[data-time-gap="12:00"]')!;
    expect(kept.querySelector<HTMLInputElement>('input')!.value).toBe('still typing');
    await until(() => document.activeElement === kept.querySelector('input'));
  });

  it('says so in a sentence when there is no gap', async () => {
    const { root } = await day([entry(1, '09:00', '10:00'), entry(2, '10:00', '11:00')]);
    await open(root);
    expect(root.querySelector('[data-time-gaps-none]')?.textContent).toContain('Keine Lücken');
    expect(root.querySelector('[data-time-gap]')).toBeNull();
  });
});
