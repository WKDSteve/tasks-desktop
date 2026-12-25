// @vitest-environment jsdom
// The player of a container's recordings, in a DOM: it reads the recording from the hub in parts, plays its blob,
// gives the address back when it closes or turns to another recording, and says in the words of the page why a
// recording cannot be played. The window itself is tested in the kit (`VideoFloat`).
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';
import { translate } from '../lib/i18n';
import type { RecordingAsk } from '../lib/recordings';
import RecordingPlayer from './RecordingPlayer.svelte';

HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

let made: ReturnType<typeof make>;
let target: HTMLElement;
let mounted: ReturnType<typeof mount> | undefined;
let urls: string[];
let created = 0;

beforeEach(() => {
  made = make({ token: 'tok' });
  target = document.createElement('div');
  document.body.append(target);
  urls = [];
  created = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/${++created}`;
    urls.push(`create ${url}`);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void urls.push(`revoke ${url}`));
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => {});
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});

afterEach(() => {
  if (mounted) unmount(mounted);
  mounted = undefined;
  target.remove();
  made.app.stop();
  vi.restoreAllMocks();
});

const props = $state<{ place: RecordingAsk | null }>({ place: null });

function show(place: RecordingAsk | null): void {
  props.place = place;
  mounted = mount(RecordingPlayer, {
    target,
    props: {
      app: made.app,
      kind: 'meeting',
      owner: 'pub/weekly',
      get place() {
        return props.place;
      },
      onclose: () => (props.place = null),
    },
  });
  flushSync();
}

/** Until the player has an answer for what it was asked: a recording to play, a problem, or nothing to show. */
const settle = async (): Promise<void> => {
  await vi.waitFor(
    () => {
      flushSync();
      const shown = target.querySelector('[data-video], [data-video-problem]') !== null;
      if (props.place !== null && !shown) throw new Error(`still reading: ${target.textContent}`);
    },
    { timeout: 3000 },
  );
  for (let i = 0; i < 8; i++) await Promise.resolve();
  flushSync();
};

const video = (): HTMLVideoElement | null => target.querySelector('[data-video]');

describe('the player of a recording in a DOM', () => {
  it('reads the recording in parts and plays its blob', async () => {
    made.hub.mediaAnswers.set('assets/videos/weekly.webm', new Blob(['0123456789'], { type: 'video/webm' }));
    show({ file: 'assets/videos/weekly.webm', start: 5, ask: 1 });
    expect(target.querySelector('[data-video-loading]')).not.toBeNull();
    await settle();
    expect(made.hub.mediaReads).toEqual([
      'meeting pub/weekly assets/videos/weekly.webm bytes=0-',
      'meeting pub/weekly assets/videos/weekly.webm bytes=4-',
      'meeting pub/weekly assets/videos/weekly.webm bytes=8-',
    ]);
    expect(video()?.getAttribute('src')).toBe('blob:test/1');
    expect(target.querySelector('h2')?.textContent).toBe('weekly.webm');
    expect(target.querySelector('[data-video-problem]')).toBeNull();
  });

  it('gives the address back when it closes, and reads nothing for a place in the same recording', async () => {
    made.hub.mediaAnswers.set('assets/a.webm', new Blob(['0123'], { type: 'video/webm' }));
    show({ file: 'assets/a.webm', start: 0, ask: 1 });
    await settle();
    const reads = made.hub.mediaReads.length;
    props.place = { file: 'assets/a.webm', start: 2, ask: 2 };
    await settle();
    expect(made.hub.mediaReads).toHaveLength(reads);
    expect(urls).toEqual(['create blob:test/1']);
    props.place = null;
    await settle();
    expect(urls).toEqual(['create blob:test/1', 'revoke blob:test/1']);
    expect(video()).toBeNull();
  });

  it('turns to another recording: the first address goes back before the second is there', async () => {
    made.hub.mediaAnswers.set('assets/a.webm', new Blob(['0123'], { type: 'video/webm' }));
    made.hub.mediaAnswers.set('assets/b.mp3', new Blob(['01'], { type: 'audio/mpeg' }));
    show({ file: 'assets/a.webm', start: 0, ask: 1 });
    await settle();
    props.place = { file: 'assets/b.mp3', start: 0, ask: 2 };
    await settle();
    expect(urls).toEqual(['create blob:test/1', 'revoke blob:test/1', 'create blob:test/2']);
    expect(video()?.getAttribute('src')).toBe('blob:test/2');
    expect(target.querySelector('h2')?.textContent).toBe('b.mp3');
  });

  it('says in the words of the page that a recording is gone', async () => {
    show({ file: 'assets/gone.webm', start: 0, ask: 1 });
    await settle();
    expect(target.querySelector('[data-video-problem]')?.textContent).toBe('Die Aufnahme assets/gone.webm ist nicht mehr da.');
    expect(video()).toBeNull();
    expect(urls).toEqual([]);
  });

  it('gives the address back when the page takes the player away', async () => {
    made.hub.mediaAnswers.set('assets/a.webm', new Blob(['0123'], { type: 'video/webm' }));
    show({ file: 'assets/a.webm', start: 0, ask: 1 });
    await settle();
    if (mounted) unmount(mounted);
    mounted = undefined;
    expect(urls).toEqual(['create blob:test/1', 'revoke blob:test/1']);
  });
  describe('the chapters of the recording', () => {
    const chaptersDoc = (recordings: object[]) => ({ kind: 'tasks.chapters', rev: 'r', digest: 'd', id: 'pub/weekly', recordings, valid: true, problems: [] });
    const names = () => [...target.querySelectorAll('[data-video-chapters] li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());

    it('are those the engine reads for this recording, never those of another one of the item', async () => {
      made.hub.mediaAnswers.set('assets/videos/weekly.webm', new Blob(['0123'], { type: 'video/webm' }));
      made.hub.mediaAnswers.set('assets/videos/other.webm', new Blob(['0123'], { type: 'video/webm' }));
      made.hub.chaptersDocs.set(
        'pub/weekly',
        chaptersDoc([
          { asset: 'assets/videos/other.webm', file: 'x', chapters: [{ start_ms: 0, title: 'Of the other one' }], problems: [] },
          { asset: 'assets/videos/weekly.webm', file: 'y', etag: 'e', chapters: [{ start_ms: 0, title: 'Intro' }, { start_ms: 65000, title: 'Budget' }], problems: [] },
        ]),
      );
      show({ file: 'assets/videos/weekly.webm', start: 0, ask: 1 });
      await settle();
      await vi.waitFor(() => {
        flushSync();
        expect(names()).toEqual(['00:00 Intro', '01:05 Budget']);
      });
      expect(made.hub.chaptersCalls).toEqual(['pub/weekly']);

      // the other recording of the item: its own chapters, asked again
      props.place = { file: 'assets/videos/other.webm', start: 0, ask: 2 };
      flushSync();
      await settle();
      await vi.waitFor(() => {
        flushSync();
        expect(names()).toEqual(['00:00 Of the other one']);
      });
      expect(made.hub.chaptersCalls).toEqual(['pub/weekly', 'pub/weekly']);
    });

    it('are none, and the recording plays all the same, when they cannot be read', async () => {
      made.hub.mediaAnswers.set('assets/videos/weekly.webm', new Blob(['0123'], { type: 'video/webm' }));
      made.hub.chaptersDocs.set('pub/weekly', new Error('no engine'));
      show({ file: 'assets/videos/weekly.webm', start: 0, ask: 1 });
      await settle();
      expect(made.hub.chaptersCalls).toEqual(['pub/weekly']);
      expect(video()?.getAttribute('src')).toBe('blob:test/1');
      expect(target.querySelector('[data-video-chapters]')).toBeNull();
      expect(target.querySelector('[data-video-problem]')).toBeNull();
    });

    it('are not asked of an engine that has none', async () => {
      (made.app as unknown as { capabilities: string[] }).capabilities = ['path'];
      made.hub.mediaAnswers.set('assets/videos/weekly.webm', new Blob(['0123'], { type: 'video/webm' }));
      show({ file: 'assets/videos/weekly.webm', start: 0, ask: 1 });
      await settle();
      expect(made.hub.chaptersCalls).toEqual([]);
      expect(video()?.getAttribute('src')).toBe('blob:test/1');
    });
  });
  describe('insert timestamp', () => {
    const stamp = () => target.querySelector<HTMLButtonElement>('[data-video-stamp]');

    it('puts a link to the running second into the text field of the container that last had the focus', async () => {
      const field = document.createElement('textarea');
      target.append(field);
      made.hub.mediaAnswers.set('assets/videos/weekly call.webm', new Blob(['0123'], { type: 'video/webm' }));
      show({ file: 'assets/videos/weekly call.webm', start: 0, ask: 1 });
      await settle();
      // nothing to write into yet: the player says so, and nothing is changed
      stamp()!.click();
      flushSync();
      expect(made.app.toast).toEqual({ kind: 'error', text: translate(made.app.lang, 'recording.stamp.no_place') });
      made.app.toast = null;

      field.value = 'Agreed here';
      field.focus();
      field.setSelectionRange(6, 6);
      Object.defineProperty(video()!, 'currentTime', { value: 312.7, configurable: true });
      stamp()!.focus();
      stamp()!.click();
      flushSync();
      expect(field.value).toBe('Agreed [05:12](assets/videos/weekly%20call.webm#t=312) here');
      expect(document.activeElement).toBe(field);
      expect(made.app.toast).toBeNull();
    });

    it('is not offered for a recording whose name a link cannot carry', async () => {
      made.hub.mediaAnswers.set('assets/videos/a%20b.webm', new Blob(['0123'], { type: 'video/webm' }));
      show({ file: 'assets/videos/a%20b.webm', start: 0, ask: 1 });
      await settle();
      expect(video()).not.toBeNull();
      expect(stamp()).toBeNull();
    });
  });
});
