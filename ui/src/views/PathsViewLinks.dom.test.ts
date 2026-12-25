// @vitest-environment jsdom
// A learning point with links inside its text (a reading point with the pages of a book): the row shows the text
// without the targets, the links stand below it as small elements with their target on hover, folded under their
// count when there are more than four; only a web address is opened.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { PathDocument, PathEntry, PathNode, PathProgress } from '../lib/contract';
import PathsView from './PathsView.svelte';

type Made = ReturnType<typeof make>;

const progress = (p: Partial<PathProgress> = {}): PathProgress => ({ learned: 0, seen: 0, dropped: 0, open: 0, blocked: 0, total: 0, ...p });

function node(index: number, n: Partial<PathNode>): PathNode {
  return {
    index,
    line: index + 10,
    depth: 1,
    parent: 1,
    children: 0,
    mark: '[ ]',
    state: 'open',
    derived: 'open',
    closed: false,
    label: `point ${index}`,
    progress: progress({ open: 1, total: 1 }),
    ...n,
  };
}

const PDF = '../../../../Literatur/OS/Stallings.pdf';
const READ_FEW = `Lesen: [3.1 Prozess](${PDF}#page=132) · [Notes](https://example.org/os)`;
const READ_MANY = `Lesen: ${Array.from({ length: 12 }, (_, i) => `[5.${i + 1} Teil](${PDF}#page=${200 + i})`).join(' · ')}`;

function entry(): PathEntry {
  return {
    id: 'lib/lua',
    area: 'lib',
    slug: 'lua',
    title: 'Lua lernen',
    areas: [],
    summary: '',
    has_tree: true,
    points: 5,
    progress: progress({ learned: 1, open: 1, total: 2 }),
    xp: { earned: 20, possible: 50, open: 30, points: 2, missing: 0 },
    file: 'lib/ROADMAP/paths/lua.md',
    etag: 'e1',
    valid: true,
    problems: [],
  };
}

function doc(): PathDocument {
  return {
    kind: 'tasks.path',
    rev: 'r',
    digest: 'd',
    path: entry(),
    body: '',
    body_truncated: false,
    nodes: [
      node(1, { key: 'lua', depth: 0, parent: undefined, children: 2, state: undefined, mark: '', derived: 'partial' }),
      node(2, { key: 'syntax', mark: '[x]', state: 'learned', derived: 'learned', closed: true }),
      node(3, { key: 'tables' }),
      node(4, { key: 'week1', depth: 0, parent: undefined, label: READ_FEW }),
      node(5, { key: 'week2', depth: 0, parent: undefined, label: READ_MANY }),
      // the engine's `link` is the first link of the label, here a web address
      node(6, { key: 'week3', depth: 0, parent: undefined, label: '[Notes](https://example.org/os) und [Buch](x.pdf#page=3)', link: 'https://example.org/os' }),
    ],
    progress: progress({ learned: 1, open: 1, total: 2 }),
    xp: { earned: 20, possible: 50, open: 30, points: 2, missing: 0 },
    tree_problems: [],
  } as unknown as PathDocument;
}

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}

async function show(): Promise<{ m: Made; page: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = null;
  m.hub.doc = snapshot([], 'rev:1');
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [entry()], incomplete: [] };
  m.hub.pathDocs.set('lib/lua', doc());
  await m.app.start(null);
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(PathsView, { target: page, props: { app: m.app } });
  await settle();
  await vi.waitFor(() => expect(page.querySelector('[data-point="syntax"]')).not.toBeNull());
  return { m, page };
}

const point = (page: HTMLElement, key: string) => page.querySelector<HTMLElement>(`[data-point="${key}"]`)!;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('PathsView: points with many links', () => {
  it('shows the text of a point without the targets and its links below it, a web address as a link', async () => {
    const { page } = await show();
    const row = point(page, 'week1');
    expect(row.querySelector('.title-open')?.textContent).toBe('Lesen:');
    expect(row.querySelector('.title-open')?.getAttribute('aria-label')).toBe('Lesen: 3.1 Prozess · Notes');
    // never the target as written (the path, `#page=`); the file and the page stand in words for a screen reader
    expect(row.textContent).not.toContain('Literatur/OS');
    expect(row.textContent).not.toContain('#page=');
    const links = row.querySelector<HTMLElement>('[data-point-links]')!;
    expect(links.querySelector('details')).toBeNull();
    const local = links.querySelector<HTMLElement>('.chip.local')!;
    expect(local.textContent).toBe('3.1 Prozess');
    expect(local.closest('a')).toBeNull();
    // the file and the page are no hover-only `title`: the chip is a button (as the kit's Info button) whose hint popup
    // shows them, and they are part of its name, heard once: no description beside it (`data-hint-own`: the popup adds
    // none either)
    const where = 'Stallings.pdf, Seite 132 (eine Datei, die die Seite nicht öffnet)';
    expect(local.tagName).toBe('BUTTON');
    expect(local.getAttribute('type')).toBe('button');
    expect(local.hasAttribute('title')).toBe(false);
    expect(local.dataset.hint).toBe(where);
    expect(local.hasAttribute('data-hint-own')).toBe(true);
    expect(local.hasAttribute('aria-describedby')).toBe(false);
    expect(local.getAttribute('aria-label')).toBe(`3.1 Prozess, ${where}`);
    const web = links.querySelector<HTMLAnchorElement>('a.chip')!;
    expect([web.textContent, web.href, web.target]).toEqual(['Notes', 'https://example.org/os', '_blank']);
  });

  it('asks the hub to open a PDF, by the number of the link and never by its file', async () => {
    const { m, page } = await show();
    const chip = () => point(page, 'week1').querySelector<HTMLButtonElement>('.chip.local')!;
    // no folder is entered: the chip says what it said, a click where a folder is entered, and nothing is asked
    chip().click();
    await settle();
    expect(m.hub.linksOpened).toEqual([]);
    expect(m.app.toast?.kind).toBe('error');
    m.app.reading = { folders: [{ path: 'E:/books', there: true }], viewer: 'sumatra', viewers: ['system', 'sumatra'], max: 16 };
    await settle();
    expect(chip().getAttribute('aria-label')).toBe('3.1 Prozess, Stallings.pdf, Seite 132 (öffnet sich im Betrachter)');
    chip().click();
    await settle();
    expect(m.hub.linksOpened.at(-1)).toEqual({ kind: 'path', id: 'lib/lua', point: 4, link: 0, etag: 'e1' });
    // the second link of its label
    point(page, 'week3').querySelector<HTMLButtonElement>('.chip.local')!.click();
    await settle();
    expect(m.hub.linksOpened.at(-1)).toEqual({ kind: 'path', id: 'lib/lua', point: 6, link: 1, etag: 'e1' });
    // a hub that opens nothing (the web variant)
    m.app.reading = null;
    await settle();
    chip().click();
    await settle();
    expect(m.hub.linksOpened).toHaveLength(2);
    expect(chip().getAttribute('aria-label')).toContain('die Seite nicht öffnet');
  });

  it('opens a PDF once for a double click and for Enter held down', async () => {
    const { m, page } = await show();
    m.app.reading = { folders: [{ path: 'E:/books', there: true }], viewer: 'system', viewers: ['system'], max: 16 };
    await settle();
    const chip = point(page, 'week1').querySelector<HTMLButtonElement>('.chip.local')!;
    // the hub answers between the two clicks, so the request on its way holds nothing back
    for (const detail of [1, 2]) {
      chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
      await settle();
    }
    expect(m.hub.linksOpened).toHaveLength(1);
    // a held key repeats its keydown, and the browser turns each into a click unless it is prevented
    const down = (init: KeyboardEventInit): boolean => chip.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    expect(down({ key: 'Enter' })).toBe(true);
    expect(down({ key: 'Enter', repeat: true })).toBe(false);
    expect(down({ key: 'Tab', repeat: true })).toBe(true);
    // a click of the keyboard (`detail` 0) opens
    chip.click();
    await settle();
    expect(m.hub.linksOpened).toHaveLength(2);
  });

  it('folds more than four links under their count', async () => {
    const { page } = await show();
    const links = point(page, 'week2').querySelector<HTMLElement>('[data-point-links]')!;
    const fold = links.querySelector('details')!;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')?.textContent).toBe('12 Stellen');
    expect(fold.querySelectorAll('.chip')).toHaveLength(12);
    // every chip names its own page
    expect(fold.querySelectorAll('.chip.local')[11]?.getAttribute('aria-label')).toContain('Seite 211');
    // a label whose first link is a web address is no link on its own: its links stand below it
    const week3 = point(page, 'week3');
    expect(week3.querySelector('.label a')).toBeNull();
    expect(week3.querySelector('.title-open')?.textContent).toBe('und');
    expect(week3.querySelectorAll('[data-point-links] .chip')).toHaveLength(2);
    // a point without links inside has no list
    expect(point(page, 'tables').querySelector('[data-point-links]')).toBeNull();
  });
});
