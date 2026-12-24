// @vitest-environment jsdom
// Questions for the self check of a path: the button only where they help and can be had, the exact text before
// anything is sent, the proposals unticked and drawn as text, only the ticked ones written, on the version read.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { PathDocument, PathEntry } from '../lib/contract';
import type { QuestionsState } from '../lib/pathQuestions';
import PathsView from './PathsView.svelte';

type Made = ReturnType<typeof make>;
const progress = { learned: 0, seen: 0, dropped: 0, open: 1, blocked: 0, total: 1 };
const TEXT = 'Path: Lua lernen\n\nPoints:\n1. Tabellen\n';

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

function doc(have = 1): PathDocument {
  return {
    kind: 'tasks.path',
    rev: 'r',
    digest: 'd',
    path: entry,
    body: '',
    body_truncated: false,
    nodes: [{ index: 1, line: 11, depth: 0, children: 0, mark: '[ ]', state: 'open', derived: 'open', closed: false, label: 'Tabellen', key: 'tables', progress }],
    progress,
    self_check: { questions: Array.from({ length: have }, (_, i) => `Frage ${i}?`), min: 8, max: 12 },
    tree_problems: [],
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

async function show(o: { ai?: boolean; have?: number; capabilities?: string[] | null } = {}) {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = o.capabilities ?? null;
  m.hub.aiDesktopFound = { installed: o.ai ?? true, running: o.ai ?? true };
  m.hub.doc = snapshot([], 'rev:1');
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [entry], incomplete: [] };
  m.hub.pathDocs.set('lib/lua', doc(o.have));
  const calls: string[] = [];
  const answers = { status: 'running', state: { status: 'done' } as QuestionsState, refuse: null as ApiError | null };
  Object.assign(m.hub, {
    questionsText: async (path: string) => {
      calls.push(`text ${path}`);
      return { text: TEXT, digest: 'sha256:7', count: 11, have: 1, private: answers.status === 'needs_confirmation' };
    },
    askQuestions: async (path: string, digest: string) => {
      calls.push(`ask ${path} ${digest}`);
      if (answers.refuse) throw answers.refuse;
      return { job_id: 'j', status: answers.status, private: false };
    },
    questionsJob: async () => answers.state,
    confirmQuestions: async () => void calls.push('confirm'),
    dropQuestions: async () => void calls.push('drop'),
  });
  await m.app.start(null);
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(PathsView, { target: page, props: { app: m.app } });
  await vi.waitFor(() => expect(page.querySelector('[data-point="tables"]')).not.toBeNull());
  await settle();
  return { m, page, calls, answers };
}
const opener = (page: HTMLElement) => page.querySelector<HTMLButtonElement>('[data-questions-open]');
async function openForm(page: HTMLElement): Promise<void> {
  await vi.waitFor(() => expect(opener(page)).not.toBeNull());
  opener(page)!.click();
  await vi.waitFor(() => expect(page.querySelector('[data-questions-text]')).not.toBeNull());
}
const sent = (m: Made) => m.hub.sent.flatMap((r) => r.ops);

describe('PathsView: questions for the self check', () => {
  it('offers them only with ai-desktop, an engine that writes them, and fewer questions than a path should have', async () => {
    const { page } = await show();
    await vi.waitFor(() => expect(opener(page)?.textContent).toBe('Fragen vorschlagen lassen …'));
  });
  it.each([
    ['no ai-desktop', { ai: false }],
    ['enough questions', { have: 8 }],
    ['an engine without the operation', { capabilities: ['paths', 'path'] }],
  ])('does not offer them: %s', async (_, o) => {
    const { m, page } = await show(o);
    // What decides is read: an absent button is a decision, not a page still loading.
    await vi.waitFor(() => expect(m.app.aiDesktop).not.toBeNull());
    await settle();
    expect(opener(page)).toBeNull();
  });

  it('shows the text first, sends on the button, and writes only the ticked questions', async () => {
    const { m, page, calls, answers } = await show();
    answers.state = {
      status: 'done',
      draft: { questions: [{ question: 'Warum <b>Tabellen</b>?', point: '1' }, { question: '## Level', point: '9' }] },
    };
    await openForm(page);
    expect(page.querySelector('[data-questions-text]')?.textContent).toBe(TEXT);
    expect(calls).toEqual(['text lib/lua']);
    page.querySelector<HTMLButtonElement>('[data-questions-send]')!.click();
    await vi.waitFor(() => expect(page.querySelectorAll('[data-path-questions] input')).toHaveLength(2));
    expect(calls).toEqual(['text lib/lua', 'ask lib/lua sha256:7']);
    const form = page.querySelector<HTMLElement>('[data-path-questions]')!;
    expect(form.querySelector('b, h2')).toBeNull();
    expect(form.textContent).toContain('Warum <b>Tabellen</b>?');
    expect(form.textContent).toContain('zu: Tabellen');
    const boxes = [...form.querySelectorAll<HTMLInputElement>('input')];
    expect(boxes.map((b) => b.checked)).toEqual([false, false]);
    const take = form.querySelector<HTMLButtonElement>('[data-questions-take]')!;
    expect(take.disabled).toBe(true);
    expect(sent(m)).toEqual([]);
    boxes[0]!.click();
    flushSync();
    take.click();
    await vi.waitFor(() => expect(sent(m)).toEqual([{ op: 'path_questions', id: 'lib/lua', add: ['Warum <b>Tabellen</b>?'], if_match: 'e1' }]));
  });

  it('keeps the focus in the form as its stages change, and leaves it to a person who went on elsewhere', async () => {
    const { page, answers } = await show();
    answers.state = { status: 'done', draft: { questions: [{ question: 'Warum?' }] } };
    await openForm(page);
    const form = page.querySelector<HTMLElement>('[data-path-questions]')!;
    await vi.waitFor(() => expect(form.contains(document.activeElement)).toBe(true));
    const send = page.querySelector<HTMLButtonElement>('[data-questions-send]')!;
    send.focus();
    send.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(form.querySelector('input')));
    if (mounted) void unmount(mounted);
    mounted = undefined;
    document.body.replaceChildren();
    made?.app.stop();

    const second = await show();
    second.answers.state = { status: 'running' };
    await openForm(second.page);
    second.page.querySelector<HTMLButtonElement>('[data-questions-send]')!.click();
    const other = document.createElement('input');
    document.body.append(other);
    await settle();
    other.focus();
    second.answers.state = { status: 'done', draft: { questions: [{ question: 'Warum?' }] } };
    await vi.waitFor(() => expect(second.page.querySelector('[data-path-questions] input')).not.toBeNull(), { timeout: 5000 });
    await settle();
    expect(document.activeElement).toBe(other);
  });

  it('asks before a private path goes to a model elsewhere; closing the form is a no', async () => {
    const { m, page, calls, answers } = await show();
    answers.status = 'needs_confirmation';
    await openForm(page);
    expect(page.querySelector('[data-questions-private]')).not.toBeNull();
    page.querySelector<HTMLButtonElement>('[data-questions-send]')!.click();
    await vi.waitFor(() => expect(page.querySelector('[data-path-questions] [role="alert"]')).not.toBeNull());
    [...page.querySelectorAll<HTMLButtonElement>('[data-path-questions] button')].find((b) => b.textContent === 'Schließen')!.click();
    await vi.waitFor(() => expect(calls).toContain('drop'));
    expect(calls).not.toContain('confirm');
    expect(sent(m)).toEqual([]);
  });

  it.each([
    ['ai_desktop_too_old', 'Es braucht ein Update'],
    ['ai_desktop_not_running', 'ai-desktop läuft nicht'],
    ['text_changed', 'inzwischen geändert'],
    ['ai_desktop_failed', 'Keine Vorschläge: gone'],
  ])('says why there are none (%s) and writes nothing', async (code, words) => {
    const { m, page, answers } = await show();
    answers.refuse = new ApiError(409, code, 'gone');
    await openForm(page);
    page.querySelector<HTMLButtonElement>('[data-questions-send]')!.click();
    await vi.waitFor(() => expect(page.querySelector('[data-path-questions] [role="alert"]')?.textContent).toContain(words));
    expect(sent(m)).toEqual([]);
  });
});
