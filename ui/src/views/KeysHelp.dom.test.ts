// @vitest-environment jsdom
// The overview of the keys behind "Keys and help" in the status bar.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { View } from '../lib/app.svelte';
import { make } from '../lib/appDouble';
import { loadViewWords, translate } from '../lib/i18n';
import KeysHelp from './KeysHelp.svelte';

let clean: (() => Promise<void>) | undefined;
afterEach(async () => {
  await clean?.();
  clean = undefined;
  document.body.innerHTML = '';
});

async function draw(view: View | null, shortcuts = true) {
  const m = make({ token: 't' });
  await m.app.start(null);
  await m.app.setLang('en');
  await loadViewWords('en');
  if (!shortcuts) m.app.setShortcuts(false);
  const close = vi.fn();
  const ondocs = vi.fn();
  const target = document.createElement('div');
  document.body.append(target);
  const keys = { view, name: 'Some view', goes: [{ key: 'l', label: 'List' }, { key: '1', label: 'Area Tasks' }], ondocs };
  const c = mount(KeysHelp, { target, props: { app: m.app, keys, close } });
  clean = async () => {
    await unmount(c);
    m.app.stop();
  };
  flushSync();
  await tick();
  return { target, text: () => target.textContent ?? '', close, ondocs };
}

describe('the overview of the keys', () => {
  it('has the sentence of the open view, the keys of every page and where the keys after g go', async () => {
    const { text, target } = await draw('board');
    expect(text()).toContain('Keys of Some view');
    expect(text()).toContain(translate('en', 'board.help'));
    expect(text()).toContain('Ctrl+K');
    const goes = [...target.querySelectorAll('dt')].map((x) => x.textContent?.replaceAll(/\s+/g, ' ').trim());
    expect(goes.slice(-2)).toEqual(['g l', 'g 1']);
    expect(text()).not.toContain('switched off');
  });

  it('draws the keys of the inbox as the inbox does, and waits for the words of the decisions', async () => {
    const inbox = await draw('inbox');
    expect(inbox.target.querySelector('ul')?.getAttribute('aria-label')).toBe('Keys of the inbox');
    await clean!();
    const decisions = await draw('decisions');
    await vi.waitFor(() => expect(decisions.text()).toContain('p fits'));
  });

  it('says so where a view has no keys, and when the letters are switched off', async () => {
    const { text } = await draw(null, false);
    expect(text()).toContain('no keys of its own');
    expect(text()).toContain('switched off');
  });

  it('leads to the documentation and closes', async () => {
    const { target, close, ondocs } = await draw('list');
    target.querySelector('button')!.click();
    expect(close).toHaveBeenCalledOnce();
    expect(ondocs).toHaveBeenCalledOnce();
  });
});
