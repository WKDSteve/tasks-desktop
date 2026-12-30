// @vitest-environment jsdom
// The side bar of the areas Tasks and Plan in the whole page: open at first where the table of the views says so, its sections
// with what they hold, one filter for the bar and the page, and no section without anything to show.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.svelte';

vi.mock('./lib/logo', () => ({ logo: '' }));
import { make, snapshot } from './lib/appDouble';
import { task } from './lib/fixtures';
// The page loads these parts on demand. Read here, their compile is no part of a test's time.
import './views/ListView.svelte';
import './views/SidePlan.svelte';
import './views/SideTasks.svelte';

let page: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(async () => {
  if (page) await unmount(page);
  made?.app.stop();
  page = undefined;
  made = undefined;
  document.body.innerHTML = '';
});

async function start(view: string, capabilities: string[] | null = null, tags = ['ui']) {
  made = make({ token: 't', prefs: new Map([['tasks-desktop.view', view]]) });
  made.hub.capabilities = capabilities;
  made.hub.doc = { ...snapshot([task('pub/alpha', { status: 'open', tags }), task('lib/beta', { status: 'doing' })]), incomplete: [] };
  made.app.setLang('en');
  page = mount(App, { target: document.body, props: { app: made.app, code: null } });
  flushSync();
  for (let i = 0; i < 20 && made.app.phase !== 'ready'; i += 1) await new Promise((r) => setTimeout(r, 5));
  await tick();
  flushSync();
  return made;
}

const sections = () => [...document.querySelectorAll<HTMLDetailsElement>('details[data-section]')];
const section = (id: string) => sections().find((s) => s.dataset['section'] === id)!;
const boxes = (id: string) => [...section(id).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];

it('stands open beside the list, the long lists folded and not drawn; ticking an area narrows the page', async () => {
  const { app } = await start('list');
  const ids = sections().map((s) => s.dataset['section']);
  expect(ids.slice(-3)).toEqual(['filters', 'areas', 'tags']);
  expect(section('filters').open).toBe(true);
  expect(section('areas').open).toBe(false);
  expect(boxes('areas')).toEqual([]);

  section('areas').querySelector<HTMLElement>('summary')!.click();
  await vi.waitFor(() => {
    flushSync();
    expect(boxes('areas').length).toBe(2);
  });
  boxes('areas')[0]!.click();
  flushSync();
  expect(app.filter.areas).toEqual([boxes('areas')[0]!.closest('label')!.textContent!.split(' (')[0]!.trim()]);
  // A ticked box is no text field: the keys of the page work on from it.
  const box = boxes('areas')[0]!;
  box.focus();
  for (const key of ['g', 'b']) box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  flushSync();
  expect(app.view).toBe('board');
  app.setView('list');
  flushSync();
  // The head says how many are chosen, also once it is folded.
  expect(section('areas').querySelector('summary')!.textContent).toContain('1');
});

it('is closed at first on the board, and there is none in an area without sections', async () => {
  const { app } = await start('board');
  expect(app.view).toBe('board');
  expect(document.querySelector('[data-saved-filters]')).toBeNull();
  app.setView('reports');
  flushSync();
  expect(sections().length).toBe(0);
});

it('leaves the saved views out when the engine has none', async () => {
  await start('list', ['finished']);
  expect(sections().map((s) => s.dataset['section'])).toEqual(['filters', 'areas', 'tags']);
});

it('leaves the tags out while no task has one', async () => {
  await start('list', ['finished'], []);
  expect(sections().map((s) => s.dataset['section'])).toEqual(['filters', 'areas']);
});

it('beside the plan: the plans with every task first, the projects, and the warnings counted in the head', async () => {
  const { app } = await start('plan');
  // Neither plans nor projects nor a warning in this vault: no section, so no side bar.
  expect(sections()).toEqual([]);
  const plan = { id: 'pub/app', title: 'The app', areas: ['pub'], phase_order: [], valid: true, etag: 'e' };
  app.snapshot = {
    ...app.snapshot!,
    plans: [plan],
    projects: [{ ...plan, id: 'pub/big', title: 'The big one' }],
    plan: { ...app.snapshot!.plan, cycles: [['pub/alpha', 'lib/beta']], conflict_groups: [], warnings: [] },
  } as unknown as NonNullable<typeof app.snapshot>;
  flushSync();
  expect(sections().map((s) => s.dataset['section'])).toEqual(['plans', 'projects', 'warnings']);
  expect(section('warnings').open).toBe(false);
  expect(section('warnings').querySelector('summary')!.textContent).toContain('1');
  await vi.waitFor(() => {
    flushSync();
    expect(section('plans').querySelectorAll('button').length).toBe(2);
  });
  section('plans').querySelector<HTMLButtonElement>('[data-side-row="pub/app"]')!.click();
  flushSync();
  expect([app.view, app.planChoice]).toEqual(['plan', 'pub/app']);
  // The cycle is none of the tasks of this plan.
  expect(sections().map((s) => s.dataset['section'])).toEqual(['plans', 'projects']);
});
