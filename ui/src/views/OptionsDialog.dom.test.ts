// @vitest-environment jsdom
// The dialog Options in a DOM: it opens on the tab it was asked for, a switch the hub refuses shows what the page
// holds (not what was clicked), and what a switch says stands inside the dialog (it is modal: the page behind it is
// inert). The toast keeps going away by itself when the button that held the focus went with the last message.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';
import { OPTION_SECTIONS, type OptionSection } from '../lib/optionSections';
import OptionsDialog from './OptionsDialog.svelte';
import Toast from './Toast.svelte';

// jsdom has no modal dialog
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
};

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await tick();
    flushSync();
  }
}

async function dialog(section: OptionSection): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', prefs: new Map([['tasks-desktop.lang', 'en']]) });
  made = m;
  await m.app.start(null);
  m.app.autostart = false;
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(OptionsDialog, { target: root, props: { app: m.app, open: true, section, onclose: () => undefined } });
  await settle();
  return { m, root };
}

const box = (root: HTMLElement, name: string): HTMLInputElement =>
  [...root.querySelectorAll<HTMLLabelElement>('label')].find((l) => l.textContent?.trim() === name)!.querySelector('input')!;

describe('the dialog Options', () => {
  it('has every switch and field in one tab only, the defaults included', async () => {
    const { root } = await dialog('lang');
    const seen = new Map<string, string>();
    for (const id of OPTION_SECTIONS) {
      root.querySelector<HTMLButtonElement>(`#options-tab-${id}`)!.click();
      await settle();
      const panel = root.querySelector('[role="tabpanel"]')!;
      expect(panel.id).toBe(`options-panel-${id}`);
      for (const input of panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
        // a field of its own: the text of its label, or its id where the label is apart (icons by category)
        const name = input.id || input.closest('label')?.textContent?.trim() || '';
        expect(name, `a field without a name in ${id}`).not.toBe('');
        if (input.type === 'radio') continue;
        expect(seen.get(name), `${name} in ${id}`).toBeUndefined();
        seen.set(name, id);
      }
    }
    expect(seen.get('Zebra stripes in lists')).toBe('lists');
    expect(seen.get('Save fields with a button')).toBe('behaviour');
    expect(seen.get('defaults-view')).toBe('defaults');
    expect(seen.get('defaults-claim-name')).toBe('behaviour');
  });

  it('opens on the tab it was asked for', async () => {
    const { root } = await dialog('behaviour');
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('Behaviour');
    expect(box(root, 'Keys')).toBeTruthy();
  });

  it('a start with the login the hub refuses leaves the box off, and the message stands inside the dialog', async () => {
    const { m, root } = await dialog('behaviour');
    m.hub.autostartRefused = true;
    const login = box(root, 'Start the hub at login');
    login.click();
    await settle();
    expect(login.checked).toBe(false);
    expect(m.app.autostart).toBe(false);
    const toast = root.querySelector('dialog .toast');
    expect(toast?.textContent).toContain(m.app.toast?.text ?? '-');
    expect(m.app.toast?.kind).toBe('error');
  });

  it('a language switch that fails leaves the language of the page ticked, not none', async () => {
    const { m, root } = await dialog('lang');
    // The words of the other language could not be had: the page stays in its language.
    m.app.setLang = async () => m.app.say('error', 'lang.failed');
    const en = box(root, 'English');
    const de = box(root, 'Deutsch');
    expect(en.checked).toBe(true);
    de.click();
    await settle();
    expect(m.app.lang).toBe('en');
    expect(de.checked).toBe(false);
    expect(en.checked).toBe(true);
  });

  it('a start with the login the hub takes shows the box on', async () => {
    const { m, root } = await dialog('behaviour');
    const login = box(root, 'Start the hub at login');
    login.click();
    await settle();
    expect(m.app.autostart).toBe(true);
    expect(login.checked).toBe(true);
  });
});

describe('the toast and the focus', () => {
  it('a new message goes away by itself when the focused Undo of the last one went with it', async () => {
    const m = make({});
    made = m;
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(Toast, { target: root, props: { app: m.app } });
    flushSync();
    vi.useFakeTimers();
    m.app.say('ok', 'write.saved', {}, [{ op: 'noop' } as never]);
    flushSync();
    const undo = [...root.querySelectorAll<HTMLButtonElement>('.toast button')].find((b) => !b.classList.contains('close'))!;
    undo.focus();
    flushSync();
    vi.advanceTimersByTime(20_000);
    expect(m.app.toast).not.toBeNull();
    // The answer to Undo: a message without the button. jsdom, like some browsers, sends no focusout for a removed one.
    m.app.say('ok', 'write.saved');
    flushSync();
    vi.advanceTimersByTime(5100);
    flushSync();
    expect(m.app.toast).toBeNull();
  });

  it('the time starts again once the focus left the message', async () => {
    const m = make({});
    made = m;
    const root = document.createElement('div');
    const outside = document.createElement('button');
    document.body.append(root, outside);
    mounted = mount(Toast, { target: root, props: { app: m.app } });
    flushSync();
    vi.useFakeTimers();
    m.app.say('ok', 'write.saved');
    flushSync();
    root.querySelector<HTMLButtonElement>('.toast button')!.focus();
    flushSync();
    vi.advanceTimersByTime(20_000);
    expect(m.app.toast).not.toBeNull();
    outside.focus();
    flushSync();
    vi.advanceTimersByTime(5100);
    flushSync();
    expect(m.app.toast).toBeNull();
  });
});
