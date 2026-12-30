// @vitest-environment jsdom
// The attachments of a calendar entry in its form (capabilities time_assets/time_attach/time_detach): an existing
// entry shows its files and lets one be added (upload → time_attach) or taken off (time_detach); a new entry says to
// save first; without the capability nothing shows. The phone is not tested here (PC only). Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import { emptyForm } from '../lib/timeEntries';
import type { TimeEntryItem } from '../lib/contract';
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
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const DATE = '2026-11-24';
const ID = `pub/${DATE}#1`;

function entryWith(assets: TimeEntryItem['assets']): TimeEntryItem {
  return {
    id: ID,
    area: 'pub',
    type: 'work',
    start: '09:00',
    end: '10:00',
    title: 'Work',
    aid: 'abc123',
    ...(assets ? { assets } : {}),
  } as unknown as TimeEntryItem;
}

const CAPS = ['time_entries', 'time_ops', 'time_assets', 'time_attach', 'time_detach'];

async function open(entry: TimeEntryItem | null, caps: string[] = CAPS): Promise<HTMLElement> {
  made = make({ token: 't' });
  made.hub.capabilities = caps;
  made.hub.doc = snapshot([task('pub/a')]);
  await made.app.start(null);
  made.app.openTimeEntry(emptyForm('pub', DATE, '09:00', '10:00'), entry);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(TimeEntryDialog, { target: root, props: { app: made.app } });
  await settle();
  return root;
}

describe('the attachments of a calendar entry', () => {
  it('shows each attached file with its kind, and a remove button', async () => {
    const root = await open(entryWith([{ name: 'shot.png', kind: 'screenshot', link: `pub/TIME/assets/abc123/screenshot/shot.png` }]));
    const list = root.querySelector('[data-time-attach-list]');
    expect(list).not.toBeNull();
    expect(list!.textContent).toContain('shot.png');
    expect(root.querySelector('[data-time-attach-remove]')).not.toBeNull();
  });

  it('takes a file off with time_detach, by name and kind', async () => {
    const root = await open(entryWith([{ name: 'shot.png', kind: 'screenshot', link: `pub/TIME/assets/abc123/screenshot/shot.png` }]));
    root.querySelector<HTMLButtonElement>('[data-time-attach-remove]')!.click();
    await settle();
    const detach = made!.hub.sent.flatMap((r) => r.ops).find((op) => op.op === 'time_detach');
    expect(detach).toMatchObject({ op: 'time_detach', id: ID, name: 'shot.png', kind: 'screenshot' });
  });

  it('attaches a chosen file to the entry, in the folder of its kind', async () => {
    const root = await open(entryWith(undefined));
    const input = root.querySelector<HTMLInputElement>('[data-time-attach-input]')!;
    const file = new File(['x'], 'photo.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(made!.hub.uploads).toContainEqual({ id: ID, name: 'photo.png', kind: 'image' });
  });

  it('a new entry says to save first and offers no add control', async () => {
    const root = await open(null);
    expect(root.querySelector('[data-time-attachments]')).not.toBeNull();
    expect(root.querySelector('[data-time-attach-save-first]')).not.toBeNull();
    expect(root.querySelector('[data-time-attach-input]')).toBeNull();
    expect(root.querySelector('[data-time-attach-list]')).toBeNull();
  });

  it('shows nothing without the capability time_assets', async () => {
    const root = await open(entryWith([{ name: 'shot.png', kind: 'screenshot', link: 'x' }]), ['time_entries', 'time_ops']);
    expect(root.querySelector('[data-time-attachments]')).toBeNull();
  });
});
