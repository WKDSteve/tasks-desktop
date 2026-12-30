// @vitest-environment jsdom
// The sections of the side bar of the area Plan: the plan or the project shown is marked, a press opens another one,
// a long list can be narrowed, and the warnings are those of the chosen plan.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { Snapshot } from '../lib/contract';
import { task } from '../lib/fixtures';
import SidePlan from './SidePlan.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const entry = (id: string, title: string) => ({ id, title, areas: ['pub'], phase_order: [], valid: true, etag: `e-${id}` });

async function show(section: 'plans' | 'projects' | 'warnings', plans = [entry('pub/app', 'The app'), entry('pub/site', 'The site')]) {
  made = make({ token: 't' });
  made.hub.doc = {
    ...snapshot([task('pub/a', { plan: 'pub/app' }), task('pub/b', { plan: 'pub/site' })]),
    plans,
    projects: [entry('pub/big', 'The big one')],
    plan: {
      summary: { tasks: 2, ready: 2, decision: 0, waiting: 0, stuck: 0, freed: 0, parked: 0 },
      critical_path: { days: 0, path: [], unknown_effort: 0 },
      stage_sizes: [],
      cycles: [['pub/a', 'pub/x']],
      conflict_groups: [],
      warnings: [{ code: 'later', msg: 'b is late', id: 'pub/b' }],
    },
  } as unknown as Snapshot;
  await made.app.start(null);
  made.app.setLang('en');
  const onopened = vi.fn();
  mounted = mount(SidePlan, { target: document.body, props: { app: made.app, section, onopened } });
  flushSync();
  return { app: made.app, onopened };
}
async function settle(): Promise<void> {
  await tick();
  flushSync();
}
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[data-side-row]')];
const row = (id: string) => rows().find((r) => r.dataset['sideRow'] === id)!;
const marked = () => rows().filter((r) => r.getAttribute('aria-current') === 'true').map((r) => r.dataset['sideRow']);

it('opens a plan from any view and marks it in the plan view only; the first row is every task', async () => {
  const { app, onopened } = await show('plans');
  app.setView('tree');
  await settle();
  expect(rows().map((r) => r.dataset['sideRow'])).toEqual(['', 'pub/app', 'pub/site']);
  expect(marked()).toEqual([]);
  row('pub/app').click();
  await settle();
  expect([app.view, app.planChoice]).toEqual(['plan', 'pub/app']);
  expect(marked()).toEqual(['pub/app']);
  expect(onopened).toHaveBeenCalledOnce();
  row('').click();
  await settle();
  expect(app.planChoice).toBe('');
  expect(marked()).toEqual(['']);
});

it('a project gives way to a plan and the other way round', async () => {
  const { app, onopened } = await show('projects');
  app.setView('plan');
  app.planChoice = 'pub/app';
  await settle();
  expect(marked()).toEqual([]);
  row('pub/big').click();
  await settle();
  expect([app.projectChoice, app.planChoice]).toEqual(['pub/big', '']);
  expect(marked()).toEqual(['pub/big']);
  expect(onopened).toHaveBeenCalledOnce();
});

it('a long list has a field that narrows it, and Escape shows all of it again', async () => {
  await show('plans', Array.from({ length: 12 }, (_, i) => entry(`pub/p${i}`, `Plan number ${i}`)));
  const field = document.querySelector<HTMLInputElement>('input[type="search"]')!;
  field.value = 'number 11';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  expect(rows().map((r) => r.dataset['sideRow'])).toEqual(['pub/p11']);
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await settle();
  expect(rows().length).toBe(13);
});

it('warns of what the chosen plan holds, and of everything without one', async () => {
  const { app } = await show('warnings');
  const text = () => document.querySelector('ul')!.textContent!;
  expect(document.querySelectorAll('li').length).toBe(2);
  app.planChoice = 'pub/site';
  await settle();
  expect(document.querySelectorAll('li').length).toBe(1);
  expect(text()).toContain('b is late');
  app.planChoice = 'pub/app';
  await settle();
  expect(text()).toContain('pub/a → pub/x');
});
