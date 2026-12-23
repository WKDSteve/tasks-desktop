// @vitest-environment jsdom
// "End open" and "end now" in the form of a calendar entry. With the capability `time_open_entries` (way B, Stefan's
// decision of 2026-12-16) "end open" leaves the entry without an end (the field says "open", the request has
// `open: true`), a second press gives it an end again, and "end now" closes it. Without it (way A of 2026-12-14) an
// entry begun before its end is known is the beginning and one step of the grid, a plain range, said under the field;
// "end now" later sets the end to the minute of the click. "Start now" and "end now" are always there for a timed entry
// (Stefan's wish of 2026-12-16) and set only the time of their field. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { setCalendarGrid } from '../lib/calendarGrid.svelte';
import { task } from '../lib/fixtures';
import type { GridName } from '../lib/gridStep';
import { emptyForm } from '../lib/timeEntries';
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

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

afterEach(() => {
  vi.useRealTimers();
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

/** The form of a new entry on `date` from `start`, now being 2026-11-24 10:37 (local wall time). */
async function form(date: string, start: string, grid: GridName = 'quarter', open = false, now = new Date('2026-11-24T10:37:00').getTime()): Promise<HTMLElement> {
  made = make({ token: 't', now });
  made.hub.capabilities = ['time_entries', 'time_ops', ...(open ? ['time_open_entries', 'time_open_start'] : [])];
  made.hub.doc = snapshot([task('pub/a')]);
  await made.app.start(null);
  setCalendarGrid(made.app, grid);
  made.app.openTimeEntry(emptyForm('pub', date, start, '11:00'), null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(TimeEntryDialog, { target: root, props: { app: made.app } });
  await settle();
  return root;
}

const end = (root: HTMLElement): string => root.querySelector<HTMLInputElement>('[data-time-end]')!.value;
const click = (root: HTMLElement, sel: string): void => {
  root.querySelector<HTMLButtonElement>(sel)!.click();
  flushSync();
};

describe('end open with the engine that keeps it (way B)', () => {
  it('leaves the end out: the field says open, the request is open, a second press gives an end again', async () => {
    const root = await form('2026-11-24', '09:10', 'quarter', true);
    const button = root.querySelector('[data-time-end-open]')!;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    click(root, '[data-time-end-open]');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-time-end]')).toBeNull();
    expect(root.querySelector('[data-time-end-is-open]')?.textContent).toMatch(/open|offen/);
    expect(root.querySelector('[data-time-end-provisional]')?.textContent?.trim()).toBe('');
    expect(root.querySelector('[data-time-save]')?.hasAttribute('disabled')).toBe(false);
    root.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    const add = made!.hub.sent.flatMap((r) => r.ops).find((op) => op.op === 'time_add') as { entry: Record<string, unknown> } | undefined;
    expect(add?.entry).toEqual({ type: 'work', start: '09:10', open: true });
  });

  it('a second press gives the end back, end now closes it at the minute of now', async () => {
    let root = await form('2026-11-24', '09:10', 'quarter', true);
    click(root, '[data-time-end-open]');
    click(root, '[data-time-end-open]');
    expect(end(root)).toBe('11:00');
    void unmount(mounted!);
    made!.app.stop();
    root = await form('2026-11-24', '09:10', 'quarter', true);
    click(root, '[data-time-end-open]');
    click(root, '[data-time-end-now]');
    expect(end(root)).toBe('10:37');
    expect(root.querySelector('[data-time-end-open]')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('an open entry on a day gone by says that it counts nothing there; today and another day without open say nothing', async () => {
    const note = (root: HTMLElement): string => root.querySelector('[data-time-open-past]')?.textContent?.trim() ?? '';
    let root = await form('2026-11-23', '09:10', 'quarter', true);
    expect(note(root)).toBe('');
    click(root, '[data-time-end-open]');
    expect(note(root)).toMatch(/vorbei|over/);
    click(root, '[data-time-end-open]');
    expect(note(root)).toBe('');
    void unmount(mounted!);
    made!.app.stop();
    root = await form('2026-11-24', '09:10', 'quarter', true);
    click(root, '[data-time-end-open]');
    expect(note(root)).toBe('');
  });
});

describe('beginning open', () => {
  const pressed = (root: HTMLElement, sel: string): string | null => root.querySelector(sel)!.getAttribute('aria-pressed');

  it('leaves the beginning out and says what that means; start now closes it; an entry is open at one side only', async () => {
    const root = await form('2026-11-24', '09:10', 'quarter', true);
    const note = root.querySelector('[data-time-open-start-note]')!;
    click(root, '[data-time-end-open]');
    click(root, '[data-time-start-open]');
    expect([pressed(root, '[data-time-start-open]'), pressed(root, '[data-time-end-open]')]).toEqual(['true', 'false']);
    expect(root.querySelector('[data-time-start]')).toBeNull();
    expect(root.querySelector('[data-time-start-is-open]')).not.toBeNull();
    expect(note.textContent).not.toBe('');
    // no neighbour is looked for from a beginning that is none
    expect(root.querySelector('[data-time-start-prev]')!.getAttribute('aria-disabled')).toBe('true');
    click(root, '[data-time-end-open]');
    expect([pressed(root, '[data-time-start-open]'), pressed(root, '[data-time-end-open]')]).toEqual(['false', 'true']);
    click(root, '[data-time-start-open]');
    click(root, '[data-time-start-now]');
    expect(pressed(root, '[data-time-start-open]')).toBe('false');
    expect(root.querySelector<HTMLInputElement>('[data-time-start]')!.value).toBe('10:37');
    expect(note.textContent).toBe('');
    click(root, '[data-time-start-open]');
    root.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    const add = made!.hub.sent.flatMap((r) => r.ops).find((op) => op.op === 'time_add') as { entry: Record<string, unknown> } | undefined;
    expect(add?.entry).toEqual({ type: 'work', end: '11:00', open_start: true });
  });

  it('is not offered with an engine that does not keep it', async () => {
    const root = await form('2026-11-24', '09:10');
    expect(root.querySelector('[data-time-start-open]')).toBeNull();
  });
});

describe('end open and end now', () => {
  it('end open is the beginning and one step of the grid, and says so even when the end was that already', async () => {
    const root = await form('2026-11-24', '09:10');
    const note = root.querySelector('[data-time-end-provisional]')!;
    expect(note.textContent?.trim()).toBe('');
    click(root, '[data-time-end-open]');
    expect(end(root)).toBe('09:25');
    expect(note.textContent).toContain('09:25');
    expect(root.querySelector('[data-time-end-open]')!.hasAttribute('aria-pressed')).toBe(false);
    // a press again changes nothing in the field, the words stay: the press is seen
    click(root, '[data-time-end-open]');
    expect(note.textContent).toContain('09:25');
    // an end typed takes the words away
    const field = root.querySelector<HTMLInputElement>('[data-time-end]')!;
    field.value = '10:00';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(note.textContent?.trim()).toBe('');
  });

  it('end open takes the step of the grid chosen, a quarter hour for whole days, never past midnight', async () => {
    let root = await form('2026-11-24', '09:10', 'hour');
    click(root, '[data-time-end-open]');
    expect(end(root)).toBe('10:10');
    void unmount(mounted!);
    made!.app.stop();
    root = await form('2026-11-24', '23:50', 'day');
    click(root, '[data-time-end-open]');
    expect(end(root)).toBe('00:00');
  });

  it('end now sets the minute of now on the day of the entry', async () => {
    const root = await form('2026-11-24', '09:10');
    click(root, '[data-time-end-now]');
    expect(end(root)).toBe('10:37');
    expect(root.querySelector('[data-time-save]')?.hasAttribute('disabled')).toBe(false);
  });

  it('end now at exactly 00:00 sets no end of the day: the span says it is none', async () => {
    const root = await form('2026-11-24', '09:10', 'quarter', false, new Date('2026-11-25T00:00:00').getTime());
    click(root, '[data-time-end-now]');
    expect(end(root)).toBe('');
    expect(root.querySelector('#time-entry-bad')!.classList.contains('hidden')).toBe(false);
    expect(root.querySelector('[data-time-save]')?.hasAttribute('disabled')).toBe(true);
  });

  it('start now and end now are always there for a timed entry: another day, before the beginning, an open one', async () => {
    for (const [date, start] of [
      ['2026-11-23', '09:10'],
      ['2026-11-24', '11:00'],
      ['2026-11-25', '08:00'],
    ] as const) {
      const root = await form(date, start, 'quarter', true);
      expect(root.querySelector('[data-time-start-now]'), `${date} ${start}`).not.toBeNull();
      expect(root.querySelector('[data-time-end-now]'), `${date} ${start}`).not.toBeNull();
      expect(root.querySelector('[data-time-end-open]'), `${date} ${start}`).not.toBeNull();
      click(root, '[data-time-end-open]');
      expect(root.querySelector('[data-time-end-now]'), 'open').not.toBeNull();
      expect(root.querySelector('[data-time-start-now]'), 'open').not.toBeNull();
      void unmount(mounted!);
      made!.app.stop();
      mounted = undefined;
    }
  });

  it('they set only the time of their field to the minute of now: the day stays, a span that is none says so', async () => {
    const root = await form('2026-11-23', '11:00');
    const date = () => root.querySelector<HTMLInputElement>('[data-time-date]')!.value;
    const start = () => root.querySelector<HTMLInputElement>('[data-time-start]')!.value;
    const bad = () => root.querySelector('#time-entry-bad')!.classList.contains('hidden');
    // end now before the beginning: the end is 10:37, the form says the span is none, the button stays
    click(root, '[data-time-end-now]');
    expect(end(root)).toBe('10:37');
    expect(start()).toBe('11:00');
    expect(date()).toBe('2026-11-23');
    expect(bad()).toBe(false);
    expect(root.querySelector('[data-time-save]')?.hasAttribute('disabled')).toBe(true);
    expect(root.querySelector('[data-time-end-now]')).not.toBeNull();
    // start now: the beginning is 10:37 as well, the end stays
    click(root, '[data-time-start-now]');
    expect(start()).toBe('10:37');
    expect(end(root)).toBe('10:37');
    expect(date()).toBe('2026-11-23');
    expect(root.querySelector('[data-time-start-now]')).not.toBeNull();
  });

  it('a day-long entry has neither: it has no time', async () => {
    const root = await form('2026-11-24', '09:10');
    const box = root.querySelector<HTMLInputElement>('[data-time-allday]')!;
    box.click();
    flushSync();
    expect(root.querySelector('[data-time-start-now]')).toBeNull();
    expect(root.querySelector('[data-time-end-now]')).toBeNull();
  });
});
