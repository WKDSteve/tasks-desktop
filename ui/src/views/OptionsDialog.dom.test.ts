// @vitest-environment jsdom
// The dialog Options in a DOM: it opens on the tab it was asked for, a switch the hub refuses shows what the page
// holds (not what was clicked), and what a switch says stands inside the dialog (it is modal: the page behind it is
// inert). The toast keeps going away by itself when the button that held the focus went with the last message.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEmojis } from 'appkit-ui/emoji';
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

describe('the tab Hub', () => {
  const restart = (root: HTMLElement): HTMLButtonElement =>
    [...root.querySelectorAll<HTMLButtonElement>('[data-testid="options-hub"] button')].find((b) => /engine/i.test(b.textContent ?? ''))!;
  const state = (root: HTMLElement): string[] =>
    [...root.querySelectorAll('.hub-state dd')].map((d) => d.textContent?.trim() ?? '');

  it('shows the hub, the engine and the start at login, and reads the engine again when it is shown', async () => {
    const { m, root } = await dialog('hub');
    m.app.autostart = true;
    flushSync();
    expect(state(root)).toEqual([`Running (version ${m.app.appVersion})`, 'Ready', 'On']);
    // the engine went away meanwhile: the tab shown again says so, with the code
    m.hub.controlDoc = { engine: { ready: false, problem: 'nvim_not_found' }, actions: ['restart_engine'] };
    root.querySelector<HTMLButtonElement>('#options-tab-lang')!.click();
    await settle();
    root.querySelector<HTMLButtonElement>('#options-tab-hub')!.click();
    await settle();
    expect(state(root)[1]).toBe('Not ready (nvim_not_found)');
  });

  it('starts the engine anew once at a time, keeps the focus on the button, and says what came of it', async () => {
    const { m, root } = await dialog('hub');
    let open: () => void = () => undefined;
    m.hub.restartGate = new Promise<void>((resolve) => (open = resolve));
    const button = restart(root);
    button.focus();
    button.click();
    await settle();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(button);
    button.click();
    await settle();
    expect(m.hub.restarts).toBe(1);
    open();
    await settle();
    expect(button.getAttribute('aria-disabled')).toBe('false');
    expect(m.app.toast).toEqual({ kind: 'ok', text: 'The engine was started anew.' });
    expect(root.querySelector('dialog .toast')?.textContent).toContain('started anew');
  });

  it('an engine that does not start anew is said with the reason of the hub, and the state is read again', async () => {
    const { m, root } = await dialog('hub');
    m.hub.restartFails = true;
    m.hub.controlDoc = { engine: { ready: false, problem: 'nvim_not_found' }, actions: ['restart_engine'] };
    restart(root).click();
    await settle();
    expect(m.app.toast?.kind).toBe('error');
    expect(m.app.toast?.text).toContain('nvim_not_found');
    expect(state(root)[1]).toBe('Not ready (nvim_not_found)');
  });

  it('a hub without the route (the web variant) shows no state and no button', async () => {
    const { m, root } = await dialog('lang');
    m.hub.controlDoc = null;
    root.querySelector<HTMLButtonElement>('#options-tab-hub')!.click();
    await settle();
    expect(root.querySelector('.hub-state')).toBeNull();
    expect(root.querySelector('[data-testid="options-hub"]')?.textContent).toContain('the engine runs in the page itself');
    expect(root.querySelectorAll('[data-testid="options-hub"] button')).toHaveLength(0);
  });

  it('a hub that starts no engine anew offers no button', async () => {
    const { m, root } = await dialog('lang');
    m.hub.controlDoc = { engine: { ready: true, problem: null }, actions: [] };
    root.querySelector<HTMLButtonElement>('#options-tab-hub')!.click();
    await settle();
    expect(state(root)[1]).toBe('Ready');
    expect(root.querySelectorAll('[data-testid="options-hub"] button')).toHaveLength(0);
    await m.app.restartEngine();
    expect(m.hub.restarts).toBe(0);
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

describe('the icons of the categories chosen from the list of emojis', () => {
  // The picker needs the close event of a dialog, which the stand-in above leaves out.
  const close = HTMLDialogElement.prototype.close;
  beforeEach(() => {
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  });
  afterEach(() => {
    HTMLDialogElement.prototype.close = close;
  });

  const picker = () => document.querySelector<HTMLDialogElement>('dialog.emoji-picker')!;
  const chooseBug = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('[data-category-icon-pick="bug"]')!;
  // The data of the emojis come by a dynamic import, which a busy runner takes longer for than a few ticks.
  beforeEach(async () => {
    await loadEmojis('en');
  });

  it('a choice writes the icon as typing does, and the focus goes back to the button', async () => {
    const { m, root } = await dialog('lists');
    expect(chooseBug(root).getAttribute('aria-label')).toBe('Choose ... the icon of bug');
    chooseBug(root).click();
    await settle();
    expect(picker().hasAttribute('open')).toBe(true);
    const search = picker().querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'rocket';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const rocket = await vi.waitFor(() => {
      const found = [...picker().querySelectorAll<HTMLButtonElement>('ul.emojis button')].find((b) => b.textContent === '🚀');
      if (!found) throw new Error('no rocket yet');
      return found;
    });
    rocket.click();
    await settle();
    expect(picker().hasAttribute('open')).toBe(false);
    expect(m.app.categoryIconPrefs.changed['bug']).toBe('🚀');
    expect(root.querySelector<HTMLInputElement>('[data-category-icon="bug"]')!.value).toBe('🚀');
    expect(document.activeElement).toBe(chooseBug(root));
  });

  it('closed without a choice changes nothing; off, the button is off too', async () => {
    const { m, root } = await dialog('lists');
    chooseBug(root).click();
    await settle();
    picker().close();
    await settle();
    expect(m.app.categoryIconPrefs.changed).toEqual({});
    expect(document.activeElement).toBe(chooseBug(root));
    m.app.setCategoryIcons({ ...m.app.categoryIconPrefs, on: false });
    await settle();
    expect(chooseBug(root).disabled).toBe(true);
  });
});
