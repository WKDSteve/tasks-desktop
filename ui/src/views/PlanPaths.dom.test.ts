// @vitest-environment jsdom
// The learning paths of a plan (capability `path_plan`): the plan view shows them on a line of their own with the
// engine's figures, an open path of an earlier stage as a hint, and a click opens the path; the panel that finishes a
// plan and the question before a finish name the paths that stay open. A plan without paths looks as before.
import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { Result, Snapshot } from '../lib/contract';
import { task } from '../lib/fixtures';
import DoneDialog from './DoneDialog.svelte';
import PlanView from './PlanView.svelte';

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

function vault(): Snapshot {
  const plan = { areas: ['pub'], phase_order: ['lernen', 'bau'], valid: true, etag: 'sha256:t' };
  return {
    ...snapshot([task('pub/own', { title: 'Own task', etag: 'e1', plan: 'pub/target' })]),
    plans: [
      { ...plan, id: 'pub/target', title: 'Target plan', learning_paths: { total: 3, done: 1, percent: 58, open: ['pub/lua', 'pub/sql'], earlier: ['pub/lua'] } },
      { ...plan, id: 'pub/other', title: 'Other plan' },
    ],
    projects: [],
    plan: {
      summary: { tasks: 1, ready: 1, decision: 0, waiting: 0, stuck: 0, freed: 0, parked: 0 },
      critical_path: { days: 0, path: [], unknown_effort: 0 },
      stage_sizes: [],
      cycles: [],
      conflict_groups: [],
      warnings: [],
    },
  } as unknown as Snapshot;
}

async function show(view: Component<{ app: Made['app'] }>, plan = 'pub/target') {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = [...(m.hub.capabilities ?? []), 'plan_close', 'path_plan'];
  m.hub.doc = vault();
  // the second open path cannot be named: the list does not hold it
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p', digest: 'd', items: [{ id: 'pub/lua', title: 'Lua lernen', phase: 'lernen' }], incomplete: [] };
  await m.app.start(null);
  m.app.setLang('en');
  m.app.planChoice = plan;
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(view, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  document.body.replaceChildren();
});

describe('the learning paths of a plan', () => {
  it('stand on a line of their own with the figures of the engine, and open with a click', async () => {
    const { m, root } = await show(PlanView);
    const line = root.querySelector('[data-plan-paths]')!;
    expect(line.querySelector('[data-plan-paths-progress]')!.textContent).toBe('1 of 3 finished · 58 %');
    const chips = [...line.querySelectorAll<HTMLButtonElement>('[data-path]')];
    expect(chips.map((c) => [c.dataset.path, c.textContent])).toEqual([['pub/lua', 'Lua lernenlernen'], ['pub/sql', 'pub/sql']]);
    expect(chips[0]!.getAttribute('aria-label')).toBe('Show the learning path Lua lernen');
    expect(line.querySelector('[data-plan-paths-earlier]')!.textContent).toBe('Still open from an earlier stage: Lua lernen. Nothing waits for it.');
    chips[0]!.click();
    expect([m.app.view, m.app.pathChoice]).toEqual(['paths', 'pub/lua']);
  });

  it('are not there for a plan without any, and the list of the paths is not read for it', async () => {
    const { m, root } = await show(PlanView, 'pub/other');
    expect(root.querySelector('[data-plan-paths]')).toBeNull();
    m.app.planChoice = '';
    await settle();
    expect(root.querySelector('[data-plan-paths]')).toBeNull();
  });

  it('are named before the plan is finished by hand', async () => {
    const { m, root } = await show(PlanView);
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: true,
      results: [{ n: 1, op: 'plan_close', id: 'pub/target', ok: true, outcome: 'would_close', changed_ids: [], paths_open: ['pub/lua', 'pub/sql'] }],
    } as unknown as Result;
    [...root.querySelectorAll('button')].find((b) => b.textContent!.includes('Finish the plan'))!.click();
    await settle();
    expect(root.querySelector('.close-panel [data-paths-open]')!.textContent).toBe('Learning paths that stay open: pub/lua, pub/sql');
  });

  it('are named in the question before a finish that closes the plan', async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    const { m, root } = await show(DoneDialog);
    m.app.finishing = { id: 'pub/own', preview: { to: 'x', confirm: 'c', closes_plan: 'pub/target', paths_open: ['pub/lua'] } as never };
    await settle();
    expect(root.querySelector('[data-paths-open]')!.textContent).toBe('Learning paths of the plan that stay open: pub/lua.');
  });
});
