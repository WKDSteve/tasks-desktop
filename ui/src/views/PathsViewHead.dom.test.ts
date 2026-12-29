// @vitest-environment jsdom
// The head of a path set in the view (capability `path_set`): the form, loaded when opened, filled with the head the
// engine read, sent as one `path_set` with only what changed on the version read and closed when written; a link that
// is no web address said and not sent; the projects offered from the snapshot; none of it without the capability.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { PathDocument, PathEntry, PathProgress } from '../lib/contract';
import PathsView from './PathsView.svelte';

type Made = ReturnType<typeof make>;

const progress = (p: Partial<PathProgress> = {}): PathProgress => ({ learned: 0, seen: 0, dropped: 0, open: 0, blocked: 0, total: 0, ...p });

function entry(extra: Partial<PathEntry> = {}): PathEntry {
  return {
    id: 'lib/lua',
    area: 'lib',
    slug: 'lua',
    title: 'Lua lernen',
    status: 'doing',
    areas: ['lib', 'tools'],
    tags: ['on-workstation'],
    project: 'lib/curriculum',
    links: ['https://www.lua.org'],
    summary: '',
    has_tree: true,
    points: 2,
    progress: progress({ open: 1, total: 1 }),
    file: 'lib/ROADMAP/paths/lua.md',
    etag: 'e1',
    valid: true,
    problems: [],
    ...extra,
  };
}

function doc(extra: Partial<PathEntry> = {}): PathDocument {
  return {
    kind: 'tasks.path',
    rev: 'r',
    digest: 'd',
    path: entry(extra),
    body: '',
    body_truncated: false,
    nodes: [
      { index: 1, line: 10, depth: 0, children: 1, mark: '', derived: 'open', closed: false, label: 'Lua', key: 'lua', progress: progress({ open: 1, total: 1 }) },
      { index: 2, line: 11, depth: 1, parent: 1, children: 0, mark: '[ ]', state: 'open', derived: 'open', closed: false, label: 'syntax', key: 'syntax', progress: progress({ open: 1, total: 1 }) },
    ],
    progress: progress({ open: 1, total: 1 }),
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

async function show(opts: { capabilities?: string[] | null; doc?: PathDocument; snapshot?: object } = {}): Promise<{ m: Made; page: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = opts.capabilities === undefined ? null : opts.capabilities;
  m.hub.doc = { ...snapshot([], 'rev:1'), ...opts.snapshot };
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [entry()], incomplete: [] };
  m.hub.pathDocs.set('lib/lua', opts.doc ?? doc());
  await m.app.start(null);
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(PathsView, { target: page, props: { app: m.app } });
  await settle();
  await vi.waitFor(() => expect(page.querySelector('[data-point="syntax"]')).not.toBeNull());
  return { m, page };
}

const sentOps = (m: Made) => m.hub.sent.flatMap((r) => r.ops);
function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function choose(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function openForm(page: HTMLElement): Promise<HTMLFormElement> {
  page.querySelector<HTMLButtonElement>('[data-head-open]')!.click();
  await vi.waitFor(() => expect(page.querySelector('[data-head-form]')).not.toBeNull());
  await settle();
  return page.querySelector<HTMLFormElement>('[data-head-form]')!;
}
const field = (form: HTMLElement, id: string) => form.querySelector<HTMLInputElement>(`#${id}`)!;

describe('PathsView: setting the head of a path', () => {
  it('shows the day the path is aimed at with the hours a week, and sets it in the form', async () => {
    const due = { due: '2027-01-05', due_plan: { in_days: 14, weekly_min: 1.5, weekly_max: 2 } };
    const { m, page } = await show({ doc: doc(due) });
    await m.app.setLang('en');
    await settle();
    const line = page.querySelector('[data-path-due]')!;
    expect(line.textContent?.trim()).toBe('Target day: Jan 5, 2027 · in 14 days · 1.5–2 h a week needed');
    expect(line.classList.contains('past')).toBe(false);
    const form = await openForm(page);
    expect(field(form, 'path-head-due').value).toBe('2027-01-05');
    type(field(form, 'path-head-due'), '2027-02-01');
    form.requestSubmit();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'path_set', id: 'lib/lua', patch: { due: '2027-02-01' }, if_match: 'e1' }]));
  });

  it('says a target day that has passed, and offers none with an engine that does not know it', async () => {
    const passed = await show({ doc: doc({ due: '2026-01-05', due_plan: { in_days: -3 } }) });
    expect(passed.page.querySelector('[data-path-due]')?.classList.contains('past')).toBe(true);
    void unmount(mounted!);
    mounted = undefined;
    passed.m.app.stop();
    document.body.replaceChildren();
    const { page } = await show({ capabilities: ['paths', 'path', 'path_set'] });
    expect(page.querySelector('[data-path-due]')).toBeNull();
    expect((await openForm(page)).querySelector('#path-head-due')).toBeNull();
  });

  it('fills the form with the head read, sends only what changed as one path_set on the version read, and closes', async () => {
    const { m, page } = await show();
    const form = await openForm(page);
    expect(field(form, 'path-head-title').value).toBe('Lua lernen');
    expect(field(form, 'path-head-status').value).toBe('doing');
    expect(field(form, 'path-head-areas').value).toBe('lib, tools');
    expect(field(form, 'path-head-links').value).toBe('https://www.lua.org');
    expect(field(form, 'path-head-tags').value).toBe('on-workstation');
    type(field(form, 'path-head-title'), 'Lua richtig lernen');
    choose(form.querySelector<HTMLSelectElement>('#path-head-status')!, 'parked');
    type(field(form, 'path-head-links'), '');
    type(field(form, 'path-head-icon'), '🌙');
    form.requestSubmit();
    await vi.waitFor(() =>
      expect(sentOps(m)).toEqual([
        {
          op: 'path_set',
          id: 'lib/lua',
          patch: { title: 'Lua richtig lernen', status: 'parked', links: null, icon: '🌙' },
          if_match: 'e1',
        },
      ]),
    );
    await vi.waitFor(() => expect(page.querySelector('[data-head-form]')).toBeNull());
    // the focus goes back to the button that opened the form, not to the page
    await vi.waitFor(() => expect(document.activeElement?.matches('[data-head-open]')).toBe(true));
  });

  it('sends nothing for a form that was not changed, and says so', async () => {
    const { m, page } = await show();
    const form = await openForm(page);
    form.requestSubmit();
    await vi.waitFor(() => expect(form.querySelector('[data-head-unchanged]')).not.toBeNull());
    expect(sentOps(m)).toEqual([]);
  });

  it('says a link that is no web address and sends nothing', async () => {
    const { m, page } = await show();
    const form = await openForm(page);
    type(field(form, 'path-head-links'), 'ftp://x, https://ok.example');
    form.requestSubmit();
    await settle();
    expect(sentOps(m)).toEqual([]);
    expect(form.querySelector('[role="alert"]')?.textContent).toContain('ftp://x');
    expect(field(form, 'path-head-links').getAttribute('aria-invalid')).toBe('true');
  });

  it('offers the open projects of the snapshot, the one the path names too, and a project can be taken away', async () => {
    const { m, page } = await show();
    m.hub.doc = { ...snapshot([], 'rev:2'), projects: [{ id: 'lib/curriculum', title: 'Curriculum', status: 'doing' }, { id: 'lib/old', title: 'Old', status: 'done' }, { id: 'lib/new', title: 'New' }] } as never;
    await m.app.refresh();
    await settle();
    const form = await openForm(page);
    const select = form.querySelector<HTMLSelectElement>('#path-head-project')!;
    expect([...select.options].map((o) => o.value)).toEqual(['', 'lib/curriculum', 'lib/new']);
    expect(select.value).toBe('lib/curriculum');
    choose(select, '');
    form.requestSubmit();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'path_set', id: 'lib/lua', patch: { project: null }, if_match: 'e1' }]));
  });

  it('offers the pictures of the path as covers', async () => {
    const d = doc();
    d.path.assets = ['assets/cover.png', 'assets/badges/star.png', 'assets/notes.txt', 'assets/img/sub.webp'];
    const { m, page } = await show({ doc: d });
    const form = await openForm(page);
    const select = form.querySelector<HTMLSelectElement>('#path-head-cover')!;
    // the pictures of the path, in its subfolders too; the badges are a place of their own
    expect([...select.options].map((o) => o.value)).toEqual(['', 'assets/cover.png', 'assets/img/sub.webp']);
    choose(select, 'assets/cover.png');
    form.requestSubmit();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'path_set', id: 'lib/lua', patch: { cover: 'assets/cover.png' }, if_match: 'e1' }]));
  });

  it('moves to the version read when the path changed meanwhile: an untouched field follows, a typed one stays, the next Save is not a conflict', async () => {
    const { m, page } = await show();
    const form = await openForm(page);
    choose(form.querySelector<HTMLSelectElement>('#path-head-status')!, 'parked');
    // the path is written elsewhere (a new version, another title) and read again while the form is open
    m.hub.pathDocs.set('lib/lua', doc({ title: 'Renamed elsewhere', etag: 'e2' }));
    page.querySelector<HTMLButtonElement>('[data-point="syntax"] button.mark')!.click();
    await vi.waitFor(() => expect(field(form, 'path-head-title').value).toBe('Renamed elsewhere'));
    expect(form.querySelector<HTMLSelectElement>('#path-head-status')!.value).toBe('parked');
    form.requestSubmit();
    await vi.waitFor(() =>
      expect(sentOps(m).at(-1)).toEqual({ op: 'path_set', id: 'lib/lua', patch: { status: 'parked' }, if_match: 'e2' }),
    );
  });

  it('says a blank title and sends nothing, with the focus on the field', async () => {
    const { m, page } = await show();
    const form = await openForm(page);
    type(field(form, 'path-head-title'), '  ');
    choose(form.querySelector<HTMLSelectElement>('#path-head-status')!, 'parked');
    form.requestSubmit();
    await settle();
    expect(sentOps(m)).toEqual([]);
    expect(form.querySelector('[role="alert"]')?.textContent).toBe('Ein Titel ist nötig.');
    expect(field(form, 'path-head-title').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement?.id).toBe('path-head-title');
  });

  it('puts the focus in the form when it opens', async () => {
    const { page } = await show();
    await openForm(page);
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('path-head-title'));
  });

  it('lets a bad link the file already holds stay: a change of the title is sent', async () => {
    const { m, page } = await show({ doc: doc({ links: ['ftp://old'] }) });
    const form = await openForm(page);
    type(field(form, 'path-head-title'), 'Lua anders');
    form.requestSubmit();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'path_set', id: 'lib/lua', patch: { title: 'Lua anders' }, if_match: 'e1' }]));
  });

  it('gives the focus back to the button that opened the form on Cancel', async () => {
    const { page } = await show();
    const form = await openForm(page);
    [...form.querySelectorAll('button')].find((b) => b.textContent === 'Abbrechen')!.click();
    await vi.waitFor(() => expect(page.querySelector('[data-head-form]')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement?.matches('[data-head-open]')).toBe(true));
  });

  it('sends the tags as typed, and offers the field only to an engine with path_tags', async () => {
    const { m, page } = await show();
    const form = await openForm(page);
    type(field(form, 'path-head-tags'), 'on-workstation, rust');
    form.requestSubmit();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'path_set', id: 'lib/lua', patch: { tags: ['on-workstation', 'rust'] }, if_match: 'e1' }]));
  });

  it('follows the tags written elsewhere while the form is open, unless the person typed in the field', async () => {
    const { m, page } = await show();
    const form = await openForm(page);
    m.hub.pathDocs.set('lib/lua', doc({ tags: ['rust', 'lua'], etag: 'e2' }));
    page.querySelector<HTMLButtonElement>('[data-point="syntax"] button.mark')!.click();
    await vi.waitFor(() => expect(field(form, 'path-head-tags').value).toBe('rust, lua'));
    // a field the person typed in keeps the typing when the file changes again
    type(field(form, 'path-head-tags'), 'mine');
    m.hub.pathDocs.set('lib/lua', doc({ tags: ['other'], etag: 'e3' }));
    page.querySelector<HTMLButtonElement>('[data-point="syntax"] button.mark')!.click();
    await vi.waitFor(() => expect(form.querySelector<HTMLInputElement>('#path-head-title')!.value).toBe('Lua lernen'));
    await settle();
    expect(field(form, 'path-head-tags').value).toBe('mine');
  });

  it('does not let a list be edited that holds an entry with a comma, and still sends a change of the title', async () => {
    const { m, page } = await show({ doc: doc({ areas: ['lib,x'], tags: ['a,b'], links: ['https://x.example/a,b'] }) });
    const form = await openForm(page);
    for (const id of ['path-head-areas', 'path-head-tags', 'path-head-links']) {
      expect(field(form, id).disabled).toBe(true);
      expect(field(form, id).title).not.toBe('');
    }
    expect(field(form, 'path-head-icon').disabled).toBe(false);
    type(field(form, 'path-head-title'), 'Lua anders');
    form.requestSubmit();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'path_set', id: 'lib/lua', patch: { title: 'Lua anders' }, if_match: 'e1' }]));
  });

  it('does not show the tags field without the capability path_tags, and writes no tags then', async () => {
    const { m, page } = await show({ capabilities: ['paths', 'path', 'path_set'], doc: doc({ tags: undefined }) });
    const form = await openForm(page);
    expect(form.querySelector('#path-head-tags')).toBeNull();
    type(field(form, 'path-head-title'), 'Lua anders');
    form.requestSubmit();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'path_set', id: 'lib/lua', patch: { title: 'Lua anders' }, if_match: 'e1' }]));
  });

  const HOSTS = {
    plans: [
      { id: 'lib/app', title: 'App', areas: ['lib'], phase_order: ['lernen', 'bau'], valid: true },
      { id: 'lib/two', title: 'Zwei', areas: ['lib'], phase_order: ['bau', 'ende'], valid: true },
    ],
    projects: [{ id: 'lib/curriculum', title: 'Curriculum', areas: ['lib'], phase_order: ['eins'], valid: true, rollup: {} }],
  };
  const options = (form: HTMLElement, id: string) => [...form.querySelectorAll<HTMLOptionElement>(`#${id} option`)].map((o) => o.value);

  it('sets the plan and its stage beside the project, and drops a stage the next plan does not name', async () => {
    const { m, page } = await show({ snapshot: HOSTS });
    const form = await openForm(page);
    // without a plan the stages are those of the project
    expect(options(form, 'path-head-phase')).toEqual(['', 'eins']);
    choose(form.querySelector('#path-head-plan')!, 'lib/app');
    await settle();
    expect(options(form, 'path-head-phase')).toEqual(['', 'lernen', 'bau']);
    choose(form.querySelector('#path-head-phase')!, 'lernen');
    choose(form.querySelector('#path-head-plan')!, 'lib/two');
    await settle();
    expect(field(form, 'path-head-phase').value).toBe('');
    // nothing chosen after that: the dropped stage must not be sent for the plan that does not name it
    form.requestSubmit();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'path_set', id: 'lib/lua', patch: { plan: 'lib/two' }, if_match: 'e1' }]));
  });

  it('names plan and stage under the title and opens the plan; a finished plan stays named and offered', async () => {
    const { m, page } = await show({ snapshot: HOSTS, doc: doc({ plan: 'lib/app', phase: 'lernen' }) });
    const line = () => page.querySelector<HTMLElement>('[data-path-plan]')!;
    expect(line().textContent!.replace(/\s+/g, ' ').trim()).toBe('Plan: App · Etappe lernen');
    line().querySelector('button')!.click();
    expect([m.app.view, m.app.planChoice]).toEqual(['plan', 'lib/app']);
  });

  it('keeps a plan and a stage it does not know as the file names them', async () => {
    const { page } = await show({ snapshot: HOSTS, doc: doc({ plan: 'lib/gone', phase: 'alt' }) });
    expect(page.querySelector('[data-path-plan] button')).toBeNull();
    expect(page.querySelector('[data-path-plan]')!.textContent).toContain('lib/gone');
    const form = await openForm(page);
    expect([field(form, 'path-head-plan').value, field(form, 'path-head-phase').value]).toEqual(['lib/gone', 'alt']);
  });

  it('offers no plan to an engine without path_plan', async () => {
    const { page } = await show({ capabilities: ['paths', 'path', 'path_set'] });
    expect((await openForm(page)).querySelector('#path-head-plan')).toBeNull();
    expect(page.querySelector('[data-path-plan]')).toBeNull();
  });

  it('offers nothing without the capability', async () => {
    const { page } = await show({ capabilities: ['paths', 'path'] });
    expect(page.querySelector('[data-head-open]')).toBeNull();
  });
});
