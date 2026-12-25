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

const rowsOf = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-row]')].map((r) => `${r.getAttribute('data-row')}:${r.querySelector('[role="treeitem"]')?.getAttribute('aria-expanded') ?? '-'}`);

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
    expect(root.querySelector('[data-row="plan"] [role="treeitem"]')?.getAttribute('aria-level')).toBe('2');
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

  // The key sequence of the tree pattern, as a person without a mouse uses it.
  it('is one tab stop, and the keys of a tree move through it', async () => {
    const root = await shown();
    root.querySelector<HTMLButtonElement>('[data-tree="open-all"]')!.click();
    flushSync();
    const items = () => [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    const press = (key: string) => {
      (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      flushSync();
    };
    const here = () => document.activeElement?.textContent?.trim();
    expect(items().map((i) => i.textContent?.trim())).toEqual(['Mobile project', 'App plan', 'First task', 'Second task']);
    // The row that takes the focus is the tree item itself, and only one of them is a stop for Tab.
    expect(items().filter((i) => i.tabIndex === 0).length).toBe(1);
    expect(items().every((i) => i.matches('button'))).toBe(true);
    expect(items().map((i) => i.getAttribute('aria-level'))).toEqual(['1', '2', '3', '3']);
    // Which one of how many: the rows are a flat list, so the tree has to say it.
    expect(items().map((i) => `${i.getAttribute('aria-posinset')}/${i.getAttribute('aria-setsize')}`)).toEqual(['1/1', '1/1', '1/2', '2/2']);
    expect(items().map((i) => i.getAttribute('aria-expanded'))).toEqual(['true', 'true', null, null]);

    items()[0]!.focus();
    press('ArrowDown');
    expect(here()).toBe('App plan');
    press('ArrowRight');
    expect(here()).toBe('First task');
    press('ArrowDown');
    expect(here()).toBe('Second task');
    press('ArrowLeft');
    expect(here()).toBe('App plan');
    press('End');
    expect(here()).toBe('Second task');
    press('Home');
    expect(here()).toBe('Mobile project');
    // A letter belongs to the single-key shortcuts of the app while they are on: the tree leaves it alone.
    expect(made!.app.shortcuts).toBe(true);
    const letter = new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true });
    (document.activeElement as HTMLElement).dispatchEvent(letter);
    flushSync();
    expect(letter.defaultPrevented).toBe(false);
    expect(here()).toBe('Mobile project');
    // With the shortcuts off it searches by the first letters, and the page does not get the key as well.
    made!.app.setShortcuts(false);
    flushSync();
    const typedKey = new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true });
    (document.activeElement as HTMLElement).dispatchEvent(typedKey);
    flushSync();
    expect(typedKey.defaultPrevented).toBe(true);
    expect(here()).toBe('Second task');
    // What describes an item is one element: an id with a space in it would be read as two.
    for (const item of items()) {
      const id = item.getAttribute('aria-describedby')!;
      expect(id).toMatch(/^tree-meta-\d+$/);
      expect(root.querySelector(`[id="${id}"]`)).not.toBeNull();
    }
    // The stop for Tab follows the focus, so coming back lands where the person was.
    expect(items().filter((i) => i.tabIndex === 0).map((i) => i.textContent?.trim())).toEqual(['Second task']);
    press('ArrowUp');
    press('ArrowUp');
    press('ArrowLeft');
    expect(rowsOf(root)).toEqual(['project:true', 'plan:false']);
    expect(here()).toBe('App plan');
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
