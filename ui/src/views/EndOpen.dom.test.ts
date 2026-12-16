// @vitest-environment jsdom
// "End open" and "end now" in the form of a calendar entry. With the capability `time_open_entries` (way B, Stefan's
// decision of 2026-12-16) "end open" leaves the entry without an end (the field says "open", the request has
// `open: true`), a second press gives it an end again, and "end now" closes it. Without it (way A of 2026-12-14) an
// entry begun before its end is known is the beginning and one step of the grid, a plain range, said under the field;
// "end now" later sets the end to the minute of the click, offered only on the day of the entry once now is after its
// beginning. Every name is invented.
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
async function form(date: string, start: string, grid: GridName = 'quarter', open = false): Promise<HTMLElement> {
  made = make({ token: 't', now: new Date('2026-11-24T10:37:00').getTime() });
  made.hub.capabilities = ['time_entries', 'time_ops', ...(open ? ['time_open_entries'] : [])];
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

  it('end now comes once the beginning is reached while the form is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const root = await form('2026-11-24', '10:38');
    expect(root.querySelector('[data-time-end-now]')).toBeNull();
    const later = new Date('2026-11-24T10:40:00').getTime();
    (made!.app.env as { now: () => number }).now = () => later;
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(root.querySelector('[data-time-end-now]')).not.toBeNull();
  });

  it('end now is not offered on another day nor before the beginning', async () => {
    let root = await form('2026-11-23', '09:10');
    expect(root.querySelector('[data-time-end-now]')).toBeNull();
    void unmount(mounted!);
    made!.app.stop();
    root = await form('2026-11-24', '11:00');
    expect(root.querySelector('[data-time-end-now]')).toBeNull();
    expect(root.querySelector('[data-time-end-open]')).not.toBeNull();
  });
});
