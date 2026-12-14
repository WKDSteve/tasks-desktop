// @vitest-environment jsdom
// The end of a form follows its beginning (Stefan's wish of 2026-12-14): in the form of a calendar entry and in the form
// of a meeting that has an end time, a new beginning moves the end along and the length stays; the end never lands
// before the beginning. A meeting with a duration has nothing to follow. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import { emptyForm } from '../lib/timeEntries';
import MeetingForm from './MeetingForm.svelte';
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

async function start(caps: string[]): Promise<Made> {
  made = make({ token: 't', now: new Date('2026-11-24T10:00:00').getTime() });
  made.hub.capabilities = caps;
  made.hub.doc = snapshot([task('pub/a')]);
  await made.app.start(null);
  return made;
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the form of a calendar entry', () => {
  async function form(startAt: string, endAt: string): Promise<HTMLElement> {
    const m = await start(['time_entries', 'time_ops']);
    m.app.openTimeEntry(emptyForm('pub', '2026-11-24', startAt, endAt), null);
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(TimeEntryDialog, { target: root, props: { app: m.app } });
    await settle();
    return root;
  }

  it('moves the end along with a new beginning, later or earlier', async () => {
    const root = await form('09:00', '10:30');
    const begin = root.querySelector<HTMLInputElement>('[data-time-start]')!;
    const end = root.querySelector<HTMLInputElement>('[data-time-end]')!;
    type(begin, '13:15');
    expect(end.value).toBe('14:45');
    type(begin, '08:00');
    expect(end.value).toBe('09:30');
    expect(root.querySelector('[data-time-save]')?.hasAttribute('disabled')).toBe(false);
  });

  it('stops the end at midnight', async () => {
    const root = await form('09:00', '11:00');
    type(root.querySelector<HTMLInputElement>('[data-time-start]')!, '23:00');
    expect(root.querySelector<HTMLInputElement>('[data-time-end]')!.value).toBe('00:00');
  });

  it('leaves the end alone when only the end is changed', async () => {
    const root = await form('09:00', '10:00');
    const end = root.querySelector<HTMLInputElement>('[data-time-end]')!;
    type(end, '12:00');
    expect(root.querySelector<HTMLInputElement>('[data-time-start]')!.value).toBe('09:00');
    expect(end.value).toBe('12:00');
  });
});

describe('the form of a meeting', () => {
  async function form(fields: Record<string, string>): Promise<HTMLElement> {
    const m = await start(['meetings', 'meeting', 'meeting_ops']);
    m.app.openMeetingForm({ date: '2026-11-25', ...fields });
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(MeetingForm, { target: root, props: { app: m.app } });
    await settle();
    return root;
  }

  it('moves the end time along with a new beginning', async () => {
    const root = await form({ time: '11:00' });
    const mode = [...root.querySelectorAll<HTMLSelectElement>('select')].find((s) => s.querySelector('option[value="end"]'))!;
    mode.value = 'end';
    mode.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    const end = root.querySelector<HTMLInputElement>('[data-meeting-end]')!;
    type(end, '11:45');
    type(root.querySelector<HTMLInputElement>('[data-meeting-time]')!, '14:30');
    expect(end.value).toBe('15:15');
  });

  it('keeps the duration as it is when the meeting has one', async () => {
    const root = await form({ time: '11:00', duration: '30m' });
    type(root.querySelector<HTMLInputElement>('[data-meeting-time]')!, '14:30');
    expect(root.querySelector('[data-meeting-end]')).toBeNull();
    expect(root.querySelector<HTMLInputElement>('input[placeholder="60m"]')!.value).toBe('30m');
  });
});
