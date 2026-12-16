// @vitest-environment jsdom
// The section "Lernpunkte" of the detail of a task: the learning tree of its own file (`task_tree`). It is asked only for
// a task whose text has the heading, it draws the points the engine gave (text only), ticks, gives a reason, writes a
// note and promotes through `node_set` / `promote` with the task as the container, on the version the tree was read at,
// and it reads the tree again after a write. Every rule is the engine's.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { PathNode, PathProgress, Result, TaskTree } from '../lib/contract';
import { task } from '../lib/fixtures';
import Detail from './Detail.svelte';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await Promise.resolve();
    flushSync();
  }
}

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

function tree(etag = 't1', nodes?: PathNode[]): TaskTree {
  return {
    kind: 'tasks.task_tree',
    rev: 'r',
    digest: 'd',
    id: 'pub/a',
    title: 'A task',
    etag,
    has_tree: true,
    nodes: nodes ?? [
      node(1, { key: 'tab', depth: 0, parent: undefined, children: 3, state: undefined, mark: '', derived: 'partial', progress: progress({ learned: 1, open: 2, total: 3 }) }),
      node(2, { key: 'ref', mark: '[x]', state: 'learned', derived: 'learned', closed: true, label: '[Referenz](https://www.lua.org/manual/)', link: 'https://www.lua.org/manual/', note: 'Rangfolge merken' }),
      node(3, { key: 'meta', label: '<img src=x onerror=alert(1)> Metatabellen' }),
      node(4, { key: 'weiter', state: undefined, derived: 'open', promoted: 'pub/weiter' }),
      node(5, { key: 'rtl', label: 'Order \u202Egnp.exe' }),
    ],
    progress: progress({ learned: 1, open: 2, total: 3 }),
    tree_problems: [],
  } as unknown as TaskTree;
}

const TEXT = 'Text.\n\n## Lernpunkte\n\n- [ ] Tabellen {#tab}\n';

async function show(opts: { body?: string; doc?: TaskTree | null; capable?: boolean; weiter?: boolean } = {}) {
  const m = make({ token: 't' });
  made = m;
  if (opts.capable !== false) m.hub.capabilities = [...(m.hub.capabilities ?? []), 'task_tree'];
  m.hub.doc = snapshot([task('pub/a', { title: 'A task', etag: 'e1' }), task('pub/b', { title: 'B task', etag: 'e2' }), ...(opts.weiter === false ? [] : [task('pub/weiter', { title: 'Weiter', status: 'doing' })])]);
  m.hub.taskBody = opts.body ?? TEXT;
  if (opts.doc !== null) m.hub.taskTrees.set('pub/a', opts.doc ?? tree());
  await m.app.start(null);
  m.app.select('pub/a');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(Detail, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

const point = (root: HTMLElement, key: string) => root.querySelector<HTMLElement>(`[data-task-tree] [data-point="${key}"]`)!;
const sentOps = (m: Made) => m.hub.sent.flatMap((r) => r.ops);
const ok = { kind: 'tasks.result', ok: true, dry_run: false, results: [{ n: 1, op: 'node_set', ok: true, outcome: 'changed' }] } as unknown as Result;

async function choose(root: HTMLElement, key: string, id: string): Promise<void> {
  const menu = point(root, key).querySelector<HTMLElement>('[data-choice="task-point"]')!;
  menu.querySelector<HTMLElement>('summary')!.click();
  await settle();
  menu.querySelector<HTMLButtonElement>(`[data-choice-id="${id}"]`)!.click();
  await settle();
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('Detail: the learning tree of a task', () => {
  it('draws the points the engine gave, as text, with the state, the link and the note of each', async () => {
    const { m, root } = await show();
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [data-point="meta"]')).not.toBeNull());
    expect(m.hub.taskTreeCalls).toEqual(['pub/a']);
    expect(root.querySelector('[data-task-tree] h3')?.textContent).toBe('Lernpunkte');
    expect(root.querySelector('[data-task-tree] [data-progress]')?.textContent).toContain('1 gelernt');
    // a parent has no mark of its own; the leaves do, and a promoted point is its task's
    expect(point(root, 'tab').querySelector('button.mark')).toBeNull();
    expect(point(root, 'ref').querySelector('button.mark')).not.toBeNull();
    expect(point(root, 'weiter').querySelector('button.mark')).toBeNull();
    expect(point(root, 'weiter').textContent).toContain('pub/weiter');
    // the link opens in a new tab without a referrer; the note is text
    const link = point(root, 'ref').querySelector<HTMLAnchorElement>('a')!;
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noreferrer');
    expect(point(root, 'ref').querySelector('.note')?.textContent).toBe('Rangfolge merken');
    // untrusted text of a label stays text
    expect(point(root, 'meta').textContent).toContain('<img src=x onerror=alert(1)> Metatabellen');
    expect(root.querySelector('[data-task-tree] img')).toBeNull();
    // a character that reorders text is made visible, not obeyed
    expect(point(root, 'rtl').querySelector('.label')?.textContent).not.toContain('\u202E');
  });

  it('shows a point with links inside its text without the targets, the links below it', async () => {
    const label = 'Lesen: [3.1 Prozess](../os.pdf#page=132) · [Notes](https://example.org/os)';
    const nodes = [node(1, { key: 'read', depth: 0, parent: undefined, label })];
    const { root } = await show({ doc: tree('t1', nodes) });
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [data-point="read"]')).not.toBeNull());
    const row = point(root, 'read');
    expect(row.querySelector('.label')?.textContent?.trim()).toBe('Lesen:');
    expect([...row.querySelectorAll<HTMLElement>('[data-point-links] .chip')].map((c) => [c.textContent, c.dataset.hint ?? c.getAttribute('title')])).toEqual([
      // a file beside the vault: its name and page in the hint and as text, not only on hover
      ['3.1 Prozess', 'os.pdf, Seite 132 (eine Datei, die die Seite nicht öffnet)'],
      ['Notes', 'https://example.org/os'],
    ]);
    expect(row.querySelector<HTMLAnchorElement>('[data-point-links] a.chip')?.href).toBe('https://example.org/os');
  });

  it('is not asked for a task whose text has no such heading, nor for an engine without the capability', async () => {
    const plain = await show({ body: 'Only text.\n\n- [ ] a list\n' });
    await settle();
    expect(plain.m.hub.taskTreeCalls).toEqual([]);
    expect(plain.root.querySelector('[data-task-tree]')).toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    made?.app.stop();
    document.body.replaceChildren();
    const old = await show({ capable: false });
    await settle();
    expect(old.m.hub.taskTreeCalls).toEqual([]);
    expect(old.root.querySelector('[data-task-tree]')).toBeNull();
  });

  it('stays away when the engine finds no tree (a heading inside a code fence), and says when it cannot read it', async () => {
    const none = await show({ doc: { ...tree(), has_tree: false, nodes: [] } as unknown as TaskTree });
    await vi.waitFor(() => expect(none.m.hub.taskTreeCalls.length).toBeGreaterThan(0));
    await settle();
    expect(none.root.querySelector('[data-task-tree]')).toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    made?.app.stop();
    document.body.replaceChildren();
    const broken = await show({ doc: null });
    await vi.waitFor(() => expect(broken.root.querySelector('[data-task-tree] [role="alert"]')).not.toBeNull());
  });

  it('ticks a point on the version it read, with the task as the container, and reads the tree again', async () => {
    const { m, root } = await show();
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [data-point="meta"]')).not.toBeNull());
    m.hub.next_ops = ok;
    m.hub.taskTrees.set('pub/a', tree('t2'));
    point(root, 'meta').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'pub/a', point: 'meta', state: 'learned', if_match: 't1' }]));
    // read again after the write (the version the next write goes on)
    await vi.waitFor(() => expect(m.hub.taskTreeCalls.length).toBeGreaterThan(1));
  });

  it('asks for the reason of seen first and sends it with the state', async () => {
    const { m, root } = await show();
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [data-point="meta"]')).not.toBeNull());
    await choose(root, 'meta', 'seen');
    const field = point(root, 'meta').querySelector<HTMLInputElement>('input[type="text"]')!;
    expect(field).not.toBeNull();
    expect(sentOps(m)).toEqual([]);
    // no reason: not sent, said
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(sentOps(m)).toEqual([]);
    expect(point(root, 'meta').querySelector('[role="alert"]')?.textContent).toContain('Grund');
    m.hub.next_ops = ok;
    field.value = 'nur Kapitel 1';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'pub/a', point: 'meta', state: 'seen', reason: 'nur Kapitel 1', if_match: 't1' }]));
  });

  it('writes the note of a point and promotes one to a task of its own', async () => {
    const { m, root } = await show();
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [data-point="meta"]')).not.toBeNull());
    await choose(root, 'meta', 'note');
    const area = point(root, 'meta').querySelector<HTMLTextAreaElement>('textarea')!;
    m.hub.next_ops = ok;
    area.value = '__index zuerst';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    [...point(root, 'meta').querySelectorAll<HTMLButtonElement>('.edit button')].find((b) => b.textContent === 'Notiz speichern')!.click();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'pub/a', point: 'meta', note: '__index zuerst', if_match: 't1' }]));
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
    await settle();
    m.hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: false, results: [{ n: 1, op: 'new', ok: true, id: 'pub/neu', outcome: 'created' }] } as unknown as Result;
    await choose(root, 'meta', 'promote');
    await vi.waitFor(() => expect(sentOps(m).at(-1)).toEqual({ op: 'promote', container: 'pub/a', point: 'meta', if_match: 't1' }));
  });

  it('opens the task a point was promoted to only while it is in the list; a finished one is named, not opened', async () => {
    const open = await show();
    await vi.waitFor(() => expect(open.root.querySelector('[data-task-tree] [data-point="weiter"]')).not.toBeNull());
    expect(point(open.root, 'weiter').querySelector('button.link')).not.toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    made?.app.stop();
    document.body.replaceChildren();
    const gone = await show({ weiter: false });
    await vi.waitFor(() => expect(gone.root.querySelector('[data-task-tree] [data-point="weiter"]')).not.toBeNull());
    expect(point(gone.root, 'weiter').querySelector('button.link')).toBeNull();
    expect(point(gone.root, 'weiter').textContent).toContain('pub/weiter');
  });

  it('closes a form whose point moved when the tree is read again, so its text cannot land at another point', async () => {
    const { m, root } = await show();
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [data-point="meta"]')).not.toBeNull());
    await choose(root, 'meta', 'note');
    expect(point(root, 'meta').querySelector('textarea')).not.toBeNull();
    // another program put a point above: every index below moves by one
    const base = tree('t2').nodes;
    const moved = [
      base[0]!,
      node(2, { key: 'neu', label: 'new point' }),
      ...base.slice(1).map((n) => ({ ...n, index: n.index + 1, line: n.line + 1 })),
    ];
    m.hub.taskTrees.set('pub/a', tree('t2', moved));
    m.hub.next_ops = ok;
    point(root, 'ref').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(m.hub.taskTreeCalls.length).toBeGreaterThan(1));
    await settle();
    expect(root.querySelector('[data-task-tree] textarea')).toBeNull();
    expect(point(root, 'neu')).not.toBeNull();
  });

  it('keeps the tree on screen when it cannot be read again, and says so', async () => {
    const { m, root } = await show();
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [data-point="meta"]')).not.toBeNull());
    m.hub.taskTrees.delete('pub/a');
    m.hub.next_ops = ok;
    point(root, 'meta').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [role="alert"]')).not.toBeNull());
    expect(point(root, 'meta')).not.toBeNull();
  });

  it('shows no tree of the task before while the tree of the task now opened is read', async () => {
    const { m, root } = await show();
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [data-point="meta"]')).not.toBeNull());
    const other = { ...tree('b1', [node(1, { key: 'bnode', depth: 0, parent: undefined, label: 'only in b' })]), id: 'pub/b', title: 'B task' } as TaskTree;
    m.hub.taskTrees.set('pub/b', other);
    let release!: () => void;
    m.hub.taskTreeGates.push(new Promise<void>((resolve) => (release = resolve)));
    m.app.select('pub/b');
    await vi.waitFor(() => expect(m.hub.taskTreeCalls.at(-1)).toBe('pub/b'));
    await settle();
    // the answer for b is held back: the points of a are not on screen under the task b
    expect(root.querySelector('[data-task-tree] [data-point="meta"]')).toBeNull();
    release();
    await vi.waitFor(() => expect(root.querySelector('[data-task-tree] [data-point="bnode"]')).not.toBeNull());
  });
});
