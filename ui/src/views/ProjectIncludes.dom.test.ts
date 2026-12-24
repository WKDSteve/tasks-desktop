// @vitest-environment jsdom
// An overview project (capability `project_includes`): its page lists the projects it includes with the figures of the
// engine and the engine's sum, a project says which ones it is part of, and without the fields nothing is drawn.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { Snapshot } from '../lib/contract';
import ProjectPage from './ProjectPage.svelte';

let mounted: ReturnType<typeof mount>[] = [];
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  for (const m of mounted) void unmount(m);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const rollup = { plans_total: 0, plans_done: 0, plans_parked: 0, tasks_open: 0, tasks_done: 0, own_open: 0, days_open: 0 };
const project = (id: string, title: string, more: object = {}) => ({ id, title, status: 'doing', areas: [], phase_order: [], valid: true, plans: [], rollup, ...more });

// The figures of the sum are not those of the rows added up: the engine counts a path in two of them once.
const overview = [
  project('a/top', 'Technology', {
    includes: [
      { id: 'a/one', kind: 'project', title: 'Electronics', status: 'doing', paths_total: 2, paths_done: 1, paths_percent: 75 },
      { id: 'a/empty', kind: 'project', title: 'Empty', status: 'planning' },
      { id: 'a/old', kind: 'project', title: 'Old one', status: 'done', paths_total: 2, paths_done: 2, paths_percent: 100 },
      { id: 'a/nowhere', kind: 'unknown' },
    ],
    with_included: { paths_total: 3, paths_done: 2, paths_percent: 81 },
  }),
  project('a/one', 'Electronics', { included_by: ['a/gone', 'a/top'] }),
  project('a/empty', 'Empty', { status: 'planning', included_by: ['a/top'] }),
];

async function page(projects: object[], id: string): Promise<HTMLElement> {
  const m = make({ token: 't', now: new Date('2026-12-24T10:00:00').getTime() });
  made = m;
  m.hub.capabilities = ['projects', 'project_includes'];
  m.hub.doc = { ...snapshot([]), plans: [], projects } as unknown as Snapshot;
  await m.app.setLang('en');
  await m.app.start(null);
  await vi.waitFor(() => expect(m.app.projects.length).toBe(projects.length));
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(ProjectPage, { target: root, props: { app: m.app, projectId: id } }));
  flushSync();
  return root;
}

const words = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('an overview project', () => {
  it('lists the projects it includes in the order of its file, with their state and the figures of the engine', async () => {
    const root = await page(overview, 'a/top');
    expect([...root.querySelectorAll('[data-part]')].map(words)).toEqual([
      'Electronics doing 1/2 learning paths · 75 %',
      'Empty planning no learning paths',
      'Old one finished 2/2 learning paths · 100 %',
      'a/nowhere unknown',
    ]);
    const bar = root.querySelector('[data-part="a/one"] [role="meter"]');
    expect(bar?.getAttribute('aria-valuenow')).toBe('75');
    expect(bar?.getAttribute('aria-valuetext')).toBe('1/2 learning paths · 75 %');
    expect(bar?.getAttribute('aria-label')).toBe('Electronics');
  });

  it('shows the sum the engine counted, not one of the rows', async () => {
    const root = await page(overview, 'a/top');
    expect(words(root.querySelector('[data-sum]'))).toBe('All together 2/3 learning paths · 81 %');
  });

  it('opens an open project from its row; a finished and an unknown one have no page to go to', async () => {
    const root = await page(overview, 'a/top');
    expect(root.querySelector('[data-part="a/old"] button')).toBeNull();
    expect(root.querySelector('[data-part="a/nowhere"] button')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-part="a/one"] button')!.click();
    expect(made?.app.projectChoice).toBe('a/one');
  });

  it('has no sum when nothing below it has a learning path', async () => {
    const root = await page([project('a/top', 'Top', { includes: [{ id: 'a/x', kind: 'unknown' }] })], 'a/top');
    expect(root.querySelectorAll('[data-part]')).toHaveLength(1);
    expect(root.querySelector('[data-sum]')).toBeNull();
  });
});

describe('a project that is part of others', () => {
  it('names them, with the way to an open one', async () => {
    const root = await page(overview, 'a/one');
    const line = root.querySelector('[data-included-by]');
    expect(words(line)).toBe('Part of: a/gone, Technology');
    expect(line?.querySelectorAll('button')).toHaveLength(1);
    line?.querySelector('button')?.click();
    expect(made?.app.projectChoice).toBe('a/top');
    expect(root.querySelector('[data-part]')).toBeNull();
  });
});

describe('an engine without the capability', () => {
  it('draws the page as before', async () => {
    const root = await page([project('a/plain', 'Plain')], 'a/plain');
    expect(words(root.querySelector('h2'))).toBe('Plain');
    expect(root.querySelector('[data-included-by], [data-part], [data-sum]')).toBeNull();
    expect(root.textContent).not.toContain('Projects in this one');
  });
});
