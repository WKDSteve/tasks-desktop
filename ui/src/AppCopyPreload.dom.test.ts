// @vitest-environment jsdom
// The menus of the menu bar that copy an export as rich text or with the links written out load the copy kit as they
// open (App.preloadCopy): a browser such as Safari takes a write to the clipboard only close to the click, not after a
// part of the page was fetched first. Project has the export entries, View, Plan and Check its submenu Export.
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

const open = (id: string): void => {
  document.querySelector<HTMLButtonElement>(`button.mb-trigger[data-for="${id}"]`)!.click();
  flushSync();
};

it.each(['project', 'view'])('the tab %s loads the copy kit as it opens', async (id) => {
  const { app } = await start();
  expect(app.phase).toBe('ready');
  const preload = vi.spyOn(app, 'preloadCopy');
  expect(preload).not.toHaveBeenCalled();
  open(id);
  expect(document.querySelector(`[role="menu"][data-menu="${id}"]`)).not.toBeNull();
  expect(preload).toHaveBeenCalled();
});
