// @vitest-environment jsdom
// The quick-capture window of the shell (`?window=capture`, lib/captureWindow.ts): the page draws the capture dialog
// alone, without the shell chrome, opens it as soon as it is ready, and once the dialog is closed sets the title the
// shell hides the window by. A browser tab without the query gets the ordinary page. The window behaviour itself (hide
// and reload) is the shell's (`crates/tasks-app`); the end-to-end check is `ui/e2e` only in a real browser.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.svelte';

vi.mock('./lib/logo', () => ({ logo: '' }));
import { make, snapshot } from './lib/appDouble';
import { task } from './lib/fixtures';
import { CAPTURE_HIDE_TITLE } from './lib/captureWindow';
// The capture dialog loads on demand; read here so its compile is no part of a test's time.
import './views/Capture.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

let page: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(async () => {
  if (page) await unmount(page);
  made?.app.stop();
  page = undefined;
  made = undefined;
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
});

async function start(search: string): Promise<ReturnType<typeof make>> {
  // Read before the page is made: `isCaptureWindow` looks at the address at init.
  window.history.replaceState({}, '', search);
  made = make({ token: 't' });
  made.hub.doc = { ...snapshot([task('pub/alpha', { status: 'open', tags: ['ui'] })]), incomplete: [] };
  made.app.setLang('en');
  page = mount(App, { target: document.body, props: { app: made.app, code: null } });
  flushSync();
  for (let i = 0; i < 20 && made.app.phase !== 'ready'; i += 1) await new Promise((r) => setTimeout(r, 5));
  await tick();
  flushSync();
  return made;
}

it('draws the capture dialog alone and opens it, with no shell chrome', async () => {
  const { app } = await start('/?window=capture');
  await vi.waitFor(() => {
    flushSync();
    expect(document.querySelector('dialog[aria-labelledby="capture-title"]')).not.toBeNull();
  });
  expect(app.capturing).toBe(true);
  // No menu bar, no rail: the window is the capture dialog and nothing else.
  expect(document.querySelector('[role="menubar"]')).toBeNull();
  expect(document.querySelector('[data-shell-open]')).toBeNull();
});

it('sets the hide title once the dialog is closed, never before', async () => {
  const { app } = await start('/?window=capture');
  await vi.waitFor(() => {
    flushSync();
    expect(document.querySelector('dialog[aria-labelledby="capture-title"]')).not.toBeNull();
  });
  expect(document.title).not.toBe(CAPTURE_HIDE_TITLE);
  app.closeCapture();
  flushSync();
  await tick();
  flushSync();
  expect(document.title).toBe(CAPTURE_HIDE_TITLE);
});

it('without the query draws the ordinary page and opens no capture dialog', async () => {
  const { app } = await start('/');
  expect(app.capturing).toBe(false);
  expect(document.querySelector('dialog[aria-labelledby="capture-title"]')).toBeNull();
  // The shell chrome is there (the menu bar).
  expect(document.querySelector('[role="menubar"]')).not.toBeNull();
});
