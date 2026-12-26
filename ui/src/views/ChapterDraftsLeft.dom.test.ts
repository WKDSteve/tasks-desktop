// @vitest-environment jsdom
// The line for chapters that were typed and whose player is not open: it names the recording, goes while the player
// shows the draft, and throws the draft away, so the page stops asking before it is left.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';
import { ChapterDraft } from '../lib/chapterDraft.svelte';
import ChapterDraftsLeft from './ChapterDraftsLeft.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(async () => {
  if (mounted) await unmount(mounted);
  made?.app.stop();
  mounted = undefined;
  made = undefined;
  document.body.innerHTML = '';
});

function show() {
  made = make({ token: 't' });
  const main = document.createElement('main');
  main.tabIndex = -1;
  document.body.append(main);
  mounted = mount(ChapterDraftsLeft, { target: main, props: { app: made.app } });
  flushSync();
  return { app: made.app, main };
}

function draftOf(title: string): ChapterDraft {
  const draft = new ChapterDraft([{ start_ms: 0, title: 'Intro' }], 'e1');
  draft.rows[0]!.title = title;
  return draft;
}

const lines = () => [...document.querySelectorAll('p')].map((p) => p.textContent ?? '');
const buttons = () => [...document.querySelectorAll('button')];

it('names the recordings with typed chapters whose player is not open, and none else', () => {
  const { app } = show();
  expect(lines()).toEqual([]);
  app.chapterDrafts.set('\nmeeting\npub/weekly\nassets/untouched.webm', new ChapterDraft([], undefined));
  const draft = draftOf('Half');
  app.chapterDrafts.set('\nmeeting\npub/weekly\nassets/videos/call.webm', draft);
  flushSync();
  expect(lines()).toHaveLength(1);
  expect(lines()[0]).toContain('call.webm');
  expect(lines()[0]).toContain('pub/weekly');
  draft.shown = true;
  flushSync();
  expect(lines()).toEqual([]);
});

it('throws a draft away, and the focus goes to the next one, at last to the content of the page', async () => {
  const { app, main } = show();
  app.chapterDrafts.set('\ntask\npub/a\nassets/a.webm', draftOf('One'));
  app.chapterDrafts.set('\ntask\npub/b\nassets/b.webm', draftOf('Two'));
  flushSync();
  buttons()[0]!.focus();
  buttons()[0]!.click();
  await tick();
  expect(lines()).toHaveLength(1);
  expect(lines()[0]).toContain('b.webm');
  expect(app.hasChapterDrafts).toBe(true);
  await vi.waitFor(() => expect(document.activeElement).toBe(buttons()[0]));
  buttons()[0]!.click();
  await tick();
  expect(app.hasChapterDrafts).toBe(false);
  expect(app.chapterDrafts.size).toBe(0);
  await vi.waitFor(() => expect(document.activeElement).toBe(main));
});

it('names the vault of a draft that was typed in another vault than the one read now', () => {
  const { app } = show();
  app.minutesDraftsVault = 'native';
  app.chapterDrafts.set('main\nmeeting\npub/weekly\nassets/a.webm', draftOf('Theirs'));
  app.chapterDrafts.set('native\nmeeting\npub/weekly\nassets/b.webm', draftOf('Here'));
  flushSync();
  expect(lines()).toHaveLength(2);
  expect(lines()[0]).toContain('main');
  expect(lines()[1]).not.toContain('native');
});
