// @vitest-environment jsdom
// The player of a container's recordings, in a DOM: it reads the recording from the hub in parts, plays its blob,
// gives the address back when it closes or turns to another recording, and says in the words of the page why a
// recording cannot be played. The window itself is tested in the kit (`VideoFloat`).
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';
import { translate } from '../lib/i18n';
import type { RecordingAsk } from '../lib/recordings';
import { watchWriting } from '../lib/writePlace';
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

    let stopWriting: () => void = () => undefined;
    beforeEach(() => (stopWriting = watchWriting(document)));
    afterEach(() => stopWriting());

    it('knows the field somebody wrote in before the player was there', async () => {
      const field = document.createElement('textarea');
      target.append(field);
      field.focus();
      field.blur();
      made.hub.mediaAnswers.set('assets/videos/weekly.webm', new Blob(['0123'], { type: 'video/webm' }));
      show({ file: 'assets/videos/weekly.webm', start: 0, ask: 1 });
      await settle();
      stamp()!.click();
      flushSync();
      expect(field.value).toBe('[00:00](assets/videos/weekly.webm#t=0)');
    });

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

  describe('changing the chapters', () => {
    const FILE = 'assets/videos/weekly.webm';
    const q = <T extends HTMLElement>(sel: string) => target.querySelector<T>(sel);
    const holds = (chapters: object[], etag?: string, problems: object[] = []) =>
      made.hub.chaptersDocs.set('pub/weekly', {
        kind: 'tasks.chapters', rev: 'r', digest: 'd', id: 'pub/weekly', valid: true, problems: [],
        recordings: [{ asset: FILE, file: 'x', ...(etag ? { etag } : {}), chapters, problems }],
      });
    const type = (el: HTMLInputElement, value: string) => {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      flushSync();
    };
    const rows = () => [...target.querySelectorAll('[data-chapter-row]')].map((li) => [...li.querySelectorAll('input')].map((i) => i.value).join(' '));
    const until = (check: () => void) =>
      vi.waitFor(() => {
        flushSync();
        check();
      });
    const save = () => q<HTMLButtonElement>('[data-chapters-save]')!.click();
    const chaptersOps = () => made.hub.sent.flatMap((r) => r.ops).filter((o) => o.op === 'chapters_set');
    async function open(): Promise<void> {
      made.hub.mediaAnswers.set(FILE, new Blob(['0123'], { type: 'video/webm' }));
      made.hub.capabilities = null;
      await made.app.start(null);
      show({ file: FILE, start: 0, ask: 1 });
      await settle();
      await until(() => expect(q('[data-video-chapter-here]')).not.toBeNull());
    }

    it('adds one at the running second, writes the whole list on the version read, and shows what is there then', async () => {
      holds([{ start_ms: 0, title: 'Intro' }], 'e1');
      await open();
      Object.defineProperty(video()!, 'currentTime', { value: 65.4, configurable: true });
      q<HTMLButtonElement>('[data-video-chapter-here]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 Intro', '01:05 ']));
      await until(() => expect(document.activeElement?.getAttribute('data-field')).toBe('title'));
      const title = document.activeElement as HTMLInputElement;
      expect(title.value).toBe('');

      // no title yet: said at the row, nothing sent
      save();
      await until(() => expect(title.getAttribute('aria-invalid')).toBe('true'));
      expect(document.getElementById(title.getAttribute('aria-describedby')!)?.textContent).toBe(translate(made.app.lang, 'recording.chapters.no_title'));
      expect(chaptersOps()).toEqual([]);

      type(title, 'Budget');
      // said until the row is typed in, not longer
      expect(title.getAttribute('aria-invalid')).toBeNull();
      holds([{ start_ms: 0, title: 'Intro' }, { start_ms: 65000, title: 'Budget' }], 'e2');
      save();
      await until(() => expect(q('[data-chapter-form]')).toBeNull());
      expect(chaptersOps()).toEqual([
        { op: 'chapters_set', id: 'pub/weekly', asset: FILE, chapters: { list: [{ start_ms: 0, title: 'Intro' }, { start_ms: 65000, title: 'Budget' }] }, if_match: 'e1' },
      ]);
      await until(() => expect(target.querySelectorAll('[data-video-chapters] li')).toHaveLength(2));
      await until(() => expect(document.activeElement).toBe(q('[data-chapters-edit]')));
    });

    it('keeps what was typed when the chapters were changed elsewhere, says why, and saves on the new version then', async () => {
      holds([{ start_ms: 0, title: 'Intro' }], 'e1');
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 Intro']));
      type(q<HTMLInputElement>('[data-field="title"]')!, 'Mine');
      holds([{ start_ms: 0, title: 'Theirs' }], 'e9');
      made.hub.next_ops = {
        kind: 'tasks.result', ok: false, dry_run: false,
        results: [{ n: 1, op: 'chapters_set', id: 'pub/weekly', ok: false, error: { code: 'conflict', message: 'changed' } }],
      } as never;
      save();
      await until(() => expect(q('[data-chapter-form] [role="status"]')?.textContent).toBe(translate(made.app.lang, 'recording.chapters.overtaken')));
      expect(rows()).toEqual(['00:00 Mine']);
      expect(q('[data-video-chapters]')?.textContent).toContain('Theirs');
      save();
      await until(() => expect(chaptersOps()).toHaveLength(2));
      expect(chaptersOps().map((o) => (o as { if_match?: string }).if_match)).toEqual(['e1', 'e9']);
    });

    it('keeps what is typed while a write is on its way, on the version the write left', async () => {
      holds([{ start_ms: 0, title: 'Intro' }], 'e1');
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 Intro']));
      const title = q<HTMLInputElement>('[data-field="title"]')!;
      type(title, 'First');
      const gate = Promise.withResolvers<void>();
      made.hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: false, results: [{ n: 1, op: 'chapters_set', id: 'pub/weekly', ok: true, etag: 'e2' }] } as never;
      made.hub.holdOps = gate.promise;
      save();
      await until(() => expect(chaptersOps()).toHaveLength(1));
      // the button says that it waits and keeps the focus: Escape must still reach the player
      expect(q('[data-chapters-save]')!.getAttribute('aria-disabled')).toBe('true');
      expect(q<HTMLButtonElement>('[data-chapters-save]')!.disabled).toBe(false);
      type(title, 'First and more');
      holds([{ start_ms: 0, title: 'First' }], 'e2');
      gate.resolve();
      made.hub.holdOps = null;
      await until(() => expect(q('[data-video-chapters]')?.textContent).toContain('First'));
      await until(() => expect(q('[data-chapters-save]')?.getAttribute('aria-disabled')).toBeNull());
      expect(rows()).toEqual(['00:00 First and more']);
      save();
      await until(() => expect(chaptersOps()).toHaveLength(2));
      expect(chaptersOps().map((o) => (o as { if_match?: string }).if_match)).toEqual(['e1', 'e2']);
      await until(() => expect(q('[data-chapter-form]')).toBeNull());
    });

    it('keeps the draft when the window is closed, and drops it on Discard', async () => {
      holds([]);
      await open();
      q<HTMLButtonElement>('[data-video-chapter-here]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 ']));
      type(q<HTMLInputElement>('[data-field="title"]')!, 'Half');
      props.place = null;
      flushSync();
      props.place = { file: FILE, start: 0, ask: 2 };
      flushSync();
      await settle();
      await until(() => expect(rows()).toEqual(['00:00 Half']));
      q<HTMLButtonElement>('[data-chapters-discard]')!.click();
      await until(() => expect(q('[data-chapter-form]')).toBeNull());
      expect(chaptersOps()).toEqual([]);
    });

    it('keeps the focus in the player when the recording has no chapters to edit', async () => {
      holds([]);
      await open();
      const here = () => q<HTMLButtonElement>('[data-video-chapter-here]')!;
      here().click();
      await until(() => expect(document.activeElement?.getAttribute('data-field')).toBe('title'));
      const discard = q<HTMLButtonElement>('[data-chapters-discard]')!;
      discard.focus();
      discard.click();
      await until(() => expect(q('[data-chapter-form]')).toBeNull());
      await until(() => expect(document.activeElement).toBe(here()));
    });

    it('leaves the focus to a field somebody went on in while the chapters were written', async () => {
      const field = document.createElement('textarea');
      target.append(field);
      holds([{ start_ms: 0, title: 'Intro' }], 'e1');
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 Intro']));
      await until(() => expect(document.activeElement?.getAttribute('data-field')).toBe('title'));
      const gate = Promise.withResolvers<void>();
      made.hub.holdOps = gate.promise;
      save();
      await until(() => expect(chaptersOps()).toHaveLength(1));
      field.focus();
      made.hub.holdOps = null;
      gate.resolve();
      await until(() => expect(q('[data-chapter-form]')).toBeNull());
      await until(() => expect(q('[data-chapters-edit]')).not.toBeNull());
      expect(document.activeElement).toBe(field);
    });

    it('begins a new change on the chapters just written, not on those before', async () => {
      holds([{ start_ms: 0, title: 'Intro' }], 'e1');
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 Intro']));
      type(q<HTMLInputElement>('[data-field="title"]')!, 'First');
      // the read after the write takes its time
      const gate = Promise.withResolvers<void>();
      const plain = made.hub.chapters.bind(made.hub);
      vi.spyOn(made.hub, 'chapters').mockImplementation(async (id) => {
        await gate.promise;
        return plain(id);
      });
      holds([{ start_ms: 0, title: 'First' }], 'e2');
      save();
      await until(() => expect(chaptersOps()).toHaveLength(1));
      await until(() => expect(made.app.saving).toBe(false));
      expect(q('[data-chapters-edit]')).toBeNull();
      gate.resolve();
      await until(() => expect(q('[data-chapters-edit]')).not.toBeNull());
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 First']));
      save();
      await until(() => expect(chaptersOps()).toHaveLength(2));
      expect((chaptersOps()[1] as { if_match?: string }).if_match).toBe('e2');
    });

    it('says when they cannot be read again after a write, and begins no change on the old ones', async () => {
      holds([{ start_ms: 0, title: 'Intro' }], 'e1');
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 Intro']));
      type(q<HTMLInputElement>('[data-field="title"]')!, 'First');
      made.hub.chaptersDocs.set('pub/weekly', new Error('no engine'));
      save();
      await until(() => expect(q('[data-chapters-stale]')?.textContent).toBe(translate(made.app.lang, 'recording.chapters.stale')));
      expect(q('[data-chapter-form]')).toBeNull();
      expect(q('[data-chapters-edit]')).toBeNull();
      expect(q('[data-video-chapter-here]')).toBeNull();

      // read again with the next write of the page: they are those of the file, and can be changed
      holds([{ start_ms: 0, title: 'First' }], 'e2');
      made.app.writes += 1;
      await until(() => expect(q('[data-chapters-edit]')).not.toBeNull());
      expect(q('[data-chapters-stale]')).toBeNull();
    });

    it('keeps the draft when the meeting it stands in is closed, and the page knows of it until it is saved', async () => {
      holds([{ start_ms: 0, title: 'Intro' }], 'e1');
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 Intro']));
      expect(made.app.hasChapterDrafts).toBe(false);
      type(q<HTMLInputElement>('[data-field="title"]')!, 'Half');
      expect(made.app.hasChapterDrafts).toBe(true);
      await unmount(mounted!);
      mounted = undefined;
      expect(made.app.hasChapterDrafts).toBe(true);
      show({ file: FILE, start: 0, ask: 1 });
      await settle();
      await until(() => expect(rows()).toEqual(['00:00 Half']));
      save();
      await until(() => expect(q('[data-chapter-form]')).toBeNull());
      expect((chaptersOps()[0] as { if_match?: string }).if_match).toBe('e1');
      expect(made.app.hasChapterDrafts).toBe(false);
    });

    /** The recording is opened, its chapters are edited and the first title is typed. */
    async function typed(title: string): Promise<void> {
      holds([{ start_ms: 0, title: 'Intro' }], 'e1');
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 Intro']));
      type(q<HTMLInputElement>('[data-field="title"]')!, title);
    }
    async function openAgain(): Promise<void> {
      await unmount(mounted!);
      mounted = undefined;
      show({ file: FILE, start: 0, ask: 1 });
      await settle();
    }
    const note = () => q('[data-chapter-form] [role="status"]')?.textContent;
    const version = (n: number) => (chaptersOps()[n] as { if_match?: string }).if_match;

    it('shows what was typed when the chapters cannot be read, or the item does not name the recording any more', async () => {
      await typed('Half');
      made.hub.chaptersDocs.set('pub/weekly', new Error('no engine'));
      await openAgain();
      await until(() => expect(note()).toBe(translate(made.app.lang, 'recording.chapters.unread')));
      expect(rows()).toEqual(['00:00 Half']);

      made.hub.chaptersDocs.delete('pub/weekly');
      await openAgain();
      await until(() => expect(note()).toBe(translate(made.app.lang, 'recording.chapters.unread')));
      q<HTMLButtonElement>('[data-chapters-discard]')!.click();
      await until(() => expect(q('[data-chapter-form]')).toBeNull());
      expect(made.app.hasChapterDrafts).toBe(false);
      expect(made.app.chapterDrafts.size).toBe(0);
    });

    it('replaces what is there when it is saved again, also when it was refused with the window shut', async () => {
      await typed('Mine');
      const gate = Promise.withResolvers<void>();
      made.hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [{ n: 1, op: 'chapters_set', id: 'pub/weekly', ok: false, error: { code: 'conflict', message: 'changed' } }],
      } as never;
      made.hub.holdOps = gate.promise;
      save();
      await until(() => expect(chaptersOps()).toHaveLength(1));
      props.place = null;
      flushSync();
      holds([{ start_ms: 0, title: 'Theirs' }], 'e9');
      made.hub.holdOps = null;
      gate.resolve();
      await until(() => expect(made.app.saving).toBe(false));
      expect(q('[data-chapter-form]')).toBeNull();
      // the form that would have said it is gone: the page says it
      expect(made.app.toast).toEqual({ kind: 'error', text: translate(made.app.lang, 'recording.chapters.refused', { file: 'weekly.webm' }) });
      await openAgain();
      await until(() => expect(note()).toBe(translate(made.app.lang, 'recording.chapters.overtaken')));
      save();
      await until(() => expect(chaptersOps()).toHaveLength(2));
      expect([version(0), version(1)]).toEqual(['e1', 'e9']);
    });

    it('writes nothing into another vault: chosen in another tab, the chapters stay with the vault they were typed in', async () => {
      await made.app.loadVaults();
      await typed('Half');
      made.hub.vaultDoc = { ...made.hub.vaultDoc!, active: 'native' };
      save();
      await until(() => expect(made.app.toast?.text).toBe(translate(made.app.lang, 'recording.chapters.other_vault', { vault: 'main' })));
      expect(chaptersOps()).toEqual([]);
      // the item of the same name in the vault read now has its own chapters, not what was typed for the other one
      await until(() => expect(q('[data-chapter-form]')).toBeNull());
      await openAgain();
      await until(() => expect(q('[data-chapters-edit]')).not.toBeNull());
      expect(q('[data-chapter-form]')).toBeNull();
      // back in its vault, it is there again
      made.hub.vaultDoc = { ...made.hub.vaultDoc!, active: 'main' };
      await made.app.loadVaults();
      await until(() => expect(rows()).toEqual(['00:00 Half']));
      save();
      await until(() => expect(chaptersOps()).toHaveLength(1));
    });

    it('says a refused save once: in the form while it is there, by the page after another recording was opened', async () => {
      const refusal = {
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [{ n: 1, op: 'chapters_set', id: 'pub/weekly', ok: false, error: { code: 'conflict', message: 'changed' } }],
      } as never;
      await typed('Mine');
      made.hub.next_ops = refusal;
      holds([{ start_ms: 0, title: 'Theirs' }], 'e9');
      save();
      await until(() => expect(note()).toBe(translate(made.app.lang, 'recording.chapters.overtaken')));
      expect(made.app.toast?.kind).not.toBe('error');

      const gate = Promise.withResolvers<void>();
      made.hub.next_ops = refusal;
      made.hub.holdOps = gate.promise;
      made.hub.mediaAnswers.set('assets/videos/other.webm', new Blob(['0123'], { type: 'video/webm' }));
      save();
      await until(() => expect(chaptersOps()).toHaveLength(2));
      props.place = { file: 'assets/videos/other.webm', start: 0, ask: 2 };
      flushSync();
      made.hub.holdOps = null;
      gate.resolve();
      await until(() => expect(made.app.saving).toBe(false));
      expect(made.app.toast).toEqual({ kind: 'error', text: translate(made.app.lang, 'recording.chapters.refused', { file: 'weekly.webm' }) });
    });

    it('lets an edit without a word typed go with its recording, and the focus stays in the player', async () => {
      holds([{ start_ms: 0, title: 'Intro' }], 'e1');
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(document.activeElement?.getAttribute('data-field')).toBe('title'));
      made.hub.chaptersDocs.delete('pub/weekly');
      made.app.writes += 1;
      await until(() => expect(q('[data-chapter-form]')).toBeNull());
      await until(() => expect(document.activeElement?.closest('[data-video-float]')).not.toBeNull());
      expect(made.app.chapterDrafts.size).toBe(0);
    });

    it('takes the version there is with the next read that comes through after a refusal', async () => {
      await typed('Mine');
      made.hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [{ n: 1, op: 'chapters_set', id: 'pub/weekly', ok: false, error: { code: 'conflict', message: 'changed' } }],
      } as never;
      made.hub.chaptersDocs.set('pub/weekly', new Error('no engine'));
      save();
      await until(() => expect(note()).toBe(translate(made.app.lang, 'recording.chapters.unread')));
      holds([{ start_ms: 0, title: 'Theirs' }], 'e9');
      made.app.writes += 1;
      await until(() => expect(note()).toBe(translate(made.app.lang, 'recording.chapters.overtaken')));
      save();
      await until(() => expect(chaptersOps()).toHaveLength(2));
      expect([version(0), version(1)]).toEqual(['e1', 'e9']);
    });

    it('does not take the version of somebody else for a draft that was typed in and not refused', async () => {
      await typed('Mine');
      holds([{ start_ms: 0, title: 'Theirs' }], 'e9');
      made.app.writes += 1;
      await until(() => expect(q('[data-video-chapters]')?.textContent).toContain('Theirs'));
      expect(rows()).toEqual(['00:00 Mine']);
      save();
      await until(() => expect(chaptersOps()).toHaveLength(1));
      expect(version(0)).toBe('e1');
    });

    it('begins anew on what the file has while nothing was typed, and the focus keeps its place', async () => {
      holds([{ start_ms: 0, title: 'Intro' }, { start_ms: 5000, title: 'Two' }], 'e1');
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(rows()).toEqual(['00:00 Intro', '00:05 Two']));
      const second = () => document.querySelectorAll<HTMLInputElement>('[data-field="at"]')[1]!;
      second().focus();
      holds([{ start_ms: 0, title: 'Theirs' }, { start_ms: 7000, title: 'Two' }], 'e9');
      made.app.writes += 1;
      await until(() => expect(rows()).toEqual(['00:00 Theirs', '00:07 Two']));
      await until(() => expect(document.activeElement).toBe(second()));
      type(second(), '00:08');
      save();
      await until(() => expect(chaptersOps()).toHaveLength(1));
      expect(version(0)).toBe('e9');
    });

    it('warns before a write that would lose something of the file, and takes a write back with its chapters', async () => {
      holds([{ start_ms: 0, title: 'Intro' }], 'e1', [{ code: 'bad-cue', line: 4 }]);
      await open();
      q<HTMLButtonElement>('[data-chapters-edit]')!.click();
      await until(() => expect(q('[data-chapters-lossy]')).not.toBeNull());
      const inverse = { op: 'chapters_set', id: 'pub/weekly', asset: FILE, chapters: { list: [{ start_ms: 0, title: 'Intro' }] }, if_match: 'e2' };
      made.hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: false, results: [{ n: 1, op: 'chapters_set', id: 'pub/weekly', ok: true, inverse }] } as never;
      save();
      await until(() => expect(made.app.toast?.undo).toEqual([inverse]));
    });
  });
});

describe('opening a film in takt', () => {
  const film = 'assets/videos/weekly.webm';
  const button = (): HTMLButtonElement | null => target.querySelector('[data-video-takt]');
  async function play(file: string): Promise<void> {
    made.hub.mediaAnswers.set(file, new Blob(['0123'], { type: 'video/webm' }));
    show({ file, start: 0, ask: 1 });
    await settle();
  }

  it('opens the film at the second the page is at, and stops the page playing', async () => {
    made.hub.takt = true;
    await play(film);
    Object.defineProperty(video(), 'currentTime', { value: 61.0054, configurable: true });
    const pause = vi.mocked(HTMLMediaElement.prototype.pause);
    pause.mockClear();
    button()?.click();
    await vi.waitFor(() => expect(pause).toHaveBeenCalled());
    expect(made.hub.taktOpened).toEqual([`meeting pub/weekly ${film} 61005`]);
  });

  it('is not offered without takt, nor for a sound', async () => {
    await play(film);
    expect(button()).toBeNull();
    made.hub.takt = true;
    made.hub.mediaAnswers.set('assets/a.mp3', new Blob(['0123'], { type: 'audio/mpeg' }));
    props.place = { file: 'assets/a.mp3', start: 0, ask: 2 };
    await settle();
    expect(button()).toBeNull();
  });
});

