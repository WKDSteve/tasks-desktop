// @vitest-environment jsdom
// The page Look up in a DOM: the sources of the build, the search, a command copied with one click, a document drawn from
// its Markdown or shown as written, and nothing of raw HTML. The texts are the real ones of ui/src/reference.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';
import LookupView from './LookupView.svelte';

// the documents of this app are read from outside ui/ at build time (`import.meta.glob` of lib/docTexts.ts), which the
// test server refuses: two small ones stand in
vi.mock('../lib/docs', () => ({
  REPO_URL: '',
  LICENSE: { name: 'MIT', url: '' },
  DOC_LIST: [],
  loadDocs: async () => [
    { id: 'README', title: 'tasks-desktop', text: '# tasks-desktop\n\nIntro.\n\n## Install\n\nRun it.\n' },
    { id: 'VIEWS', title: 'Views', text: '# Views\n\n## Board\n\nThe board.\n' },
  ],
}));

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount>[] = [];
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

// the texts are a chunk of their own: loaded once here, so the first test does not wait for their transform
beforeAll(async () => {
  await import('../lib/lookupData').then((m) => m.loadReference());
}, 60_000);

async function show(): Promise<HTMLElement> {
  const m = make({ token: 't' });
  made = m;
  m.app.setLang('en');
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(LookupView, { target: root, props: { app: m.app } }));
  await settle();
  return root;
}

afterEach(() => {
  for (const x of mounted) void unmount(x);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const items = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('[data-lookup-item]')].map((b) => b.dataset.lookupItem!);
const type = (root: HTMLElement, text: string): void => {
  const input = root.querySelector<HTMLInputElement>('[data-lookup-search]')!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
};
const click = (el: Element): void => {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  flushSync();
};

describe('the page Look up', () => {
  it('lists the commands of the engine first, then the documents, by source', async () => {
    const root = await show();
    const ids = items(root);
    expect(ids).toContain('commands:list');
    expect(ids).toContain('commands:claim');
    expect(ids.some((id) => id.startsWith('editor:'))).toBe(true);
    expect(ids.some((id) => id.startsWith('workflows:'))).toBe(true);
    expect(ids.some((id) => id.startsWith('app:'))).toBe(true);
    expect(ids.indexOf('commands:list')).toBeLessThan(ids.findIndex((id) => id.startsWith('editor:')));
    expect(root.querySelector('[data-lookup-source=commands]')).not.toBeNull();
  });

  it('finds an entry by a word and says when nothing fits', async () => {
    const root = await show();
    type(root, 'claim');
    expect(items(root)).toContain('commands:claim');
    expect(items(root).length).toBeLessThan(60);
    type(root, 'zzqxjv-no-such-word');
    expect(items(root)).toEqual([]);
    expect(root.querySelector('[data-lookup-none]')!.textContent).toContain('zzqxjv-no-such-word');
  });

  it('narrows to one source', async () => {
    const root = await show();
    click(root.querySelector('[data-lookup-source=commands]')!);
    expect(items(root).every((id) => id.startsWith('commands:'))).toBe(true);
  });

  it('shows a command as code and copies it with one click', async () => {
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    const root = await show();
    click(root.querySelector('[data-lookup-item="commands:claim"]')!);
    const text = root.querySelector<HTMLElement>('[data-lookup-text="commands:claim"]')!;
    expect(text.tagName).toBe('PRE');
    expect(text.getAttribute('translate')).toBe('no');
    click(root.querySelector('[data-lookup-copy=command]')!);
    await settle();
    expect(write).toHaveBeenCalledWith('tasks claim');
    expect(root.querySelector('[data-lookup-said]')!.textContent).toBe('Copied');
  });

  it('says so when the clipboard refuses', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => Promise.reject(new Error('no')) }, configurable: true });
    const root = await show();
    click(root.querySelector('[data-lookup-item="commands:claim"]')!);
    click(root.querySelector('[data-lookup-copy=command]')!);
    await settle();
    expect(root.querySelector('[data-lookup-said]')!.textContent).toBe('Copy failed');
  });

  it('draws a document as Markdown and shows it as written on the switch', async () => {
    const root = await show();
    const first = items(root).find((id) => id.startsWith('workflows:'))!;
    click(root.querySelector(`[data-lookup-item="${first}"]`)!);
    const reader = root.querySelector<HTMLElement>(`[data-lookup-text="${first}"]`)!;
    expect(reader.tagName).toBe('DIV');
    expect(reader.querySelector('script, iframe')).toBeNull();
    click(root.querySelector('[data-lookup-mode=plain]')!);
    const plain = root.querySelector<HTMLElement>(`[data-lookup-text="${first}"]`)!;
    expect(plain.tagName).toBe('PRE');
    expect(plain.textContent!.length).toBeGreaterThan(20);
    click(root.querySelector('[data-lookup-mode=rendered]')!);
    expect(root.querySelector(`[data-lookup-text="${first}"]`)!.tagName).toBe('DIV');
  });

  it('never puts the text of a document into the page as HTML', async () => {
    const root = await show();
    // a section that names a tag in a code fence or a link must come out as text
    click(root.querySelector('[data-lookup-source=editor]')!);
    for (const id of items(root).slice(0, 25)) {
      click(root.querySelector(`[data-lookup-item="${id}"]`)!);
      expect(root.querySelector('[data-lookup-reader] script')).toBeNull();
      expect(root.querySelector('[data-lookup-reader] [onclick], [data-lookup-reader] [onerror]')).toBeNull();
    }
  });
});
