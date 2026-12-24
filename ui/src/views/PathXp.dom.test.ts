// @vitest-environment jsdom
// XP and rewards proposed for a path: the button only where they show and can be written, the exact text before anything
// is sent, each value filled in with its reason but unticked, and only the ticked ones written, all in one operation.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { PathDocument, PathEntry } from '../lib/contract';
import type { PathJobState } from '../lib/pathJob';
import PathsView from './PathsView.svelte';

type Made = ReturnType<typeof make>;
const progress = { learned: 0, seen: 0, dropped: 0, open: 1, blocked: 0, total: 1 };
const TEXT = 'Path: Lua lernen\n\nPoints:\n1. Tabellen\n2. Metatabellen [5 XP]\n\nLevels:\n1: 50 XP\n';

const entry = {
  id: 'lib/lua',
  area: 'lib',
  slug: 'lua',
  title: 'Lua lernen',
  areas: [],
  summary: '',
  has_tree: true,
  points: 1,
  progress,
  file: 'lib/ROADMAP/paths/lua.md',
  etag: 'e1',
  valid: true,
  problems: [],
} as unknown as PathEntry;

const point = (index: number, label: string, more = {}) => ({ index, line: 10 + index, depth: 0, children: 0, mark: '[ ]', state: 'open', derived: 'open', closed: false, label, progress, ...more });
function doc(more: Partial<PathDocument> = {}): PathDocument {
  return {
    kind: 'tasks.path',
    rev: 'r',
    digest: 'd',
    path: entry,
    body: '',
    body_truncated: false,
    nodes: [point(1, 'Tabellen', { key: 'tables', xp_suggest: 15 }), point(2, 'Metatabellen', { xp: 5, xp_from: 'point' })],
    progress,
    levels: [{ ref: '1', number: 1, line: 20, kind: 'xp', threshold: 50, given: false, reached: false }],
    tree_problems: [],
    ...more,
  } as unknown as PathDocument;
}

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
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}

async function show(o: { ai?: boolean; game?: boolean; capabilities?: string[] | null } = {}) {
  const m = make({ token: 't', prefs: new Map([['tasks-desktop.gamification', o.game === false ? 'off' : 'on']]) });
  made = m;
  m.hub.capabilities = o.capabilities ?? null;
  m.hub.aiDesktopFound = { installed: o.ai ?? true, running: o.ai ?? true };
  m.hub.doc = snapshot([], 'rev:1');
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [entry], incomplete: [] };
  m.hub.pathDocs.set('lib/lua', doc());
  const calls: string[] = [];
  const answers = { etag: 'e1', status: 'running', state: { status: 'done' } as PathJobState, refuse: null as ApiError | null };
  Object.assign(m.hub, {
    xpText: async (path: string) => {
      calls.push(`text ${path}`);
      return { text: TEXT, digest: 'sha256:7', etag: answers.etag, points: 2, levels: 1, private: answers.status === 'needs_confirmation' };
    },
    askXp: async (path: string, digest: string) => {
      calls.push(`ask ${path} ${digest}`);
      if (answers.refuse) throw answers.refuse;
      return { job_id: 'j', status: answers.status, private: false };
    },
    xpJob: async () => answers.state,
    confirmXp: async () => void calls.push('confirm'),
    dropXp: async () => void calls.push('drop'),
  });
  await m.app.start(null);
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(PathsView, { target: page, props: { app: m.app } });
  await vi.waitFor(() => expect(page.querySelector('[data-point="tables"]')).not.toBeNull());
  await settle();
  return { m, page, calls, answers };
}
const opener = (page: HTMLElement) => page.querySelector<HTMLButtonElement>('[data-xp-open]');
async function openForm(page: HTMLElement): Promise<void> {
  await vi.waitFor(() => expect(opener(page)).not.toBeNull());
  opener(page)!.click();
  await vi.waitFor(() => expect(page.querySelector('[data-xp-text]')).not.toBeNull());
}
const sent = (m: Made) => m.hub.sent.flatMap((r) => r.ops);

const ANSWER = {
  points: [{ point: '1', xp: 15, why: 'Der <b>Kern</b> der Sprache.' }, { point: '2', xp: 20, why: 'Schwer.' }, { point: '9', xp: 1 }],
  rewards: [{ level: '1', reward: 'Ein Eis' }],
};
async function proposals(page: HTMLElement): Promise<HTMLElement> {
  await openForm(page);
  page.querySelector<HTMLButtonElement>('[data-xp-send]')!.click();
  await vi.waitFor(() => expect(page.querySelectorAll('[data-path-xp] li')).toHaveLength(3));
  return page.querySelector<HTMLElement>('[data-path-xp]')!;
}
const boxes = (form: HTMLElement) => [...form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const fields = (form: HTMLElement) => [...form.querySelectorAll<HTMLInputElement>('input[type="text"]')];
const takeButton = (form: HTMLElement) => form.querySelector<HTMLButtonElement>('[data-xp-take]')!;
function type(field: HTMLInputElement, value: string): void {
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

describe('PathsView: XP and rewards proposed by ai-desktop', () => {
  it('offers them with ai-desktop, an engine that writes them, and XP shown', async () => {
    const { page } = await show();
    await vi.waitFor(() => expect(opener(page)?.textContent).toBe('XP und Belohnungen vorschlagen lassen …'));
  });
  it.each([
    ['no ai-desktop', { ai: false }],
    ['XP and levels turned off', { game: false }],
    ['an engine without the operation', { capabilities: ['paths', 'path', 'xp', 'path_levels'] }],
  ])('does not offer them: %s', async (_, o) => {
    const { m, page } = await show(o);
    await vi.waitFor(() => expect(m.app.aiDesktop).not.toBeNull());
    await settle();
    expect(opener(page)).toBeNull();
  });

  it('shows the text first, sends on the button, fills the values in unticked with their reason, writes the ticked ones', async () => {
    const { m, page, calls, answers } = await show();
    answers.state = { status: 'done', draft: ANSWER };
    await openForm(page);
    expect(page.querySelector('[data-xp-text]')?.textContent).toBe(TEXT);
    expect(calls).toEqual(['text lib/lua']);
    page.querySelector<HTMLButtonElement>('[data-xp-send]')!.click();
    await vi.waitFor(() => expect(page.querySelectorAll('[data-path-xp] li')).toHaveLength(3));
    const form = page.querySelector<HTMLElement>('[data-path-xp]')!;
    expect(calls).toEqual(['text lib/lua', 'ask lib/lua sha256:7']);
    expect(fields(form).map((f) => f.value)).toEqual(['15', '20', 'Ein Eis']);
    expect(boxes(form).map((b) => b.checked)).toEqual([false, false, false]);
    expect([...form.querySelectorAll('[data-xp-why]')].map((s) => s.textContent)).toEqual(['Der <b>Kern</b> der Sprache.', 'Schwer.']);
    expect(form.querySelector('b')).toBeNull();
    expect(form.textContent).toContain('bisher 5 XP');
    expect(form.textContent).toContain('Level 1 (50 XP)');
    expect(takeButton(form).disabled).toBe(true);
    expect(sent(m)).toEqual([]);

    boxes(form)[1]!.click();
    type(fields(form)[1]!, '25');
    boxes(form)[2]!.click();
    flushSync();
    takeButton(form).click();
    await vi.waitFor(() => expect(sent(m)).toEqual([{ op: 'path_xp', id: 'lib/lua', points: { '#2': 25 }, rewards: { '1': 'Ein Eis' }, if_match: 'e1' }]));
  });

  it('takes all with two clicks', async () => {
    const { m, page, answers } = await show();
    answers.state = { status: 'done', draft: ANSWER };
    const form = await proposals(page);
    const all = form.querySelector<HTMLButtonElement>('[data-xp-all]')!;
    all.click();
    flushSync();
    expect(boxes(form).every((b) => b.checked)).toBe(true);
    expect(all.textContent).toBe('Keinen abhaken');
    takeButton(form).click();
    await vi.waitFor(() => expect(sent(m)).toMatchObject([{ op: 'path_xp', points: { tables: 15, '#2': 20 }, rewards: { '1': 'Ein Eis' } }]));
  });

  it('says a value that is no number at its field and writes nothing', async () => {
    const { m, page, answers } = await show();
    answers.state = { status: 'done', draft: ANSWER };
    const form = await proposals(page);
    boxes(form)[0]!.click();
    const field = fields(form)[0]!;
    type(field, 'viel');
    expect(field.getAttribute('aria-invalid')).toBeNull();
    takeButton(form).click();
    await vi.waitFor(() => expect(document.activeElement).toBe(field));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toContain('ganze Zahl');
    expect(sent(m)).toEqual([]);
    type(field, '7');
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });

  it('does not write a value to another point once the path was read again', async () => {
    const { m, page, answers } = await show();
    answers.state = { status: 'done', draft: ANSWER };
    const form = await proposals(page);
    form.querySelector<HTMLButtonElement>('[data-xp-all]')!.click();
    flushSync();
    // Another program put a point in front: number 2 is the keyed one now, the one without a key moved to 3.
    const nodes = [point(1, 'Neu'), point(2, 'Tabellen', { key: 'tables' }), point(3, 'Metatabellen')] as unknown as PathDocument['nodes'];
    m.hub.pathDocs.set('lib/lua', doc({ rev: 'r2', path: { ...entry, etag: 'e2' }, nodes }));
    m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p2', digest: 'd2', items: [{ ...entry, etag: 'e2' }], incomplete: [] };
    await m.app.refresh();
    m.app.writes += 1;
    await vi.waitFor(() => expect(form.querySelectorAll('[data-xp-gone]')).toHaveLength(1));
    expect(takeButton(form).textContent).toBe('Abgehakte übernehmen (2)');
    takeButton(form).click();
    await vi.waitFor(() => expect(sent(m)).toEqual([{ op: 'path_xp', id: 'lib/lua', points: { tables: 15 }, rewards: { '1': 'Ein Eis' }, if_match: 'e2' }]));
  });

  it('sends nothing while the page shows another version of the path than the text is of', async () => {
    const { page, calls, answers } = await show();
    answers.etag = 'e0';
    await openForm(page);
    page.querySelector<HTMLButtonElement>('[data-xp-send]')!.click();
    await vi.waitFor(() => expect(page.querySelector('[data-path-xp] [role="alert"]')?.textContent).toContain('inzwischen geändert'));
    expect(calls).toEqual(['text lib/lua']);
    answers.etag = 'e1';
    page.querySelector<HTMLButtonElement>('[data-xp-again]')!.click();
    await vi.waitFor(() => expect(page.querySelector('[data-xp-send]')).not.toBeNull());
    page.querySelector<HTMLButtonElement>('[data-xp-send]')!.click();
    await vi.waitFor(() => expect(calls).toContain('ask lib/lua sha256:7'));
  });

  it('asks before a private path goes to a model elsewhere; closing the form is a no', async () => {
    const { m, page, calls, answers } = await show();
    answers.status = 'needs_confirmation';
    await openForm(page);
    expect(page.querySelector('[data-xp-private]')).not.toBeNull();
    page.querySelector<HTMLButtonElement>('[data-xp-send]')!.click();
    await vi.waitFor(() => expect(page.querySelector('[data-path-xp] [role="alert"]')).not.toBeNull());
    [...page.querySelectorAll<HTMLButtonElement>('[data-path-xp] button')].find((b) => b.textContent === 'Schließen')!.click();
    await vi.waitFor(() => expect(calls).toContain('drop'));
    expect(calls).not.toContain('confirm');
    expect(sent(m)).toEqual([]);
  });
});
