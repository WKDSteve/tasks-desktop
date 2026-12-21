// @vitest-environment jsdom
// "Join the one before" and "up to the next one" in the form of a calendar entry (Stefan's wish of 2026-12-16): the
// beginning at the end of the entry before, the end at the beginning of the next one, with no minute between. The
// neighbours are the entries the page hands the form (the calendar's), or the day the form asks for when it got none.
// A button with no neighbour is `aria-disabled` and a click does nothing; the reason is its hint. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem } from '../lib/contract';
import { task } from '../lib/fixtures';
import { emptyForm, formOf } from '../lib/timeEntries';
import TimeEntryDialog from './TimeEntryDialog.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

const DAY = '2026-11-24';

function entry(n: number, start: string, end: string, more: Partial<TimeEntryItem> = {}): TimeEntryItem {
  return {
    id: `pub/${DAY}#${n}`,
    day: `pub/${DAY}`,
    area: 'pub',
    date: DAY,
    all_day: false,
    start,
    end,
    minutes: 30,
    type: 'work',
    title: `Case ${n}`,
    tags: [],
    edited: false,
    etag: 'sha256:0123456789abcdef',
    ...more,
  } as TimeEntryItem;
}
const ITEMS = [entry(1, '10:00', '10:30'), entry(2, '12:00', '12:30')];

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

/** The form of a new entry from `start` to `end` on DAY; `handed`: the calendar hands its entries over, else the form asks. */
async function form(start: string, end: string, handed: boolean, items: TimeEntryItem[] = ITEMS, editing: TimeEntryItem | null = null): Promise<HTMLElement> {
  made = make({ token: 't', now: new Date('2026-11-24T16:00:00').getTime() });
  made.hub.capabilities = ['time_entries', 'time_ops', 'time_open_entries'];
  made.hub.doc = snapshot([task('pub/a')]);
  made.hub.timeItems = items;
  await made.app.start(null);
  const near = handed ? { days: [DAY], items } : null;
  made.app.openTimeEntry(editing !== null ? formOf(editing) : emptyForm('pub', DAY, start, end), editing, near);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(TimeEntryDialog, { target: root, props: { app: made.app } });
  await settle();
  return root;
}

const field = (root: HTMLElement, name: string): string => root.querySelector<HTMLInputElement>(`[data-time-${name}]`)!.value;
const button = (root: HTMLElement, name: string): HTMLButtonElement => root.querySelector<HTMLButtonElement>(`[data-time-${name}]`)!;
const press = (root: HTMLElement, name: string): void => {
  button(root, name).click();
  flushSync();
};

describe('join the one before and up to the next one', () => {
  it('sets the beginning to the end of the entry before and the end to the beginning of the next, with the entries handed over', async () => {
    const root = await form('11:00', '11:30', true);
    expect(made!.hub.timeQueries).toHaveLength(0);
    press(root, 'start-prev');
    expect(field(root, 'start')).toBe('10:30');
    // the length is kept like for a typed beginning: 11:00-11:30 was 30 min
    expect(field(root, 'end')).toBe('11:00');
    press(root, 'end-next');
    expect(field(root, 'end')).toBe('12:00');
    expect(field(root, 'start')).toBe('10:30');
  });

  it('asks for its day once when it was handed nothing', async () => {
    const root = await form('11:00', '11:30', false);
    expect(made!.hub.timeQueries).toEqual([{ since: DAY, until: DAY }]);
    press(root, 'end-next');
    expect(field(root, 'end')).toBe('12:00');
  });

  it('is aria-disabled without a neighbour, says why in its hint, and a click changes nothing', async () => {
    const root = await form('09:00', '09:30', true);
    const prev = button(root, 'start-prev');
    expect(prev.getAttribute('aria-disabled')).toBe('true');
    expect(prev.hasAttribute('disabled')).toBe(false);
    expect(prev.getAttribute('data-hint')).toBeTruthy();
    press(root, 'start-prev');
    expect(field(root, 'start')).toBe('09:00');
    expect(field(root, 'end')).toBe('09:30');
    // there is a next one: that button is live
    expect(button(root, 'end-next').getAttribute('aria-disabled')).toBeNull();
  });

  it('has no entry after the last one', async () => {
    const root = await form('13:00', '13:30', true);
    expect(button(root, 'end-next').getAttribute('aria-disabled')).toBe('true');
    press(root, 'end-next');
    expect(field(root, 'end')).toBe('13:30');
  });

  it('does not join across an entry: a beginning inside one has no entry before', async () => {
    const root = await form('10:15', '10:45', true);
    const prev = button(root, 'start-prev');
    expect(prev.getAttribute('aria-disabled')).toBe('true');
    expect(prev.getAttribute('data-hint')).toMatch(/inside|in einem Eintrag/);
    press(root, 'start-prev');
    expect(field(root, 'start')).toBe('10:15');
  });

  it('does not count the entry being edited as its own neighbour', async () => {
    const root = await form('', '', true, ITEMS, ITEMS[0]!);
    // 10:00-10:30 is the first of the day: nothing before it, the next is 12:00
    expect(button(root, 'start-prev').getAttribute('aria-disabled')).toBe('true');
    press(root, 'end-next');
    expect(field(root, 'end')).toBe('12:00');
  });

  it('cannot join an open entry before it', async () => {
    const root = await form('11:00', '11:30', true, [entry(1, '10:00', '10:30', { open: true, end: undefined, minutes: 30 }), entry(2, '12:00', '12:30')]);
    expect(button(root, 'start-prev').getAttribute('aria-disabled')).toBe('true');
    expect(button(root, 'start-prev').getAttribute('data-hint')).toMatch(/open|offen/);
  });

  it('has no entry to run up to from a beginning inside an entry, and says so', async () => {
    const root = await form('10:15', '10:45', true);
    const next = button(root, 'end-next');
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(next.getAttribute('data-hint')).toMatch(/inside|in einem Eintrag/);
    press(root, 'end-next');
    expect(field(root, 'end')).toBe('10:45');
  });

  it('treats a beginning exactly on the beginning of an entry as inside it, for both buttons', async () => {
    const root = await form('12:00', '12:15', true);
    expect(button(root, 'start-prev').getAttribute('aria-disabled')).toBe('true');
    expect(button(root, 'end-next').getAttribute('aria-disabled')).toBe('true');
  });

  it('does not join after an open entry that began before the beginning', async () => {
    const root = await form('12:00', '12:30', true, [entry(1, '09:00', undefined as unknown as string, { open: true, minutes: 1 }), entry(2, '10:00', '11:00')]);
    expect(button(root, 'start-prev').getAttribute('aria-disabled')).toBe('true');
    expect(button(root, 'start-prev').getAttribute('data-hint')).toMatch(/open|offen/);
  });

  it('ends at the next entry whichever of the two buttons is pressed first', async () => {
    // 11:00-12:00 between 10:00-10:30 and 12:00-12:30
    const first = await form('11:00', '12:00', true);
    press(first, 'end-next');
    press(first, 'start-prev');
    expect([field(first, 'start'), field(first, 'end')]).toEqual(['10:30', '12:00']);
    void unmount(mounted!);
    mounted = undefined;
    made?.app.stop();
    document.body.replaceChildren();
    const second = await form('11:00', '12:00', true);
    press(second, 'start-prev');
    press(second, 'end-next');
    expect([field(second, 'start'), field(second, 'end')]).toEqual(['10:30', '12:00']);
  });

  it('has no neighbour while the beginning is not a time', async () => {
    const root = await form('', '', true);
    expect(button(root, 'start-prev').getAttribute('aria-disabled')).toBe('true');
    expect(button(root, 'end-next').getAttribute('aria-disabled')).toBe('true');
    expect(button(root, 'end-next').getAttribute('data-hint')).toMatch(/beginning|Anfang/);
    press(root, 'end-next');
    expect(field(root, 'end')).toBe('');
  });

  it('says the day could not be read when the hub fails, not that it is being read', async () => {
    made = make({ token: 't', now: new Date('2026-11-24T16:00:00').getTime() });
    made.hub.capabilities = ['time_entries', 'time_ops', 'time_open_entries'];
    made.hub.doc = snapshot([task('pub/a')]);
    made.hub.timeEntries = async () => {
      throw new Error('hub gone');
    };
    await made.app.start(null);
    made.app.openTimeEntry(emptyForm('pub', DAY, '11:00', '11:30'), null, null);
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(TimeEntryDialog, { target: root, props: { app: made.app } });
    await settle();
    expect(button(root, 'end-next').getAttribute('data-hint')).toMatch(/could not|konnten nicht/);
  });

  it('is not offered for a day-long entry', async () => {
    const root = await form('09:00', '10:00', true);
    root.querySelector<HTMLInputElement>('[data-time-allday]')!.click();
    flushSync();
    expect(root.querySelector('[data-time-start-prev]')).toBeNull();
    expect(root.querySelector('[data-time-end-next]')).toBeNull();
  });
});

describe('the type of an entry the engine does not know', () => {
  const type = (root: HTMLElement): HTMLSelectElement => root.querySelector<HTMLSelectElement>('[data-time-type]')!;

  it('is named in the form and stays the chosen one', async () => {
    const strange = entry(1, '10:00', '10:30', { type: 'flex_time' });
    const root = await form('', '', true, [strange], strange);
    expect(type(root).value).toBe('flex_time');
    expect(type(root).selectedOptions[0]?.textContent).toBe('Unbekannt: flex_time');
  });

  it('is no choice for an entry of a known type', async () => {
    const root = await form('', '', true, ITEMS, ITEMS[0]!);
    expect(type(root).value).toBe('work');
    expect([...type(root).options].some((o) => o.textContent?.startsWith('Unbekannt'))).toBe(false);
  });
});
