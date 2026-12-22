// @vitest-environment jsdom
// The project tree: projects closed at first, a node opens and closes in place, the keyboard does the same, a name goes
// to its page.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { Snapshot } from '../lib/contract';
import { task } from '../lib/fixtures';
import ProjectTree from './ProjectTree.svelte';

let mounted: ReturnType<typeof mount>[] = [];
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  for (const m of mounted) void unmount(m);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const rollup = { plans_total: 1, plans_done: 0, plans_parked: 0, tasks_open: 2, tasks_done: 0, own_open: 0, days_open: 1 };

async function shown(more: object[] = []): Promise<HTMLElement> {
  const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime() });
  made = m;
  m.hub.capabilities = ['projects'];
  m.hub.doc = {
    ...snapshot([task('a/one', { title: 'First task', plan: 'a/app' }), task('a/two', { title: 'Second task', plan: 'a/app' })]),
    plans: [{ id: 'a/app', title: 'App plan', status: 'doing', areas: [], phase_order: [], valid: true, project: 'ALL/mobile' }],
    projects: [{ id: 'ALL/mobile', title: 'Mobile project', status: 'doing', areas: ['ALL'], phase_order: [], valid: true, plans: ['a/app'], rollup }, ...more],
  } as unknown as Snapshot;
  await m.app.start(null);
  await vi.waitFor(() => expect(m.app.projects.length).toBe(1 + more.length));
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(ProjectTree, { target: root, props: { app: m.app } }));
  flushSync();
  return root;
}

const rowsOf = (root: HTMLElement) => [...root.querySelectorAll('[data-row]')].map((r) => `${r.getAttribute('data-row')}:${r.getAttribute('aria-expanded') ?? '-'}`);

describe('the project tree', () => {
  it('shows the project closed, opens it with the arrow and the plan after it', async () => {
    const root = await shown();
    expect(rowsOf(root)).toEqual(['project:false']);
    root.querySelector<HTMLButtonElement>('[data-row="project"] [data-arrow]')!.click();
    flushSync();
    expect(rowsOf(root)).toEqual(['project:true', 'plan:false']);
    root.querySelector<HTMLButtonElement>('[data-row="plan"] [data-arrow]')!.click();
    flushSync();
    expect(rowsOf(root)).toEqual(['project:true', 'plan:true', 'task:-', 'task:-']);
    expect(root.querySelector('[data-row="plan"]')?.getAttribute('aria-level')).toBe('2');
  });

  it('opens and closes a node with Right and Left, and opens or closes everything with the buttons', async () => {
    const root = await shown();
    const name = root.querySelector<HTMLButtonElement>('[data-row="project"] .name')!;
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    flushSync();
    expect(rowsOf(root)).toEqual(['project:true', 'plan:false']);
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    flushSync();
    expect(rowsOf(root)).toEqual(['project:false']);
    root.querySelector<HTMLButtonElement>('[data-tree="open-all"]')!.click();
    flushSync();
    expect(rowsOf(root)).toEqual(['project:true', 'plan:true', 'task:-', 'task:-']);
    root.querySelector<HTMLButtonElement>('[data-tree="close-all"]')!.click();
    flushSync();
    expect(rowsOf(root)).toEqual(['project:false']);
  });

  it('goes to the page of a project or a plan from its name', async () => {
    const root = await shown();
    root.querySelector<HTMLButtonElement>('[data-row="project"] .name')!.click();
    expect(made?.app.view).toBe('plan');
    expect(made?.app.projectChoice).toBe('ALL/mobile');
  });

  it('leaves a learning project to the tab of the learning plans', async () => {
    const course = { id: 'ALL/net', title: 'Course', status: 'doing', areas: [], phase_order: [], valid: true, plans: [], rollup };
    const root = await shown([{ ...course, project_kind: 'learning' }, { ...course, id: 'ALL/plain', title: 'Plain project' }]);
    expect([...root.querySelectorAll('[data-row="project"] .name')].map((n) => n.textContent)).toEqual(['Mobile project', 'Plain project']);
    root.querySelector<HTMLButtonElement>('[data-tree="open-all"]')!.click();
    flushSync();
    expect(root.textContent).not.toContain('Course');
  });
});
