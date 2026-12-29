// @vitest-environment jsdom
// The button Export copies as rich text or with the links written out: it loads the copy kit as it opens
// (App.preloadCopy), for a browser such as Safari takes a write to the clipboard only close to the click, not after a
// part of the page was fetched first.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.svelte';

// The mark of the app lies outside the folder the test server serves; the page under test needs no picture.
vi.mock('./lib/logo', () => ({ logo: '' }));
import { make } from './lib/appDouble';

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
  made = make({ token: 't' });
  page = mount(App, { target: document.body, props: { app: made.app, code: null } });
  flushSync();
  for (let i = 0; i < 20 && made.app.phase !== 'ready'; i += 1) await new Promise((r) => setTimeout(r, 5));
  await tick();
  flushSync();
  return made;
}

it('the button Export loads the copy kit as it opens, and stands only where the view has something to export', async () => {
  const { app } = await start();
  expect(app.phase).toBe('ready');
  const button = () => document.querySelector<HTMLButtonElement>('[data-pop="export"] > button');
  app.setView('today');
  flushSync();
  expect(button()).toBeNull();
  app.setView('list');
  flushSync();
  const preload = vi.spyOn(app, 'preloadCopy');
  expect(preload).not.toHaveBeenCalled();
  button()!.click();
  flushSync();
  expect(preload).toHaveBeenCalled();
  await vi.waitFor(() => expect(document.querySelector('[data-export="menu.copy_md_html"]')).not.toBeNull());
});
