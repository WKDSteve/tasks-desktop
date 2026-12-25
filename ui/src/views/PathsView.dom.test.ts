// @vitest-environment jsdom
// The view of the learning paths in a DOM, with its effects running: it reads the paths and the chosen path, sends what
// the person chose as the engine's operation (on the version read), asks for a reason before it sends one that needs it,
// says a conflict and reads the path again after every write. The rules (states, progress, promote) are the engine's.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { PathDocument, PathNode, PathProgress, Result } from '../lib/contract';
import { task } from '../lib/fixtures';
import PathsView from './PathsView.svelte';

type Made = ReturnType<typeof make>;

const progress = (p: Partial<PathProgress> = {}): PathProgress => ({ learned: 0, seen: 0, dropped: 0, open: 0, blocked: 0, total: 0, ...p });

function node(index: number, n: Partial<PathNode>): PathNode {
  return {
    index,
    line: index + 10,
    depth: 0,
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

const ENTRY = {
  id: 'lib/lua',
  area: 'lib',
  slug: 'lua',
  title: 'Lua lernen',
  areas: [],
  summary: '',
  has_tree: true,
  points: 5,
  progress: progress({ learned: 1, seen: 0, dropped: 0, open: 2, total: 3 }),
  file: 'lib/ROADMAP/paths/lua.md',
  etag: 'e1',
  valid: true,
  problems: [],
};

function doc(etag = 'e1', nodes?: PathNode[]): PathDocument {
  return {
    kind: 'tasks.path',
    rev: 'r',
    digest: 'd',
    path: { ...ENTRY, etag },
    body: '',
    body_truncated: false,
    nodes: nodes ?? [
      node(1, { key: 'lua', children: 3, state: undefined, mark: '', derived: 'partial', progress: progress({ learned: 1, open: 2, total: 3 }) }),
      node(2, { key: 'manual', parent: 1, depth: 1, mark: '[x]', state: 'learned', derived: 'learned', closed: true, label: '[Manual](https://www.lua.org/manual/5.4/)', link: 'https://www.lua.org/manual/5.4/', note: 'Rangfolge merken' }),
      node(3, { key: 'meta', parent: 1, depth: 1 }),
      node(4, { key: 'cc', parent: 1, depth: 1, state: undefined, derived: 'open', promoted: 'lib/c-compiler' }),
    ],
    progress: progress({ learned: 1, open: 2, total: 3 }),
    tree_problems: [],
  } as unknown as PathDocument;
}

/** The path after another program added a parent with one point above everything: every index moves by two. */
function shifted(): PathDocument {
  const moved = doc().nodes.map((n) => ({ ...n, index: n.index + 2, line: n.line + 2, ...(n.parent !== undefined ? { parent: n.parent + 2 } : {}) }));
  return doc('e2', [
    node(1, { key: 'intro2', children: 1, state: undefined, mark: '', derived: 'open' }),
    node(2, { key: 'under', parent: 1, depth: 1 }),
    ...moved,
  ]);
}

// jsdom has no dialog that opens beside the page (the player of a recording)
HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) {
  this.open = true;
};

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}

async function show(first: PathDocument = doc()): Promise<{ m: Made; page: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = null;
  m.hub.doc = snapshot([task('lib/c-compiler', { status: 'doing' })], 'rev:1');
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [ENTRY], incomplete: [] };
  m.hub.pathDocs.set('lib/lua', first);
  await m.app.start(null);
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(PathsView, { target: page, props: { app: m.app } });
  await settle();
  await vi.waitFor(() => expect(page.querySelector('[data-point="manual"]')).not.toBeNull());
  return { m, page };
}

const point = (page: HTMLElement, key: string) => page.querySelector<HTMLElement>(`[data-point="${key}"]`)!;
const sentOps = (m: Made) => m.hub.sent.flatMap((r) => r.ops);

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('PathsView', () => {
  it('names the problems of the tree with their line, point and text, drawn as text', async () => {
    const d = doc();
    (d as unknown as { tree_problems: unknown[] }).tree_problems = [
      { code: 'duplicate_key', line: 14, key: 'meta', message: 'the key meta is used twice' },
      { code: 'bad_mark', line: 17, message: '<img src=x onerror=alert(1)> is no mark' },
    ];
    const { page } = await show(d);
    const box = page.querySelector<HTMLDetailsElement>('details[data-tree-problems]')!;
    expect(box).not.toBeNull();
    expect(box.open).toBe(false);
    expect(box.querySelector('summary')!.textContent).toBe('Der Baum hat 2 Probleme');
    const items = [...box.querySelectorAll('li')];
    expect(items.map((li) => li.dataset.problem)).toEqual(['duplicate_key', 'bad_mark']);
    expect(items[0]!.querySelector('.where')!.textContent).toBe('Zeile 14 · Punkt meta');
    expect(items[0]!.querySelector('.what')!.textContent).toBe('the key meta is used twice');
    expect(items[1]!.querySelector('.where')!.textContent).toBe('Zeile 17');
    expect(items[1]!.querySelector('.what')!.textContent).toBe('<img src=x onerror=alert(1)> is no mark');
    expect(box.querySelector('img')).toBeNull();
    // Text of the engine in another direction of writing cannot turn the line and the point around.
    expect(items[0]!.querySelector('bdi[data-problem-key]')!.textContent).toBe('Punkt meta');
    expect(items[0]!.querySelector('.what')!.tagName).toBe('BDI');
  });

  it('shows the text of the path above its tree as text, with no picture from the net', async () => {
    const d = doc();
    (d as unknown as { body: string }).body =
      'Warum dieser Pfad.\n\n<img src=x onerror=alert(1)>\n\n## Selbstcheck\n\nWas ist eine Tabelle?\n\n![Bild](https://example.com/x.png)\n\n## Lernpunkte\n\n- [ ] Lua {#lua}\n';
    const { page } = await show(d);
    const text = page.querySelector<HTMLElement>('[data-path-text]')!;
    expect(text).not.toBeNull();
    expect(text.textContent).toContain('Warum dieser Pfad.');
    expect(text.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(text.querySelector('h4')?.textContent).toBe('Selbstcheck');
    // A picture from the net is not loaded: the page draws only its description.
    expect(text.querySelector('img')).toBeNull();
    // The points are not drawn a second time as text.
    expect(text.textContent).not.toContain('Lua {#lua}');
    expect(page.querySelector('[data-path-text-cut]')).toBeNull();
  });

  it('makes a place of a recording in the text of a path in its folder form a button that reads the recording of the path', async () => {
    const d = doc();
    (d as unknown as { body: string }).body = 'Die Einführung ab [01:30](assets/videos/intro.webm#t=90).\n\n## Lernpunkte\n\n- [ ] Lua {#lua}\n';
    (d.path as { folder?: boolean }).folder = true;
    const { m, page } = await show(d);
    const place = page.querySelector<HTMLButtonElement>('[data-path-text] button[data-recording]')!;
    expect(`${place.textContent} ${place.dataset.at}`).toBe('01:30 90');
    expect(m.hub.mediaReads).toEqual([]);
    place.click();
    await vi.waitFor(() => expect(m.hub.mediaReads).toEqual(['path lib/lua assets/videos/intro.webm bytes=0-']));
  });

  it('leaves the place its words in a path that is one file', async () => {
    const d = doc();
    (d as unknown as { body: string }).body = 'Die Einführung ab [01:30](assets/videos/intro.webm#t=90).\n\n## Lernpunkte\n\n- [ ] Lua {#lua}\n';
    const { page } = await show(d);
    expect(page.querySelector('[data-path-text] button[data-recording]')).toBeNull();
    expect(page.querySelector('[data-path-text]')?.textContent).toContain('01:30');
  });

  it('says that a text the engine cut short ends there', async () => {
    const d = doc();
    (d as unknown as { body: string; body_truncated: boolean }).body = 'Ein sehr langer Text';
    (d as unknown as { body_truncated: boolean }).body_truncated = true;
    const { page } = await show(d);
    expect(page.querySelector('[data-path-text]')!.textContent).toContain('Ein sehr langer Text');
    expect(page.querySelector('[data-path-text-cut]')?.textContent).toContain('gekürzt');
  });

  it('shows no text block for a path whose body is only its tree', async () => {
    const { page } = await show();
    expect(page.querySelector('[data-path-text]')).toBeNull();
    expect(page.querySelector('[data-path-text-cut]')).toBeNull();
  });

  it('says one problem in the singular', async () => {
    const d = doc();
    (d as unknown as { tree_problems: unknown[] }).tree_problems = [{ code: 'bad_mark', line: 12, message: 'no mark' }];
    const { page } = await show(d);
    expect(page.querySelector('[data-tree-problems] summary')!.textContent).toBe('Der Baum hat 1 Problem');
  });

  it('shows no problems box for a tree without problems', async () => {
    const { page } = await show();
    expect(page.querySelector('[data-tree-problems]')).toBeNull();
  });

  it('chooses the first path, draws the tree, and the parent and the promoted point have no mark to click', async () => {
    const { m, page } = await show();
    expect(m.app.pathChoice).toBe('lib/lua');
    expect(m.hub.pathCalls).toContain('path lib/lua');
    expect(point(page, 'lua').querySelector('button.mark')).toBeNull();
    expect(point(page, 'cc').querySelector('button.mark')).toBeNull();
    expect(point(page, 'meta').querySelector('button.mark')).not.toBeNull();
    // The link opens in a new tab without a referrer; its text is the link's text, not the Markdown.
    const link = point(page, 'manual').querySelector<HTMLAnchorElement>('a')!;
    expect(link.textContent).toBe('Manual');
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noreferrer');
    expect(point(page, 'manual').querySelector('.note')?.textContent).toBe('Rangfolge merken');
    // The promoted point shows its task and the task's status from the list.
    expect(point(page, 'cc').querySelector('.promoted')?.textContent).toContain('lib/c-compiler');
  });

  it('shows a point another view asks for: its parent unfolds, it takes the focus, and the wish is forgotten', async () => {
    // jsdom has no layout: the scroll is only counted.
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const { m, page } = await show();
    point(page, 'lua').querySelector<HTMLButtonElement>('button.fold')!.click();
    await settle();
    expect(page.querySelector('[data-point="meta"]')).toBeNull();
    m.app.openPath('lib/lua', 'meta');
    await settle();
    await vi.waitFor(() => expect(document.activeElement?.closest('[data-point]')?.getAttribute('data-point')).toBe('meta'));
    expect(m.app.pathPoint).toBeNull();
    expect(scrolled).toHaveBeenCalledWith({ block: 'center' });
    // A point the path does not have is forgotten all the same, nothing else moves.
    m.app.openPath('lib/lua', 'gone');
    await settle();
    expect(m.app.pathPoint).toBeNull();
  });

  it('focuses the asked point also when the path is read before the list of the paths (the tree waits for that list)', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const m = make({ token: 't' });
    made = m;
    m.hub.capabilities = null;
    m.hub.doc = snapshot([task('lib/c-compiler', { status: 'doing' })], 'rev:1');
    m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [ENTRY], incomplete: [] };
    m.hub.pathDocs.set('lib/lua', doc());
    // Under load the answer of the list came after the path's (seen in e2e/learn-steps.spec.ts, "Enter opens the point").
    let listGo!: () => void;
    m.hub.pathsGates.push(new Promise<void>((resolve) => (listGo = resolve)));
    await m.app.start(null);
    m.app.openPath('lib/lua', 'meta');
    const page = document.createElement('div');
    document.body.append(page);
    mounted = mount(PathsView, { target: page, props: { app: m.app } });
    await settle();
    expect(m.hub.pathCalls).toContain('path lib/lua');
    expect(page.querySelector('[data-point="meta"]')).toBeNull();
    listGo();
    await settle();
    await vi.waitFor(() => expect(document.activeElement?.closest('[data-point]')?.getAttribute('data-point')).toBe('meta'));
    expect(m.app.pathPoint).toBeNull();
  });

  it('drops an asked point when the area filter hides every path, so a later change of the filter does not jump to it', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const { m, page } = await show();
    m.app.filter = { ...m.app.filter, areas: ['elsewhere'] };
    await settle();
    await vi.waitFor(() => expect(page.querySelector('.scope-note')).not.toBeNull());
    // "Open in the path" while nothing is shown: there is no tree to show the point in.
    m.app.openPath('lib/lua', 'meta');
    await settle();
    await vi.waitFor(() => expect(m.app.pathPoint).toBeNull());
    // Much later the filter is changed: the page does not jump to the point.
    m.app.filter = { ...m.app.filter, areas: [] };
    await settle();
    await vi.waitFor(() => expect(page.querySelector('button.pick[data-path="lib/lua"]')).not.toBeNull());
    await settle();
    expect(document.activeElement?.closest('[data-point="meta"]')).toBeNull();
    expect(m.app.pathPoint).toBeNull();
  });

  it('asks before it closes a point under {safety}, sends ack only after yes, and cancel sends nothing', async () => {
    const { m, page } = await show();
    const safe = doc('e1', [
      node(1, { key: 'lua', children: 2, state: undefined, mark: '', derived: 'open', progress: progress({ open: 2, total: 2 }) }),
      node(2, { key: 'drv', parent: 1, depth: 1, safety: true, label: 'Load a driver' }),
      node(3, { key: 'plain', parent: 1, depth: 1 }),
    ]);
    m.hub.pathDocs.set('lib/lua', safe);
    m.app.writes += 1;
    await settle();
    await vi.waitFor(() => expect(page.querySelector('[data-point="drv"]')).not.toBeNull());
    expect(point(page, 'drv').querySelector('.safety-point')?.textContent).toContain('Sicherheit');
    point(page, 'drv').querySelector<HTMLButtonElement>('button.mark')!.click();
    await settle();
    const ask = point(page, 'drv').querySelector<HTMLElement>('.safety-ask')!;
    expect(ask.textContent).toContain('Load a driver betrifft die Sicherheit. Als gelernt markieren?');
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('safety-no-2'));
    expect(sentOps(m)).toEqual([]);
    [...ask.querySelectorAll('button')].find((b) => b.textContent === 'Abbrechen')!.click();
    await settle();
    expect(point(page, 'drv').querySelector('.safety-ask')).toBeNull();
    expect(sentOps(m)).toEqual([]);
    point(page, 'drv').querySelector<HTMLButtonElement>('button.mark')!.click();
    await settle();
    [...point(page, 'drv').querySelectorAll('.safety-ask button')].find((b) => b.textContent === 'Ja, markieren')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'lib/lua', point: 'drv', state: 'learned', ack: true, if_match: 'e1' }]);
    // A point without the mark is ticked at once, without ack.
    point(page, 'plain').querySelector<HTMLButtonElement>('button.mark')!.click();
    await settle();
    expect(sentOps(m).at(-1)).toEqual({ op: 'node_set', id: 'lib/lua', point: 'plain', state: 'learned', if_match: 'e1' });
  });

  it('folds a parent: its points go, and come back', async () => {
    const { page } = await show();
    const fold = point(page, 'lua').querySelector<HTMLButtonElement>('button.fold')!;
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    fold.click();
    await settle();
    expect(page.querySelector('[data-point="manual"]')).toBeNull();
    expect(point(page, 'lua').querySelector('button.fold')?.getAttribute('aria-expanded')).toBe('false');
    point(page, 'lua').querySelector<HTMLButtonElement>('button.fold')!.click();
    await settle();
    expect(page.querySelector('[data-point="manual"]')).not.toBeNull();
  });

  it('a click on the mark ticks the point learned on the version read, and the path is read again', async () => {
    const { m, page } = await show();
    const before = m.hub.pathCalls.length;
    point(page, 'meta').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'lib/lua', point: 'meta', state: 'learned', if_match: 'e1' }]));
    await vi.waitFor(() => expect(m.hub.pathCalls.length).toBeGreaterThan(before));
  });

  it('seen asks for a reason first: without one nothing is sent, with one it is', async () => {
    const { m, page } = await show();
    const menu = point(page, 'meta').querySelector<HTMLElement>('[data-choice="point"]')!;
    menu.querySelector<HTMLElement>('summary')!.click();
    await settle();
    const seen = [...menu.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Angeschaut'))!;
    seen.click();
    await settle();
    const form = point(page, 'meta').querySelector<HTMLFormElement>('form.edit')!;
    expect(form).not.toBeNull();
    form.requestSubmit();
    await settle();
    expect(sentOps(m)).toEqual([]);
    expect(point(page, 'meta').querySelector('[role="alert"]')?.textContent).toBe('Ein Grund ist nötig.');
    const input = form.querySelector<HTMLInputElement>('input')!;
    input.value = '  nur Kap. 1 ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    form.requestSubmit();
    await vi.waitFor(() =>
      expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'lib/lua', point: 'meta', state: 'seen', reason: 'nur Kap. 1', if_match: 'e1' }]),
    );
  });

  it('a note is written with node_set on the version read', async () => {
    const { m, page } = await show();
    const menu = point(page, 'manual').querySelector<HTMLElement>('[data-choice="point"]')!;
    menu.querySelector<HTMLElement>('summary')!.click();
    await settle();
    [...menu.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Notiz bearbeiten'))!.click();
    await settle();
    const form = point(page, 'manual').querySelector<HTMLFormElement>('form.edit')!;
    const area = form.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(area.value).toBe('Rangfolge merken');
    area.value = 'Rangfolge merken\r\nund ^';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    form.requestSubmit();
    await vi.waitFor(() =>
      expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'lib/lua', point: 'manual', note: 'Rangfolge merken\nund ^', if_match: 'e1' }]),
    );
  });

  it('a conflict is said under the tree, and the path is read again', async () => {
    const { m, page } = await show();
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [{ n: 1, op: 'failed', ok: false, error: { code: 'conflict', message: 'etag' } }],
    } as unknown as Result;
    m.hub.pathDocs.set('lib/lua', doc('e2'));
    point(page, 'meta').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(page.querySelector('p.conflict')).not.toBeNull());
    // The next change goes on the version read after the conflict.
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
    await settle();
    point(page, 'meta').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(sentOps(m).at(-1)).toMatchObject({ op: 'node_set', point: 'meta', if_match: 'e2' }));
  });

  it('promote makes a task of the point and opens it', async () => {
    const { m, page } = await show();
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [{ n: 1, op: 'new', ok: true, id: 'lib/c-compiler', outcome: 'created' }],
    } as unknown as Result;
    const menu = point(page, 'meta').querySelector<HTMLElement>('[data-choice="point"]')!;
    menu.querySelector<HTMLElement>('summary')!.click();
    await settle();
    [...menu.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('eigene Task'))!.click();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'promote', container: 'lib/lua', point: 'meta', if_match: 'e1' }]));
    await vi.waitFor(() => expect(m.app.selectedId).toBe('lib/c-compiler'));
    expect(m.app.view).toBe('list');
  });

  const choose = async (page: HTMLElement, key: string, text: string): Promise<void> => {
    const menu = point(page, key).querySelector<HTMLElement>('[data-choice="point"]')!;
    menu.querySelector<HTMLElement>('summary')!.click();
    await settle();
    [...menu.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes(text))!.click();
  };

  it('takes the promotion of a point back from its menu, on the version read, and the toast promotes it again', async () => {
    const { m, page } = await show();
    // A point that is no task has no such entry.
    const plain = point(page, 'meta').querySelector<HTMLElement>('[data-choice="point"]')!;
    plain.querySelector<HTMLElement>('summary')!.click();
    await settle();
    expect([...plain.querySelectorAll('button')].some((b) => b.textContent?.includes('Beförderung zurücknehmen'))).toBe(false);
    plain.querySelector<HTMLElement>('summary')!.click();
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [{ n: 1, op: 'unpromote', ok: true, id: 'lib/c-compiler', outcome: 'removed', container: 'lib/lua' }],
    } as unknown as Result;
    await choose(page, 'cc', 'Beförderung zurücknehmen');
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'unpromote', container: 'lib/lua', point: 'cc', if_match: 'e1' }]));
    // The engine names no inverse of `unpromote`: the way back is the promotion of the same point, on no version.
    await vi.waitFor(() => expect(m.app.toast?.undo).toEqual([{ op: 'promote', container: 'lib/lua', point: 'cc' }]));
    // The toast's way back is sent as it stands.
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [{ n: 1, op: 'new', ok: true, id: 'lib/c-compiler', outcome: 'created' }],
    } as unknown as Result;
    await m.app.undo();
    expect(sentOps(m).at(-1)).toEqual({ op: 'promote', container: 'lib/lua', point: 'cc' });
  });

  it('takes the promotion back for a task with a priority, and offers no way back that would lose it', async () => {
    const { m, page } = await show();
    m.hub.doc = snapshot([task('lib/c-compiler', { status: 'open', prio: 1 })], 'rev:2');
    await m.app.refresh();
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [{ n: 1, op: 'unpromote', ok: true, id: 'lib/c-compiler', outcome: 'removed', container: 'lib/lua' }],
    } as unknown as Result;
    await choose(page, 'cc', 'Beförderung zurücknehmen');
    await vi.waitFor(() => expect(sentOps(m)).toHaveLength(1));
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
    expect(m.app.toast?.kind).toBe('ok');
    expect(m.app.toast?.undo).toBeUndefined();
  });

  it('says why the engine keeps a promotion (the task holds work), leaves the file and offers no way back', async () => {
    const { m, page } = await show();
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [
        { n: 1, op: 'unpromote', ok: false, error: { code: 'invalid_argument', message: 'lib/c-compiler is doing: it holds work of its own, take it back by hand' } },
      ],
    } as unknown as Result;
    await choose(page, 'cc', 'Beförderung zurücknehmen');
    await vi.waitFor(() => expect(m.app.toast?.kind).toBe('error'));
    expect(m.app.toast?.text).toContain('it holds work of its own, take it back by hand');
    expect(m.app.toast?.undo).toBeUndefined();
    expect(point(page, 'cc').dataset.state).toBe('open');
  });

  it('a tick while the path is read again after a write is refused and said, not sent on the old version', async () => {
    const { m, page } = await show();
    let release!: () => void;
    m.hub.pathGates.push(new Promise<void>((resolve) => (release = resolve)));
    m.hub.pathDocs.set('lib/lua', doc('e2'));
    point(page, 'meta').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(sentOps(m)).toHaveLength(1));
    // The write is answered, the path is still being read: the tree on screen is the one from before the write.
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
    await settle();
    const mark = point(page, 'manual').querySelector<HTMLButtonElement>('button.mark')!;
    expect(mark.getAttribute('aria-disabled')).toBe('true');
    mark.click();
    await settle();
    expect(sentOps(m)).toHaveLength(1);
    // Said as what it is: the write is done, the path is being read again.
    expect(m.app.toast).toMatchObject({ kind: 'error', text: 'Der Pfad wird noch gelesen - gleich noch einmal versuchen.' });
    release();
    await vi.waitFor(() => expect(point(page, 'manual').querySelector('button.mark')?.getAttribute('aria-disabled')).toBeNull());
    point(page, 'manual').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(sentOps(m).at(-1)).toMatchObject({ op: 'node_set', point: 'manual', state: 'open', if_match: 'e2' }));
  });

  it('the mark is never disabled while a write is on its way, so it keeps the focus', async () => {
    const { m, page } = await show();
    let release!: () => void;
    m.hub.holdOps = new Promise<void>((resolve) => (release = resolve));
    const mark = point(page, 'meta').querySelector<HTMLButtonElement>('button.mark')!;
    mark.focus();
    mark.click();
    await vi.waitFor(() => expect(m.app.saving).toBe(true));
    await settle();
    expect(mark.disabled).toBe(false);
    expect(mark.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(mark);
    // A second click while the write is on its way is refused as such.
    mark.click();
    await settle();
    expect(m.hub.sent).toHaveLength(1);
    expect(m.app.toast).toMatchObject({ kind: 'error', text: 'Speichert noch - gleich noch einmal versuchen.' });
    release();
    m.hub.holdOps = null;
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
  });

  it('a note being written stays open with what is typed when the path is read again after a change elsewhere', async () => {
    const { m, page } = await show();
    const menu = point(page, 'manual').querySelector<HTMLElement>('[data-choice="point"]')!;
    menu.querySelector<HTMLElement>('summary')!.click();
    await settle();
    [...menu.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Notiz bearbeiten'))!.click();
    await settle();
    const area = point(page, 'manual').querySelector<HTMLTextAreaElement>('textarea')!;
    area.value = 'halb getippt';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    // Another program adds a point above: every index moves by one.
    m.hub.pathDocs.set('lib/lua', shifted());
    const before = m.hub.pathCalls.length;
    m.app.writes += 1;
    await vi.waitFor(() => expect(m.hub.pathCalls.length).toBeGreaterThan(before));
    await vi.waitFor(() => expect(page.querySelector('[data-point="intro2"]')).not.toBeNull());
    expect(point(page, 'manual').querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('halb getippt');
    // The point is gone after the next change: the field closes and that is said.
    m.hub.pathDocs.set('lib/lua', doc('e3', doc().nodes.filter((n) => n.key !== 'manual').map((n) => (n.key === 'lua' ? { ...n, children: 2 } : n))));
    m.app.writes += 1;
    await vi.waitFor(() => expect(page.querySelector('[data-point="manual"]')).toBeNull());
    expect(page.querySelector('textarea')).toBeNull();
    expect(m.app.toast).toMatchObject({ kind: 'error' });
    expect(m.app.toast?.text).toContain('Der Pfad hat sich inzwischen geändert');
  });

  it('the reason of a point without a key closes with a hint when a point of the same label comes above, and writes nothing', async () => {
    // `meta` loses its key: its name is `label:0:Üben`, the first point without a key under that label.
    const keyless = (etag: string, above: boolean): PathDocument => {
      const base = doc(etag).nodes.map((n) => (n.key === 'meta' ? { ...n, key: undefined, label: 'Üben' } : n));
      if (!above) return doc(etag, base);
      const moved = base.map((n) => ({ ...n, index: n.index + 1, line: n.line + 1, ...(n.parent !== undefined ? { parent: n.parent + 1 } : {}) }));
      return doc(etag, [node(1, { label: 'Üben' }), ...moved]);
    };
    const { m, page } = await show(keyless('e1', false));
    const menu = point(page, '#3').querySelector<HTMLElement>('[data-choice="point"]')!;
    menu.querySelector<HTMLElement>('summary')!.click();
    await settle();
    [...menu.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Angeschaut'))!.click();
    await settle();
    const input = point(page, '#3').querySelector<HTMLInputElement>('form.edit input')!;
    input.value = 'nur Kap. 1';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    // Another program adds a point of the same label above everything: the name `label:0:Üben` is now that new point.
    m.hub.pathDocs.set('lib/lua', keyless('e2', true));
    m.app.writes += 1;
    await vi.waitFor(() => expect(page.querySelector('[data-point="#4"]')).not.toBeNull());
    await settle();
    const open = page.querySelector<HTMLFormElement>('form.edit');
    open?.requestSubmit();
    await settle();
    expect(sentOps(m)).toEqual([]);
    expect(open).toBeNull();
    expect(m.app.toast?.text).toContain('Der Pfad hat sich inzwischen geändert');
  });

  it('closing the field (Escape, cancel, save) gives the focus back to the menu of its point', async () => {
    const { m, page } = await show();
    const openNote = async (): Promise<HTMLTextAreaElement> => {
      const menu = point(page, 'manual').querySelector<HTMLElement>('[data-choice="point"]')!;
      menu.querySelector<HTMLElement>('summary')!.click();
      await settle();
      [...menu.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Notiz bearbeiten'))!.click();
      await settle();
      return point(page, 'manual').querySelector<HTMLTextAreaElement>('textarea')!;
    };
    const summary = () => point(page, 'manual').querySelector<HTMLElement>('[data-choice="point"] summary');
    let area = await openNote();
    area.focus();
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(page.querySelector('textarea')).toBeNull();
    expect(document.activeElement).toBe(summary());
    area = await openNote();
    [...point(page, 'manual').querySelectorAll<HTMLButtonElement>('form button')].find((b) => b.type === 'button')!.click();
    await settle();
    expect(document.activeElement).toBe(summary());
    area = await openNote();
    area.value = 'neu';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    point(page, 'manual').querySelector<HTMLFormElement>('form.edit')!.requestSubmit();
    await settle();
    expect(document.activeElement).toBe(summary());
    await vi.waitFor(() => expect(sentOps(m)).toHaveLength(1));
  });

  it('text of the vault shows the characters that hide or reorder text, and a link names its host', async () => {
    const m = make({ token: 't' });
    made = m;
    const rlo = String.fromCodePoint(0x202e);
    m.hub.capabilities = null;
    m.hub.doc = snapshot([], 'rev:1');
    m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [{ ...ENTRY, title: `Lua${rlo}txt` }], incomplete: [] };
    const nodes = doc().nodes.map((n) =>
      n.key === 'meta' ? { ...n, label: `meta${rlo}fdp.exe`, reason: `weil${rlo}x`, state: 'seen' as const, derived: 'seen' as const } : n.key === 'manual' ? { ...n, note: `Notiz${rlo}` } : n,
    );
    m.hub.pathDocs.set('lib/lua', { ...doc('e1', nodes), path: { ...ENTRY, title: `Lua${rlo}txt`, summary: `kurz${rlo}` } });
    await m.app.start(null);
    const page = document.createElement('div');
    document.body.append(page);
    mounted = mount(PathsView, { target: page, props: { app: m.app } });
    await settle();
    await vi.waitFor(() => expect(page.querySelector('[data-point="meta"]')).not.toBeNull());
    const shown = page.textContent ?? '';
    expect(shown).not.toContain(rlo);
    expect(shown).toContain('meta⟦U+202E⟧fdp.exe');
    expect(shown).toContain('Lua⟦U+202E⟧txt');
    expect(shown).toContain('kurz⟦U+202E⟧');
    expect(shown).toContain('weil⟦U+202E⟧x');
    expect(shown).toContain('Notiz⟦U+202E⟧');
    const labels = [...page.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label') ?? '');
    expect(labels.some((l) => l.includes(rlo))).toBe(false);
    expect(point(page, 'manual').querySelector('.host')?.textContent).toBe(' (www.lua.org)');
  });

  it('a folded point stays folded when a point is added above it, and no other point is folded instead', async () => {
    const { m, page } = await show();
    point(page, 'lua').querySelector<HTMLButtonElement>('button.fold')!.click();
    await settle();
    expect(page.querySelector('[data-point="manual"]')).toBeNull();
    m.hub.pathDocs.set('lib/lua', shifted());
    m.app.writes += 1;
    await vi.waitFor(() => expect(page.querySelector('[data-point="intro2"]')).not.toBeNull());
    expect(point(page, 'lua').querySelector('button.fold')?.getAttribute('aria-expanded')).toBe('false');
    expect(page.querySelector('[data-point="manual"]')).toBeNull();
    expect(point(page, 'intro2').querySelector('button.fold')?.getAttribute('aria-expanded')).toBe('true');
    expect(page.querySelector('[data-point="under"]')).not.toBeNull();
  });

  it('a path that cannot be read says so and offers to try again', async () => {
    const { m, page } = await show();
    m.hub.pathDocs.delete('lib/lua');
    await m.app.refresh();
    m.app.writes += 1;
    await vi.waitFor(() => expect(page.querySelector('[role="alert"]')?.textContent).toContain('Dieser Pfad ließ sich nicht lesen.'));
  });
  it('follows the area filter of the page: a filter of another area hides the paths, said with a button that clears it', async () => {
    const { m, page } = await show();
    m.app.filter = { ...m.app.filter, areas: ['elsewhere'] };
    await settle();
    await vi.waitFor(() => expect(page.querySelector('.scope-note p')?.textContent).toBe('Der Bereichs-Filter (elsewhere) blendet die Lernpfade hier aus.'));
    expect(page.querySelector('button.pick')).toBeNull();
    const clear = page.querySelector<HTMLButtonElement>('.scope-note button')!;
    expect(clear.textContent).toBe('Filter aufheben');
    clear.click();
    await settle();
    expect(m.app.filter.areas).toEqual([]);
    await vi.waitFor(() => expect(page.querySelector('.scope-note')).toBeNull());
    expect(page.querySelector('button.pick[data-path="lib/lua"]')).not.toBeNull();
  });
  it('keeps a path opened on purpose that the area filter hides, and shows the paths of the filter beside it', async () => {
    const { m, page } = await show();
    const shell = { ...ENTRY, id: 'ops/sh', area: 'ops', slug: 'sh', title: 'Shell', file: 'ops/ROADMAP/paths/sh.md' };
    m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p2', digest: 'd', items: [ENTRY, shell], incomplete: [] };
    m.hub.pathDocs.set('ops/sh', { ...doc(), path: shell });
    m.app.filter = { ...m.app.filter, areas: ['ops'] };
    m.hub.doc = snapshot([task('lib/c-compiler', { status: 'doing' })], 'rev:2');
    await m.app.refresh();
    await settle();
    // the path chosen before, of another area, is not taken away
    expect(m.app.pathChoice).toBe('lib/lua');
    expect([...page.querySelectorAll<HTMLElement>('button.pick')].map((b) => b.dataset['path'])).toEqual(['ops/sh']);
    m.app.openPath('lib/lua');
    await settle();
    expect(m.app.pathChoice).toBe('lib/lua');
  });

  it('puts the paths under their learning project, with the figures of the engine and the way to its page', async () => {
    const { m, page } = await show();
    expect(page.querySelector('[data-path-group]')).toBeNull();
    const rollup = { plans_total: 0, plans_done: 0, plans_parked: 0, tasks_open: 0, tasks_done: 0, own_open: 0, days_open: 0 };
    const project = (id: string, title: string, extra: object = {}) => ({
      id,
      title,
      status: 'doing',
      areas: [],
      phase_order: [],
      valid: true,
      plans: [],
      rollup,
      ...extra,
    });
    m.hub.pathsDoc = {
      kind: 'tasks.paths',
      rev: 'p2',
      digest: 'd',
      items: [
        { ...ENTRY, id: 'lib/free', slug: 'free', title: 'Frei' },
        { ...ENTRY, project: 'lib/kurs' },
      ],
      incomplete: [],
    };
    m.hub.doc = {
      ...snapshot([], 'rev:2'),
      projects: [
        project('lib/arbeit', 'Arbeit'),
        project('lib/kurs', 'Kurs', { project_kind: 'learning', rollup: { ...rollup, paths_total: 4, paths_done: 1, paths_percent: 40 } }),
        project('lib/leer', 'Leer', { project_kind: 'learning' }),
      ],
    } as unknown as typeof m.hub.doc;
    await m.app.refresh();
    await settle();
    await vi.waitFor(() => expect(page.querySelectorAll('[data-path-group]').length).toBe(3));
    const groups = [...page.querySelectorAll<HTMLElement>('[data-path-group]')];
    expect(groups.map((g) => g.dataset['pathGroup'])).toEqual(['lib/kurs', 'lib/leer', '']);
    expect(groups.map((g) => [...g.querySelectorAll<HTMLElement>('button.pick')].map((b) => b.dataset['path']))).toEqual([['lib/lua'], [], ['lib/free']]);
    expect(groups.map((g) => g.querySelector('summary .sub')?.textContent)).toEqual(['1 von 4 Pfaden erledigt · 40 %', 'Noch kein Lernpfad', undefined]);
    expect(groups[2]!.querySelector('summary')!.textContent!.trim()).toBe('Ohne Lernprojekt');
    // open at first, and the chosen path stays chosen under its project
    expect(groups.every((g) => g.querySelector('details')!.open)).toBe(true);
    expect(groups[0]!.querySelector('button.pick')!.getAttribute('aria-current')).toBe('true');
    const way = groups[1]!.querySelector<HTMLButtonElement>('button.project-page')!;
    expect(way.getAttribute('aria-label')).toBe('Projektseite von Leer');
    way.click();
    expect(m.app.view).toBe('plan');
    expect(m.app.projectChoice).toBe('lib/leer');
  });

  it('shows a learning project also in a vault without a learning path', async () => {
    const { m, page } = await show();
    m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p2', digest: 'd', items: [], incomplete: [] };
    const rollup = { plans_total: 0, plans_done: 0, plans_parked: 0, tasks_open: 0, tasks_done: 0, own_open: 0, days_open: 0 };
    m.hub.doc = {
      ...snapshot([], 'rev:2'),
      projects: [{ id: 'lib/leer', title: 'Leer', status: 'doing', areas: [], phase_order: [], valid: true, plans: [], rollup, project_kind: 'learning' }],
    } as unknown as typeof m.hub.doc;
    await m.app.refresh();
    await settle();
    await vi.waitFor(() => expect(page.querySelector('[data-path-group="lib/leer"]')).not.toBeNull());
    expect(page.querySelector('button.pick')).toBeNull();
  });

  it('goes to a point asked for while the filter leaves only a learning project without a path', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const { m, page } = await show();
    const rollup = { plans_total: 0, plans_done: 0, plans_parked: 0, tasks_open: 0, tasks_done: 0, own_open: 0, days_open: 0 };
    m.hub.doc = {
      ...snapshot([], 'rev:2'),
      projects: [{ id: 'ops/leer', title: 'Leer', status: 'doing', areas: [], phase_order: [], valid: true, plans: [], rollup, project_kind: 'learning' }],
    } as unknown as typeof m.hub.doc;
    await m.app.refresh();
    m.app.filter = { ...m.app.filter, areas: ['ops'] };
    await settle();
    await vi.waitFor(() => expect(page.querySelector('[data-path-group="ops/leer"]')).not.toBeNull());
    expect(page.querySelector('button.pick')).toBeNull();
    m.app.openPath('lib/lua', 'manual');
    await settle();
    await vi.waitFor(() => expect(document.activeElement?.closest('[data-point]')?.getAttribute('data-point')).toBe('manual'));
    expect(m.app.pathPoint).toBeNull();
  });
});
