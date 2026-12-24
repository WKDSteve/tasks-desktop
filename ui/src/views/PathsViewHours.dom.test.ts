// @vitest-environment jsdom
// The hours of a learning path (capability `path_hours`): planned and done at each point that carries them, a parent
// too, and the sessions of the path as a table. Every figure is the engine's (`tasks.path`).
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { PathDocument, PathNode } from '../lib/contract';
import PathsView from './PathsView.svelte';

const progress = { learned: 0, seen: 0, dropped: 0, open: 1, blocked: 0, total: 1 };
const node = (index: number, n: Partial<PathNode>): PathNode => ({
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
  progress,
  ...n,
});
const entry = {
  id: 'lib/lua',
  area: 'lib',
  slug: 'lua',
  title: 'Lua lernen',
  areas: [],
  summary: '',
  has_tree: true,
  points: 4,
  progress,
  file: 'lib/ROADMAP/paths/lua.md',
  etag: 'e1',
  valid: true,
  problems: [],
};
const hours = { planned_min: 4, planned_max: 6, done: 2.5, open_min: 1.5, open_max: 3.5 };

let mounted: ReturnType<typeof mount> | undefined;
let stop: (() => void) | undefined;
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  stop?.();
  document.body.replaceChildren();
});

async function show(lang: 'en' | 'de', schedule?: PathDocument['schedule']): Promise<HTMLElement> {
  const m = make({ token: 't' });
  stop = () => m.app.stop();
  m.hub.capabilities = null;
  m.hub.doc = snapshot([], 'rev:1');
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [entry], incomplete: [] } as never;
  m.hub.pathDocs.set('lib/lua', {
    kind: 'tasks.path',
    rev: 'r',
    digest: 'd',
    path: entry,
    body: '',
    body_truncated: false,
    nodes: [
      node(1, { key: 'week', depth: 0, parent: undefined, children: 3, h: { min: 4, max: 6 }, done_h: 2.5 }),
      node(2, { key: 'plan', h: { min: 2, max: 2 } }),
      node(3, { key: 'done', done_h: 0 }),
      node(4, { key: 'none' }),
    ],
    progress,
    tree_problems: [],
    ...(schedule ? { schedule } : {}),
  } as unknown as PathDocument);
  await m.app.start(null);
  await m.app.setLang(lang);
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(PathsView, { target: page, props: { app: m.app } });
  await tick();
  flushSync();
  await vi.waitFor(() => expect(page.querySelector('[data-point="week"]')).not.toBeNull());
  return page;
}
const text = (page: HTMLElement, key: string) =>
  [...page.querySelectorAll('[data-hours]')].find((e) => e.closest('[data-point]')?.getAttribute('data-point') === key)?.textContent;

describe('the hours of a learning path', () => {
  it('stand at the points that carry them, in the language of the page', async () => {
    const page = await show('en');
    expect(text(page, 'week')).toBe('4–6 h planned · 2.5 h done');
    expect(text(page, 'plan')).toBe('2 h planned');
    expect(text(page, 'done')).toBe('0 h done');
    expect(text(page, 'none')).toBeUndefined();
    expect(page.querySelector('[data-path-schedule]')).toBeNull();
  });

  it('are a table of sessions when the engine gives a schedule', async () => {
    const page = await show('de', [
      { ...hours, index: 1, key: 'week', label: 'Woche 1', result: 'eine Shell', state: 'partial', closed: 1, total: 3 },
      { ...hours, planned_min: 2, planned_max: 2, done: 0, index: 2, label: 'Woche 2', state: 'open', closed: 0, total: 1 },
    ]);
    expect(text(page, 'week')).toBe('4–6 h geplant · 2,5 h geleistet');
    expect(page.querySelector('[data-path-schedule] summary')?.textContent).toBe('Sitzungen (2)');
    const rows = [...page.querySelectorAll('[data-path-schedule] tbody tr')].map((r) =>
      [...r.children].map((c) => c.textContent?.replace(/\s+/g, ' ').trim()),
    );
    expect(rows[0]?.slice(0, 3)).toEqual(['Woche 1', '4–6 h', '2,5 h']);
    expect(rows[0]?.[4]).toBe('eine Shell');
    expect(rows[1]?.slice(0, 3)).toEqual(['Woche 2', '2 h', '0 h']);
  });
});
