// @vitest-environment jsdom
// Optional subtrees of a learning path (capability `optional_points`): the point that begins one says "optional" and
// its subtree is muted, and the figures of the optional points stand apart from the progress, in the path and in the
// list. Which points are optional and what they count is the engine's (`tasks.path`, `tasks.paths`); without the
// fields (an older engine) nothing of it is drawn.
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

const OPTIONAL = { progress: progress({ learned: 2, dropped: 1, open: 5, total: 8 }), xp: { earned: 10, possible: 70, open: 60, points: 7, missing: 0 } };

function entry(withOptional: boolean): PathEntry {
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
    ...(withOptional ? { optional: OPTIONAL } : {}),
    file: 'lib/ROADMAP/paths/lua.md',
    etag: 'e1',
    valid: true,
    problems: [],
  };
}

function doc(withOptional: boolean): PathDocument {
  const opt = withOptional ? ({ optional: true } as const) : {};
  return {
    kind: 'tasks.path',
    rev: 'r',
    digest: 'd',
    path: entry(withOptional),
    body: '',
    body_truncated: false,
    nodes: [
      // the engine leaves the optional points below a parent out of its progress and gives them apart (capability
      // `optional_node_progress`)
      node(1, {
        key: 'lua',
        depth: 0,
        parent: undefined,
        children: 2,
        state: undefined,
        mark: '',
        derived: 'partial',
        ...(withOptional ? { optional_progress: progress({ learned: 1, open: 2, total: 3 }) } : {}),
      }),
      node(2, { key: 'syntax', mark: '[x]', state: 'learned', derived: 'learned', closed: true }),
      node(3, { key: 'tables' }),
      node(4, { key: 'books', depth: 0, parent: undefined, children: 1, state: undefined, mark: '', derived: 'open', ...opt }),
      node(5, { key: 'pil', depth: 1, parent: 4, ...opt }),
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

async function show(withOptional: boolean): Promise<{ m: Made; page: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = null;
  m.hub.doc = snapshot([], 'rev:1');
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [entry(withOptional)], incomplete: [] };
  m.hub.pathDocs.set('lib/lua', doc(withOptional));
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

describe('PathsView: optional subtrees', () => {
  it('shows the optional points below a parent apart from its count, as the engine counts them', async () => {
    const { page } = await show(true);
    const lua = point(page, 'lua');
    expect(lua.querySelector('.count:not([data-optional-count])')?.textContent).toBe('0 gelernt · 0 angeschaut · 0 entfällt · 1 offen');
    expect(lua.querySelector('[data-optional-count]')?.textContent).toBe(' · optional 1/3 gelernt');
    // a parent without optional points below it has no such count
    expect(point(page, 'books').querySelector('[data-optional-count]')).toBeNull();
  });

  it('says "optional" once at the start of an optional subtree and mutes the whole subtree', async () => {
    const { page } = await show(true);
    expect(point(page, 'books').querySelector('[data-optional-point]')?.textContent).toBe('optional');
    // what optional means is no hover-only `title`: the badge is a button whose hint popup says it, and that is its one
    // description (a hidden text; `data-hint-own`: the popup adds none)
    const badge = point(page, 'books').querySelector<HTMLElement>('[data-optional-point]')!;
    expect(badge.tagName).toBe('BUTTON');
    expect(badge.hasAttribute('title')).toBe(false);
    expect(badge.dataset.hint).toContain('Fortschritt');
    expect(badge.hasAttribute('data-hint-own')).toBe(true);
    const meaning = document.getElementById(badge.getAttribute('aria-describedby')!)!;
    expect(meaning.hidden).toBe(true);
    expect(meaning.textContent).toBe(badge.dataset.hint);
    // the point below an optional one is muted but not labelled again
    expect(point(page, 'pil').querySelector('[data-optional-point]')).toBeNull();
    expect(point(page, 'pil').classList.contains('optional')).toBe(true);
    expect(point(page, 'books').classList.contains('optional')).toBe(true);
    expect(point(page, 'tables').classList.contains('optional')).toBe(false);
    expect(point(page, 'lua').querySelector('[data-optional-point]')).toBeNull();
  });

  it('shows the optional points and their XP apart from the progress, in the path and in the list', async () => {
    const { m, page } = await show(true);
    // learned of the ones that count: the dropped one is left out (8 - 1)
    expect(page.querySelector('[data-optional]')?.textContent).toBe('optional 2/7 gelernt · 10 XP');
    expect(page.querySelector('[data-progress]')?.getAttribute('aria-label')).not.toContain('optional');
    expect(page.querySelector('[data-path="lib/lua"]')?.textContent).toContain('optional 2/7 gelernt · 10 XP');
    // the XP of the optional points go with the switch of XP; the count stays
    m.app.setGamification(false);
    await settle();
    expect(page.querySelector('[data-optional]')?.textContent).toBe('optional 2/7 gelernt');
  });

  it('draws nothing of it without the fields of optional_points (an older engine)', async () => {
    const { page } = await show(false);
    expect(page.querySelector('[data-optional]')).toBeNull();
    expect(page.querySelector('[data-optional-point]')).toBeNull();
    expect(page.querySelector('.point.optional')).toBeNull();
    expect(page.querySelector('[data-path="lib/lua"]')?.textContent).not.toContain('optional');
  });
});
