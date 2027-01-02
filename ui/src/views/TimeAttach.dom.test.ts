// @vitest-environment jsdom
// The attachments of a calendar entry in its form (capabilities time_assets/time_attach/time_detach): an existing
// entry shows its files and lets one be added (upload → time_attach) or taken off (time_detach); a new entry says to
// save first; without the capability nothing shows. A picture opens in the viewer and a recording in the player; the web
// variant, which reads no file of an entry, offers neither. The phone is not tested here (PC only). Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import { emptyForm } from '../lib/timeEntries';
import type { TimeEntryItem } from '../lib/contract';
import TimeEntryDialog from './TimeEntryDialog.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

const { createObjectURL, revokeObjectURL } = URL;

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
  vi.unstubAllEnvs();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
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

const hub = () => made!.hub;
const app = () => made!.app;

describe('opening a file of a calendar entry', () => {
  const file = (name: string, kind: 'screenshot' | 'image' | 'video' | 'transcript', dir: string) => ({ name, kind, link: `pub/TIME/assets/abc123/${dir}/${name}` });
  const SHOT = file('my shot.png', 'screenshot', 'screenshots');
  const AT = 'assets/abc123/screenshots/my shot.png';
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const opener = (root: HTMLElement, name: string) => [...root.querySelectorAll<HTMLButtonElement>('[data-time-attach-open]')].find((b) => b.textContent === name);
  const picture = (root: HTMLElement) => root.querySelector<HTMLImageElement>('dialog.viewer [data-viewer-image]');

  /** jsdom makes no `blob:` address: the addresses made here, and those given back. */
  function addresses(): { made: string[]; back: string[] } {
    const made: string[] = [];
    const back: string[] = [];
    URL.createObjectURL = () => {
      made.push(`blob:x/${made.length}`);
      return made.at(-1)!;
    };
    URL.revokeObjectURL = (url) => void back.push(url);
    return { made, back };
  }

  it('opens a picture in the viewer, and gives its address back when that closes', async () => {
    const { made, back } = addresses();
    const root = await open(entryWith([SHOT]));
    hub().assetAnswers.set(AT, new Blob([PNG], { type: 'image/png' }));
    const button = opener(root, 'my shot.png')!;
    expect(button.type).toBe('button');
    expect(button.getAttribute('aria-label')).toMatch(/^(Open my shot\.png|my shot\.png öffnen)$/);
    button.click();
    await settle();
    expect(hub().assetReads).toEqual([`time pub/${DATE} ${AT}`]);
    expect(picture(root)?.src).toBe(made[0]);
    expect(picture(root)?.alt).toBe('my shot.png');
    root.querySelector<HTMLButtonElement>('dialog.viewer .close')!.click();
    await settle();
    expect(picture(root)).toBeNull();
    expect(back).toEqual(made);
    // the form stays, and the file with its remove button
    expect(root.querySelector<HTMLDialogElement>('[data-time-dialog]')!.open).toBe(true);
    expect(root.querySelector('[data-time-attach-remove]')).not.toBeNull();
  });

  it('closes the picture with the form', async () => {
    const { made, back } = addresses();
    const root = await open(entryWith([SHOT]));
    hub().assetAnswers.set(AT, new Blob([PNG], { type: 'image/png' }));
    opener(root, 'my shot.png')!.click();
    await settle();
    app().closeTimeEntry();
    await settle();
    expect(picture(root)).toBeNull();
    expect(back).toEqual(made);
  });

  it('says so when the picture cannot be read, and shows none', async () => {
    addresses();
    const root = await open(entryWith([SHOT]));
    opener(root, 'my shot.png')!.click();
    await settle();
    expect(picture(root)).toBeNull();
    expect(root.querySelector('[data-time-attach-unshown]')?.textContent).toContain('my shot.png');
  });

  it('plays a recording, without chapters or a timestamp for the note', async () => {
    addresses();
    const root = await open(entryWith([file('walk.mp4', 'video', 'videos')]), [...CAPS, 'chapters']);
    hub().mediaAnswers.set('assets/abc123/videos/walk.mp4', new Blob(['0123456789'], { type: 'video/mp4' }));
    opener(root, 'walk.mp4')!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(hub().mediaReads[0]).toBe(`time pub/${DATE} assets/abc123/videos/walk.mp4 bytes=0-`);
      expect(root.querySelector('[data-time-dialog] [data-video-float] video')).not.toBeNull();
    });
    expect(hub().chaptersCalls).toEqual([]);
    expect(root.querySelector('[data-video-stamp]')).toBeNull();
    expect(root.querySelector('[data-video-chapter-here]')).toBeNull();
  });

  it('offers no button for a file the page cannot show', async () => {
    const root = await open(entryWith([file('talk.vtt', 'transcript', 'transcripts'), file('plan.pdf', 'image', 'images')]));
    expect(root.querySelector('[data-time-attach-list]')!.textContent).toContain('plan.pdf');
    expect(root.querySelector('[data-time-attach-open]')).toBeNull();
  });

  it('offers no button in the web variant, which reads no file of an entry', async () => {
    vi.stubEnv('MODE', 'web');
    const root = await open(entryWith([SHOT]));
    expect(root.querySelector('[data-time-attach-list]')!.textContent).toContain('my shot.png');
    expect(root.querySelector('[data-time-attach-open]')).toBeNull();
  });
});
