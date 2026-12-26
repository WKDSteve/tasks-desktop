// @vitest-environment jsdom
// The whole page and the browser's question before it is closed: asked only while a task holds unsaved fields (the
// option to save them with a button), and not asked again once they are saved or the page has none.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.svelte';

vi.mock('./lib/logo', () => ({ logo: '' }));
import { make, snapshot } from './lib/appDouble';
import { task } from './lib/fixtures';
import { ChapterDraft } from './lib/chapterDraft.svelte';
// The page loads these parts on demand. Read here, their compile is no part of a test's time.
import './views/ChapterDraftsLeft.svelte';
import './views/StatsView.svelte';

let page: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(async () => {
  if (page) await unmount(page);
  made?.app.stop();
  page = undefined;
  made = undefined;
  document.body.innerHTML = '';
});

async function start(): Promise<ReturnType<typeof make>> {
  // The page starts on the statistics (the view it was left on): Today needs more of a snapshot than the helper makes.
  made = make({ token: 't', prefs: new Map([['tasks-desktop.view', 'stats']]) });
  made.hub.doc = { ...snapshot([task('pub/a', { title: 'A task', etag: 'e1' })]), incomplete: [] };
  page = mount(App, { target: document.body, props: { app: made.app, code: null } });
  flushSync();
  for (let i = 0; i < 20 && made.app.phase !== 'ready'; i += 1) await new Promise((r) => setTimeout(r, 5));
  await tick();
  flushSync();
  return made;
}

/** Whether the browser would ask before the page goes. */
function asks(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

it('asks before the page goes only while a task holds unsaved fields', async () => {
  const { app } = await start();
  expect(asks()).toBe(false);
  app.saveMode = 'manual';
  app.drafts = { 'pub/a': { title: 'A new title' } };
  flushSync();
  expect(app.hasDrafts).toBe(true);
  expect(asks()).toBe(true);
  app.drafts = {};
  flushSync();
  expect(asks()).toBe(false);
});

it('asks while chapters of a recording were typed and not saved, wherever they were typed', async () => {
  const { app } = await start();
  const draft = new ChapterDraft([{ start_ms: 0, title: 'Intro' }], 'e1');
  app.chapterDrafts.set('\nmeeting\npub/weekly\nassets/a.webm', draft);
  flushSync();
  expect(asks()).toBe(false);
  draft.rows[0]!.title = 'Half';
  flushSync();
  expect(asks()).toBe(true);
  // no player is open for it: the page names it
  await vi.waitFor(() => expect(document.querySelector('[data-chapter-drafts-left]')?.textContent).toContain('a.webm'));
  draft.filed(draft.typed, 'e2');
  flushSync();
  expect(asks()).toBe(false);
});
