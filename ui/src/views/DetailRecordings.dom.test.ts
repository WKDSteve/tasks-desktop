// @vitest-environment jsdom
// A place of a recording in the text of a task: in a task in its folder form it is a button that opens the player of
// the page at its second (the player is a chunk of its own, loaded then); a task without a folder has no recordings,
// and the place stays its words.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import type { TaskEntry } from '../lib/contract';
import Detail from './Detail.svelte';
import { loadMarkdown } from './markdownLoader';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

// jsdom has no dialog that opens beside the page
HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

beforeAll(async () => {
  await loadMarkdown();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await tick();
    await Promise.resolve();
    flushSync();
  }
}

async function show(body: string, fields: Partial<TaskEntry> = {}) {
  const m = make({ token: 't' });
  made = m;
  m.hub.doc = snapshot([task('pub/a', { title: 'A task', etag: 'e1', folder: true, ...fields }), task('pub/b', { title: 'B task', etag: 'e1', folder: true })]);
  m.hub.taskBody = body;
  await m.app.start(null);
  m.app.select('pub/a');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(Detail, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const BODY = 'Shown at [05:12](assets/videos/demo.webm#t=312), see also [the docs](https://example.org/a.webm#t=3).';

describe('a place of a recording in the text of a task', () => {
  it('is a button in a task with a folder, and opens the recording of that task at its second', async () => {
    const { m, root } = await show(BODY);
    const places = [...root.querySelectorAll<HTMLButtonElement>('.prose button[data-recording]')];
    expect(places.map((b) => `${b.textContent} ${b.dataset.recording} ${b.dataset.at}`)).toEqual(['05:12 assets/videos/demo.webm 312']);
    // an address of another host is a link as before, never a recording
    expect(root.querySelector('.prose a')?.getAttribute('href')).toBe('https://example.org/a.webm#t=3');
    // nothing of the player, and nothing read, before somebody asks
    expect(root.querySelector('[data-video-float]')).toBeNull();
    expect(m.hub.mediaReads).toEqual([]);

    places[0]!.click();
    await vi.waitFor(() => expect(m.hub.mediaReads).toEqual(['task pub/a assets/videos/demo.webm bytes=0-']));
    await vi.waitFor(() => expect(root.querySelector<HTMLDialogElement>('[data-video-float]')?.open).toBe(true));

    // another task: the player of this one goes
    m.app.select('pub/b');
    await settle();
    await vi.waitFor(() => expect(root.querySelector<HTMLDialogElement>('[data-video-float]')?.open ?? false).toBe(false));
  });

  it('stays its words in a task without a folder, which has no recordings', async () => {
    const { m, root } = await show(BODY, { folder: false });
    expect(root.querySelector('.prose button[data-recording]')).toBeNull();
    expect(root.querySelector('.prose')?.textContent).toContain('05:12');
    expect(m.hub.mediaReads).toEqual([]);
  });
});
