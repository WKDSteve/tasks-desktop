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
  // the reference loads asynchronously: under load the fixed turns above can end before it is there
  for (let waited = 0; root.querySelector('[data-lookup-reader]') === null && waited < 5000; waited += 20) {
    await new Promise((r) => setTimeout(r, 20));
    flushSync();
  }
  return root;
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const x of mounted) void unmount(x);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'showDirectoryPicker');
  Reflect.deleteProperty(HTMLInputElement.prototype, 'webkitdirectory');
});

/** A folder handle with the Markdown files `files` (path -> text), as `showDirectoryPicker` hands it out. */
function folderOf(name: string, files: Record<string, string>) {
  const handle = (n: string, tree: Record<string, string>) => ({
    kind: 'directory' as const,
    name: n,
    async *values() {
      for (const [k, v] of Object.entries(tree)) yield { kind: 'file' as const, name: k, getFile: async () => ({ size: v.length, text: async () => v }) };
    },
  });
  return handle(name, files);
}
const pick = (result: unknown): void => {
  Object.defineProperty(globalThis, 'showDirectoryPicker', {
    configurable: true,
    value: async () => {
      if (result instanceof Error || result instanceof DOMException) throw result;
      return result;
    },
  });
};

/** A browser without a picker whose input takes a folder (Firefox, Safari): a click on it answers with `event` and `files`. */
const input = (event: 'change' | 'cancel', files: Record<string, string> = {}): void => {
  Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', { configurable: true, writable: true, value: false });
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    const list = Object.entries(files).map(([path, text]) => ({
      name: path.split('/').pop(),
      size: text.length,
      webkitRelativePath: path,
      arrayBuffer: async () => new TextEncoder().encode(text).buffer,
    }));
    Object.defineProperty(this, 'files', { configurable: true, value: list });
    this.dispatchEvent(new Event(event));
  });
};

/** The entry of an id: found by comparing, not by a selector (an id is a heading of a document and may hold quotes). */
const entry = (root: HTMLElement, id: string): HTMLElement =>
  [...root.querySelectorAll<HTMLElement>('[data-lookup-item]')].find((b) => b.dataset.lookupItem === id)!;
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
    expect(ids.indexOf('commands:list')).toBeLessThan(ids.findIndex((id) => id.startsWith('editor:')));
    expect(ids.findIndex((id) => id.startsWith('editor:'))).toBeLessThan(ids.findIndex((id) => id.startsWith('workflows:')));
    expect(root.querySelector('[data-lookup-source=commands]')).not.toBeNull();
    // the documents of this app come last, with the pinned engine behind the first page of the list (200 entries):
    // asked for by their source
    click(root.querySelector('[data-lookup-source=app]')!);
    expect(items(root).length).toBeGreaterThan(0);
    expect(items(root).every((id) => id.startsWith('app:'))).toBe(true);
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
    // a frame may come late on a loaded runner: the message must not wait for one
    vi.stubGlobal('requestAnimationFrame', () => 0);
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
    click(entry(root, first));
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
      click(entry(root, id));
      expect(root.querySelector('[data-lookup-reader] script')).toBeNull();
      expect(root.querySelector('[data-lookup-reader] [onclick], [data-lookup-reader] [onerror]')).toBeNull();
    }
  });
});

describe('the folder of the person', () => {
  it('reads the Markdown of a chosen folder into its own source, found by the search, and forgets it again', async () => {
    pick(folderOf('cheats', { 'git.md': '# Git cheats\n\n## Rebase\n\nuse zebrafish to rebase\n' }));
    const root = await show();
    click(root.querySelector('[data-lookup-folder-choose]')!);
    await settle();
    expect(root.querySelector('[data-lookup-folder-read]')!.textContent).toContain('cheats');
    expect(root.querySelector('[data-lookup-source=folder]')).not.toBeNull();
    type(root, 'zebrafish');
    expect(items(root)).toEqual([expect.stringMatching(/^folder:git\.md:/)]);
    click(root.querySelector('[data-lookup-item]')!);
    expect(root.querySelector('[data-lookup-reader]')!.textContent).toContain('zebrafish');
    click(root.querySelector('[data-lookup-folder-forget]')!);
    expect(root.querySelector('[data-lookup-source=folder]')).toBeNull();
    expect(items(root)).toEqual([]);
    expect(root.querySelector('[data-lookup-folder-choose]')).not.toBeNull();
  });

  it('draws what a folder holds as Markdown only: no tag of it reaches the page', async () => {
    pick(folderOf('evil', { 'x.md': '# X\n\n<script>window.__pwned = 1</script>\n\n<img src=x onerror="window.__pwned = 2">\n' }));
    const root = await show();
    click(root.querySelector('[data-lookup-folder-choose]')!);
    await settle();
    click(root.querySelector('[data-lookup-item^="folder:"]')!);
    const reader = root.querySelector('[data-lookup-reader]')!;
    expect(reader.querySelector('script, img, [onerror]')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('says nothing when the person closes the picker, and a failure when it breaks', async () => {
    pick(new DOMException('closed', 'AbortError'));
    let root = await show();
    click(root.querySelector('[data-lookup-folder-choose]')!);
    await settle();
    expect(root.querySelector('[data-lookup-folder-failed]')).toBeNull();
    expect(root.querySelector('[data-lookup-folder-read]')).toBeNull();
    document.body.replaceChildren();
    pick(new Error('no'));
    root = await show();
    click(root.querySelector('[data-lookup-folder-choose]')!);
    await settle();
    expect(root.querySelector('[data-lookup-folder-failed]')).not.toBeNull();
  });

  it('without a picker it takes the folder of an input, as in Firefox and Safari', async () => {
    input('change', { 'cheats/git.md': '# Git cheats\n\n## Rebase\n\nuse zebrafish to rebase\n', 'cheats/notes.txt': 'x' });
    const root = await show();
    click(root.querySelector('[data-lookup-folder-choose]')!);
    await settle();
    expect(root.querySelector('[data-lookup-folder-read]')!.textContent).toContain('1 files read from cheats');
    type(root, 'zebrafish');
    expect(items(root)).toEqual([expect.stringMatching(/^folder:git\.md:/)]);
    // the input is gone from the page once it answered
    expect(document.querySelector('input[type=file]')).toBeNull();
  });

  it('without a picker it says why there is no folder, and nothing when the dialog was closed', async () => {
    input('cancel');
    const root = await show();
    const choose = async (): Promise<string | undefined> => {
      click(root.querySelector('[data-lookup-folder-choose]')!);
      await settle();
      return root.querySelector<HTMLElement>('[data-lookup-folder-refused]')?.dataset.lookupFolderRefused;
    };
    expect(await choose()).toBeUndefined();
    expect(root.querySelector('[data-lookup-folder-failed]')).toBeNull();
    vi.restoreAllMocks();
    input('change', { 'git.md': '# single file\n' });
    expect(await choose()).toBe('no_paths');
    vi.restoreAllMocks();
    input('change');
    expect(await choose()).toBe('nothing');
    // the next good choice takes the message away
    vi.restoreAllMocks();
    input('change', { 'cheats/git.md': '# Git\n' });
    expect(await choose()).toBeUndefined();
    expect(root.querySelector('[data-lookup-folder-read]')).not.toBeNull();
  });

  it('names a browser that cannot read a folder, and offers no button', async () => {
    const root = await show();
    expect(root.querySelector('[data-lookup-folder-choose]')).toBeNull();
    expect(root.querySelector('[data-lookup-folder-unsupported]')).not.toBeNull();
  });
});

describe('the list and the reader stay quiet and short', () => {
  it('does not make the reader a live region: only the short count line is one', async () => {
    const root = await show();
    expect(root.querySelector('[data-lookup-reader]')!.closest('[aria-live]')).toBeNull();
    expect(root.querySelector('[data-lookup-reader] [aria-live]')).toBeNull();
    expect(root.querySelector('[data-lookup-count]')!.getAttribute('role')).toBe('status');
  });

  it('draws a first page of a big folder and shows more on a click', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 450; i += 1) files[`n${String(i).padStart(3, '0')}.md`] = `# Note ${i}\n\nzebrafish ${i}\n`;
    pick(folderOf('big', files));
    const root = await show();
    click(root.querySelector('[data-lookup-folder-choose]')!);
    await settle();
    type(root, 'zebrafish');
    expect(items(root).length).toBe(200);
    expect(root.querySelector('[data-lookup-limited]')!.textContent).toContain('200');
    expect(root.querySelector('[data-lookup-limited]')!.textContent).toContain('450');
    click(root.querySelector('[data-lookup-more]')!);
    expect(items(root).length).toBe(400);
    type(root, 'zebrafish 1');
    expect(items(root).length).toBeLessThanOrEqual(200);
    expect(root.querySelector('[data-lookup-more]')).toBeNull();
  });
});
