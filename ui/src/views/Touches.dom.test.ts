// @vitest-environment jsdom
// `touches` in the page (capability `touches`): the detail chooses the plans a task plays into and writes the whole
// list, the plan page names what it plays into and what plays into it with the open contributions under its stages,
// and the connections show the plans. Without the capability none of it is there.
import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { Snapshot } from '../lib/contract';
import { task } from '../lib/fixtures';
import CrossView from './CrossView.svelte';
import Detail from './Detail.svelte';
import PlanView from './PlanView.svelte';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await tick();
    await Promise.resolve();
    flushSync();
  }
}

/** A vault with three plans: `pub/side` plays into `pub/target`, and so does the task `pub/direct`. */
function vault(): Snapshot {
  const tasks = [
    task('pub/direct', { title: 'Direct', etag: 'e1', touches: ['pub/target'] } as never),
    task('pub/member', { title: 'Member of side', etag: 'e1', plan: 'pub/side' }),
    task('pub/own', { title: 'Own task', etag: 'e1', plan: 'pub/target' }),
  ];
  return {
    ...snapshot(tasks),
    plans: [
      { id: 'pub/target', title: 'Target plan', areas: ['pub'], phase_order: [], valid: true, etag: 'sha256:t',
        touched_by: { plans: ['pub/side'], tasks: ['pub/direct'], open: 2 } },
      { id: 'pub/side', title: 'Side plan', areas: ['pub'], phase_order: [], valid: true, etag: 'sha256:s', touches: ['pub/target'] },
      { id: 'pub/other', title: 'Other plan', areas: ['pub'], phase_order: [], valid: true, etag: 'sha256:o' },
    ],
    projects: [],
    plan: {
      summary: { tasks: 3, ready: 3, decision: 0, waiting: 0, stuck: 0, freed: 0, parked: 0 },
      critical_path: { days: 0, path: [], unknown_effort: 0 },
      stage_sizes: [],
      cycles: [],
      conflict_groups: [],
      warnings: [],
    },
  } as unknown as Snapshot;
}

async function show(view: Component<{ app: Made['app'] }>, touches: boolean, prepare: (m: Made) => void = () => undefined) {
  const m = make({ token: 't' });
  made = m;
  if (touches) m.hub.capabilities = [...(m.hub.capabilities ?? []), 'touches'];
  m.hub.doc = vault();
  await m.app.start(null);
  prepare(m);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(view, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

const sent = (m: Made): string[] =>
  m.hub.sent.flatMap((r) => r.ops.map((op) => (op.op === 'set' ? `${op.id} ${JSON.stringify(op.patch)}` : op.op)));

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the detail', () => {
  it('chooses the plans a task plays into, its own plan not among them, and writes the whole list', async () => {
    const { m, root } = await show(Detail, true, (x) => (x.app.selectedId = 'pub/direct'));
    const field = root.querySelector('fieldset[data-field="touches"]');
    expect(field).not.toBeNull();
    expect(root.querySelector('dd[data-field="touches"]')?.textContent).toBe('Target plan');
    field!.querySelector<HTMLButtonElement>('button')!.click();
    await settle();
    const boxes = [...field!.querySelectorAll<HTMLLabelElement>('li label')];
    expect(boxes.map((l) => l.textContent?.trim())).toEqual(['Other plan', 'Side plan', 'Target plan']);
    boxes[1]!.querySelector('input')!.click();
    await settle();
    expect(sent(m)).toEqual(['pub/direct {"touches":["pub/target","pub/side"]}']);
  });

  it('takes the key out when the last plan is taken away', async () => {
    const { m, root } = await show(Detail, true, (x) => (x.app.selectedId = 'pub/direct'));
    const field = root.querySelector('fieldset[data-field="touches"]')!;
    field.querySelector<HTMLButtonElement>('button')!.click();
    await settle();
    const target = [...field.querySelectorAll<HTMLLabelElement>('li label')].find((l) => l.textContent?.includes('Target'));
    target!.querySelector('input')!.click();
    await settle();
    expect(sent(m)).toEqual(['pub/direct {"touches":null}']);
  });

  /** The detail with the choice open: its field, a box by its label, the ticked labels. */
  async function choosing(prepare: (m: Made) => void = () => undefined) {
    const { m, root } = await show(Detail, true, (x) => {
      x.app.selectedId = 'pub/direct';
      prepare(x);
    });
    const field = root.querySelector<HTMLElement>('fieldset[data-field="touches"]')!;
    field.querySelector<HTMLButtonElement>('button')!.click();
    await settle();
    const labels = () => [...root.querySelectorAll<HTMLLabelElement>('fieldset[data-field="touches"] li label')];
    const box = (name: string) => labels().find((l) => l.textContent?.includes(name))!.querySelector('input')!;
    const ticked = () => labels().filter((l) => l.querySelector('input')!.checked).map((l) => l.textContent?.trim());
    const tickBox = async (name: string) => {
      box(name).focus();
      box(name).click();
      await settle();
    };
    /** What the file says from the next read on. */
    const file = (touches: string[]) => {
      m.hub.doc = { ...vault(), rev: 'rev:2', digest: 'rev:2', tasks: vault().tasks.map((x) => (x.id === 'pub/direct' ? { ...x, etag: 'e2', touches } : x)) } as Snapshot;
    };
    return { m, root, box, ticked, tickBox, file };
  }
  /** Until the write and the read after it have ended. */
  async function written(m: Made): Promise<void> {
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
    await settle();
  }

  it('keeps the choice open and the focus on the box after a tick, so the next plan is one click away', async () => {
    const { m, box, ticked, tickBox, file } = await choosing();
    const before = box('Side plan');
    file(['pub/target', 'pub/side']);
    await tickBox('Side plan');
    await written(m);
    expect(m.app.writes).toBe(1);
    expect(box('Side plan')).toBe(before);
    expect(document.activeElement).toBe(before);
    expect(ticked()).toEqual(['Side plan', 'Target plan']);
    await tickBox('Other plan');
    await written(m);
    expect(sent(m)).toEqual([
      'pub/direct {"touches":["pub/target","pub/side"]}',
      'pub/direct {"touches":["pub/target","pub/side","pub/other"]}',
    ]);
  });

  it('shows what the file says after a tick that was refused, with the choice still open', async () => {
    const { m, box, ticked, tickBox } = await choosing();
    m.hub.next_ops = new ApiError(409, 'conflict', 'the file changed');
    await tickBox('Side plan');
    await written(m);
    expect(m.app.writes).toBe(1);
    expect(ticked()).toEqual(['Target plan']);
    expect(document.activeElement).toBe(box('Side plan'));
  });

  it('takes back a tick made while a write is on its way, and keeps the one being written', async () => {
    const { m, ticked, tickBox, file } = await choosing();
    const { promise, resolve } = Promise.withResolvers<void>();
    m.hub.holdOps = promise;
    await tickBox('Side plan');
    expect(ticked()).toEqual(['Side plan', 'Target plan']);
    await tickBox('Other plan');
    expect(ticked()).toEqual(['Side plan', 'Target plan']);
    expect(sent(m)).toHaveLength(1);
    file(['pub/target', 'pub/side']);
    resolve();
    await written(m);
    expect(ticked()).toEqual(['Side plan', 'Target plan']);
  });

  it('closes the choice when another task is shown', async () => {
    const { m, root } = await choosing();
    m.app.selectedId = 'pub/member';
    await settle();
    expect(root.querySelector('fieldset[data-field="touches"]')).not.toBeNull();
    expect(root.querySelector('fieldset[data-field="touches"] .popup')).toBeNull();
  });

  it('has no such field without the capability', async () => {
    const { root } = await show(Detail, false, (x) => (x.app.selectedId = 'pub/direct'));
    expect(root.querySelector('[data-field="touches"]')).toBeNull();
  });
});

describe('the plan page', () => {
  it('names the plans that play into it, the open contributions, and lists them under the stages', async () => {
    const { root } = await show(PlanView, true, (x) => (x.app.planChoice = 'pub/target'));
    const into = root.querySelector('[data-touches-in]');
    expect(into?.querySelector('[data-plan="pub/side"]')?.textContent).toBe('Side plan');
    expect(into?.querySelector('[data-touched-open]')?.getAttribute('data-touched-open')).toBe('2');
    const list = root.querySelector('[data-contributions]');
    expect([...list!.querySelectorAll('li')].map((li) => li.dataset['id'])).toEqual(['pub/direct', 'pub/member']);
    // the plan's own tasks are in its stages, not among the contributions
    expect(list!.querySelector('[data-id="pub/own"]')).toBeNull();
  });

  it('names the plan a plan plays into, and shows that plan on a click', async () => {
    const { m, root } = await show(PlanView, true, (x) => (x.app.planChoice = 'pub/side'));
    const out = root.querySelector('[data-touches-out]');
    out!.querySelector<HTMLButtonElement>('[data-plan="pub/target"]')!.click();
    await settle();
    expect(m.app.planChoice).toBe('pub/target');
  });

  it('shows none of it without the capability', async () => {
    const { root } = await show(PlanView, false, (x) => (x.app.planChoice = 'pub/target'));
    expect(root.querySelector('[data-touches]')).toBeNull();
    expect(root.querySelector('[data-contributions]')).toBeNull();
  });
});

describe('the connections', () => {
  it('shows the plans others play into in the mode of the plans', async () => {
    const { m, root } = await show(CrossView, true);
    root.querySelector<HTMLButtonElement>('[data-mode="plans"]')!.click();
    await settle();
    const rows = [...root.querySelectorAll<HTMLLIElement>('[data-cross-plans] li[data-plan]')];
    expect(rows.map((r) => r.dataset['plan'])).toEqual(['pub/target']);
    expect(rows[0]!.querySelector('[data-from-plan="pub/side"]')?.textContent).toBe('Side plan');
    expect(rows[0]!.querySelector('[data-from-task="pub/direct"]')?.textContent).toBe('Direct');
    rows[0]!.querySelector<HTMLButtonElement>('button')!.click();
    await settle();
    expect([m.app.view, m.app.planChoice]).toEqual(['plan', 'pub/target']);
  });

  it('has only the areas without the capability', async () => {
    const { root } = await show(CrossView, false);
    expect(root.querySelector('[data-mode]')).toBeNull();
  });
});
