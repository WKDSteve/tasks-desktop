// @vitest-environment jsdom
// Options, "Reading places", in a DOM: the folders of the hub with one that is gone, adding and removing, the viewers the
// machine has, saving the whole (nothing is left to save) or keeping what was entered with the hub's refusal.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import { translate } from '../lib/i18n';
import OptionsReading from './OptionsReading.svelte';

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

async function tab(): Promise<{ m: Made; root: HTMLElement; kept: () => boolean }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.readingDoc = {
    folders: [
      { path: 'E:/books', there: true },
      { path: 'F:/stick', there: false },
    ],
    viewer: 'system',
    viewers: ['system', 'sumatra'],
    max: 3,
  };
  await m.app.start(null);
  await settle();
  m.app.options.open('reading');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(OptionsReading, { target: root, props: { app: m.app } });
  await settle();
  // The way out of the options: held back while something entered is not saved.
  const kept = (): boolean => {
    m.app.options.go(null);
    const held = m.app.options.section !== null;
    m.app.options.asked = null;
    m.app.options.section = 'reading';
    return held;
  };
  return { m, root, kept };
}

const folders = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('[data-reading-folder]')].map((r) => r.dataset.readingFolder!);
const click = async (root: HTMLElement, what: string): Promise<void> => {
  root.querySelector<HTMLButtonElement>(`[data-reading-${what}]`)!.click();
  await settle();
};
async function type(root: HTMLElement, text: string): Promise<void> {
  const input = root.querySelector<HTMLInputElement>('[data-reading-new]')!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}
const problem = (root: HTMLElement) => root.querySelector('[data-reading-problem]')?.textContent;

describe('the tab of the reading places', () => {
  it('shows the folders, takes a new one and a viewer, and saves the whole', async () => {
    const { m, root, kept } = await tab();
    const t = (key: Parameters<typeof translate>[1], p = {}) => translate(m.app.lang, key, p);
    expect(folders(root)).toEqual(['E:/books', 'F:/stick']);
    expect(root.querySelector('[data-reading-folder="F:/stick"]')?.textContent).toContain(t('reading.gone'));
    expect(root.querySelector('[data-reading-folder="E:/books"]')?.textContent).not.toContain(t('reading.gone'));
    await click(root, 'add');
    expect(problem(root)).toBe(t('reading.empty'));
    await type(root, ' D:/more ');
    await click(root, 'add');
    expect(problem(root)).toBeUndefined();
    await type(root, 'D:/too-many');
    await click(root, 'save');
    expect(problem(root)).toBe(t('reading.max', { max: 3 }));
    expect(m.hub.readingSaved).toEqual([]);
    root.querySelector<HTMLButtonElement>('[data-reading-folder="F:/stick"] button')!.click();
    await settle();
    // what is typed and not added goes with the list
    root.querySelector<HTMLInputElement>('input[value="sumatra"]')!.click();
    await click(root, 'save');
    expect(m.hub.readingSaved).toEqual([{ folders: ['E:/books', 'D:/more', 'D:/too-many'], viewer: 'sumatra' }]);
    expect(kept()).toBe(false);
  });

  it('keeps what was entered with the refusal of the hub', async () => {
    const { m, root, kept } = await tab();
    m.hub.readingRefusal = new Error('there is no such folder');
    await type(root, 'D:/none');
    await click(root, 'save');
    expect(root.querySelector('[data-reading-failed]')?.textContent).toBe('there is no such folder');
    expect(kept()).toBe(true);
    expect(m.app.reading?.folders).toHaveLength(2);
  });

  it('offers SumatraPDF only where it is, and keeps a chosen one that is gone in sight', async () => {
    const { m, root } = await tab();
    const viewers = () => [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((r) => r.value);
    m.app.reading = { ...m.app.reading!, viewers: ['system'] };
    await settle();
    expect(viewers()).toEqual(['system']);
    if (mounted) void unmount(mounted);
    m.hub.readingDoc = { ...m.hub.readingDoc!, viewers: ['system'], viewer: 'sumatra' };
    mounted = mount(OptionsReading, { target: root, props: { app: m.app } });
    await settle();
    expect(viewers()).toEqual(['system', 'sumatra']);
    expect(root.textContent).toContain(translate(m.app.lang, 'reading.viewer.gone'));
  });

  it('reads the settings anew when it is shown, and offers nothing while they cannot be read', async () => {
    const { m, root } = await tab();
    m.hub.readingDoc = { ...m.hub.readingDoc!, folders: [{ path: 'E:/other', there: true }] };
    void unmount(mounted!);
    mounted = mount(OptionsReading, { target: root, props: { app: m.app } });
    await settle();
    expect(folders(root)).toEqual(['E:/other']);
    void unmount(mounted);
    m.hub.readingError = new Error('the hub was away');
    mounted = mount(OptionsReading, { target: root, props: { app: m.app } });
    await settle();
    expect(root.querySelector('[data-reading-unread]')).not.toBeNull();
    expect(root.querySelector('[data-reading-save]')).toBeNull();
    m.hub.readingError = null;
    root.querySelector<HTMLButtonElement>('button')!.click();
    await settle();
    expect(folders(root)).toEqual(['E:/other']);
  });
});
