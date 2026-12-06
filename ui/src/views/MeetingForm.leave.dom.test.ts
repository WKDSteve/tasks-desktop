// @vitest-environment jsdom
// Escape on the meeting form asks before it throws away what was entered: not only a title or a file, also a
// participant, the place or a task. A form left as it was opened closes without a question, even one opened with values
// (a day of the calendar, a quick line): only a change counts.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { emptyMeetingForm, meetingFormChanged } from '../lib/meetings';
import MeetingForm from './MeetingForm.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

// The boxes of the series, the preparation task and `overlap: ok` are offered with these: an unset box the browser
// binds to `false` is no change (the real browser did, e2e dialog-focus "New meeting").
const CAPS = ['meetings', 'meeting', 'meeting_ops', 'meeting_series', 'meeting_prep', 'meeting_overlap_ok'];

async function open(): Promise<HTMLElement> {
  made = make({ token: 't', now: new Date('2026-11-24T10:00:00').getTime() });
  made.hub.capabilities = CAPS;
  made.hub.doc = snapshot([]);
  await made.app.start(null);
  made.app.openMeetingForm({ date: '2026-11-25', time: '09:00' });
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(MeetingForm, { target: root, props: { app: made.app } });
  await settle();
  return root;
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

async function escape(root: HTMLElement): Promise<void> {
  root.querySelector('dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await settle();
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  document.body.replaceChildren();
});

describe('Escape on the meeting form', () => {
  it('closes a form opened on a day and left as it was, without asking', async () => {
    const root = await open();
    await escape(root);
    expect(root.querySelector('.leave-ask')).toBeNull();
    expect(root.querySelector('dialog')!.open).toBe(false);
  });

  it('asks when only a participant was entered (no title)', async () => {
    const root = await open();
    root.querySelector<HTMLButtonElement>('fieldset.group > button')!.click();
    await settle();
    // an empty row loses nothing yet
    await escape(root);
    expect(root.querySelector('.leave-ask')).toBeNull();
    expect(root.querySelector('dialog')!.open).toBe(false);

    made!.app.openMeetingForm({ date: '2026-11-25' });
    await settle();
    root.querySelector<HTMLButtonElement>('fieldset.group > button')!.click();
    await settle();
    await typeInto(root.querySelector<HTMLInputElement>('[data-participant-name]')!, 'Sheet Twin');
    await escape(root);
    expect(root.querySelector('.leave-ask')).not.toBeNull();
    expect(root.querySelector('dialog')!.open).toBe(true);
  });

  it('asks when only the place was entered', async () => {
    const root = await open();
    const place = [...root.querySelectorAll<HTMLInputElement>('input[type="text"]')].find((i) => i.maxLength === 300 && !i.hasAttribute('data-meeting-title'))!;
    await typeInto(place, 'Room 4');
    await escape(root);
    expect(root.querySelector('.leave-ask')).not.toBeNull();
  });
});

describe('meetingFormChanged', () => {
  const base = emptyMeetingForm('pub', '2026-11-25T10:00', []);

  it('is false for the form as opened, also with a title from the quick line', () => {
    const quick = { ...base, title: 'Standup', tasks: ['pub/a'] };
    expect(meetingFormChanged(structuredClone(quick), quick)).toBe(false);
  });

  it('counts a participant with a name or an address, not an empty row', () => {
    expect(meetingFormChanged({ ...base, participants: [{ name: '', email: '', role: '' }] }, base)).toBe(false);
    expect(meetingFormChanged({ ...base, participants: [{ name: '', email: 'a@example.org', role: '' }] }, base)).toBe(true);
    expect(meetingFormChanged({ ...base, participants: [{ name: 'Ann', email: '', role: '' }] }, base)).toBe(true);
  });

  it('takes an unset box or series field as its empty value (a bound box writes false back)', () => {
    const unset = { ...base, prep: undefined, overlapOk: undefined, repeat: undefined, repeatUntil: undefined, except: undefined };
    expect(meetingFormChanged({ ...base, prep: false, overlapOk: false, repeat: '', repeatUntil: '', except: [] }, unset)).toBe(false);
    expect(meetingFormChanged({ ...base, prep: true }, unset)).toBe(true);
  });

  it('counts the place, the tasks and the tags', () => {
    expect(meetingFormChanged({ ...base, location: 'Room 4' }, base)).toBe(true);
    expect(meetingFormChanged({ ...base, tasks: ['pub/a'] }, base)).toBe(true);
    expect(meetingFormChanged({ ...base, tags: 'x' }, base)).toBe(true);
  });
});
