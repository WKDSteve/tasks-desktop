// @vitest-environment jsdom
// The working order in a DOM, with its effects running: it asks the engine for the order of an area and draws the rows
// as they came, each with its reason, and apart what is held; the choices reach the engine as they were made; a move
// (Alt+Down on the grip, the arrow buttons) is asked as a dry run first, a refusal is said in the engine's words, more
// than five files wait for a yes, and after the write the list is read again and compared.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { Result, TaskEntry } from '../lib/contract';
import WorkOrderView from './WorkOrderView.svelte';

type Made = ReturnType<typeof make>;

Element.prototype.scrollIntoView ??= function () {};

const task = (slug: string, title: string): TaskEntry =>
  ({ id: `pub/${slug}`, area: 'pub', slug, title, status: 'open', etag: `sha256:${slug}` }) as unknown as TaskEntry;
const TASKS = [task('one', 'One'), task('two', 'Two'), task('three', 'Three'), task('held', 'Held')];

const order = (ids: string[]) => ({
  kind: 'tasks.work_order',
  area: 'pub',
  variant: 'default',
  entries: ids.map((id, i) => ({ id, why: `reason of ${id}`, ...(i === 0 ? { actor: 'cdx' } : {}), ...(i === 1 ? { claimed_by: 'someone' } : {}) })),
  held: [{ id: 'pub/held', code: 'external', why: 'waits for other/x', waits_for: ['other/x'] }],
  incomplete: [],
});

const result = (over: Partial<Result['results'][number]>, dry = false): Result =>
  ({
    kind: 'tasks.result',
    ok: over.ok !== false,
    dry_run: dry,
    results: [{ n: 1, op: 'reorder', id: 'pub/one', ok: true, outcome: 'changed', ...over }],
  }) as unknown as Result;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}

async function show(opts: { caps?: string[]; ids?: string[]; readOnly?: boolean } = {}) {
  const m = make({ token: 't', ...(opts.readOnly ? { readOnly: true } : {}) });
  made = m;
  m.hub.capabilities = opts.caps ?? ['ops', 'reorder', 'work_order', 'reorder_basis', 'reorder_area'];
  m.hub.doc = snapshot(TASKS, 'rev:1');
  m.hub.workOrderDoc = order(opts.ids ?? ['pub/one', 'pub/two', 'pub/three']);
  await m.app.start(null);
  m.app.setLang('en');
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(WorkOrderView, { target: page, props: { app: m.app } });
  await settle();
  return { m, page };
}

const rows = (page: HTMLElement) => [...page.querySelectorAll<HTMLElement>('[data-workorder-rows] > li[data-id]')];
const control = (page: HTMLElement, id: string, name: string) =>
  rows(page).find((li) => li.dataset['id'] === id)!.querySelector<HTMLButtonElement>(`button[data-control="${name}"]`)!;
const note = (page: HTMLElement) => page.querySelector<HTMLElement>('[data-workorder-note]')!;
const choose = async (page: HTMLElement, name: string, value: string) => {
  const select = page.querySelector<HTMLSelectElement>(`[data-workorder-${name}]`)!;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('WorkOrderView', () => {
  it('draws the rows in the order of the engine, each with its reason, and apart what is held', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    expect(m.hub.workOrderCalls[0]).toEqual({ area: 'pub' });
    expect(rows(page).map((li) => li.dataset['id'])).toEqual(['pub/one', 'pub/two', 'pub/three']);
    expect(rows(page)[0]!.textContent).toContain('One');
    expect(rows(page)[0]!.querySelector('[data-workorder-why]')!.textContent).toBe('reason of pub/one');
    expect(rows(page)[0]!.textContent).toContain('AI');
    expect(rows(page)[1]!.textContent).toContain('claimed by someone');
    expect(page.querySelector('[data-workorder-count]')!.textContent).toBe('3 to work through, 1 held');
    const held = page.querySelector<HTMLElement>('[data-workorder-held] li')!;
    expect(held.dataset['code']).toBe('external');
    expect(held.textContent).toContain('waits for a task outside this area');
    expect(held.textContent).toContain('waits for other/x');
    // the grip names the task and its place, and the edges have no step further
    expect(control(page, 'pub/two', 'grip').getAttribute('aria-label')).toBe('Move "Two", place 2 of 3');
    expect(control(page, 'pub/one', 'up').disabled).toBe(true);
    expect(control(page, 'pub/three', 'down').disabled).toBe(true);
  });

  it('asks the engine for what was chosen, and moves rows only in the standard order', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    await choose(page, 'variant', 'quick');
    await choose(page, 'actor', 'none');
    await vi.waitFor(() => expect(m.hub.workOrderCalls.at(-1)).toEqual({ area: 'pub', variant: 'quick', actor: 'none' }));
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    expect(page.querySelector('[data-workorder-fixed]')).not.toBeNull();
    expect(page.querySelector('button[data-control="grip"]')).toBeNull();
    expect(page.querySelector('button[data-control="up"]')).toBeNull();
  });

  it('opens the first row with "Open the next task"', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    page.querySelector<HTMLButtonElement>('[data-workorder-next]')!.click();
    await settle();
    expect(m.app.selectedId).toBe('pub/one');
    expect(m.app.peeking).toBe(true);
  });

  it('moves a row with Alt+Down: a dry run first, then the write, then the list is read again', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 1 }, true), result({ writes: 1 })];
    const grip = control(page, 'pub/one', 'grip');
    grip.focus();
    // what the engine answers after the write
    m.hub.workOrderDoc = order(['pub/two', 'pub/one', 'pub/three']);
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(note(page).dataset['workorderNote']).toBe('ok'));
    const sent = m.hub.sent.slice(-2);
    expect(sent[0]!.dry_run).toBe(true);
    expect(sent[0]!.ops).toEqual([{ op: 'reorder', id: 'pub/one', after: 'pub/two', basis: 'work_order', area: 'pub', if_match: 'sha256:one' }]);
    expect(sent[1]!.dry_run).toBeUndefined();
    expect(sent[1]!.ops).toEqual(sent[0]!.ops);
    expect(rows(page).map((li) => li.dataset['id'])).toEqual(['pub/two', 'pub/one', 'pub/three']);
    expect(note(page).textContent).toContain('Moved "One" to place 2.');
    // the focus stays on the grip of the row that moved
    await vi.waitFor(() => expect(document.activeElement).toBe(control(page, 'pub/one', 'grip')));
  });

  it('a plain arrow key on the grip moves nothing', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    const before = m.hub.sent.length;
    control(page, 'pub/one', 'grip').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await settle();
    expect(m.hub.sent.length).toBe(before);
  });

  it('says the reason of the engine when it does not take the place, and writes nothing', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    m.hub.ops_queue = [
      result({ ok: false, outcome: 'failed', error: { code: 'invalid_argument', message: 'pub/three waits for pub/two', retryable: false } }, true),
    ];
    const before = m.hub.sent.length;
    control(page, 'pub/three', 'up').click();
    await vi.waitFor(() => expect(note(page).dataset['workorderNote']).toBe('refused'));
    expect(note(page).textContent).toContain('The engine does not place "Three" there: pub/three waits for pub/two');
    expect(m.hub.sent.length).toBe(before + 1);
    expect(m.hub.sent.at(-1)!.dry_run).toBe(true);
  });

  it('says so when the engine took the write and the row still stands where it stood', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 1 }, true), result({ writes: 1 })];
    control(page, 'pub/one', 'down').click();
    await vi.waitFor(() => expect(note(page).dataset['workorderNote']).toBe('kept'));
    expect(note(page).textContent).toContain('"One" stands where it stood');
  });

  it('judges a move by the newest list when the hub tells of a change while the list is read again', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 1 }, true), result({ writes: 1 })];
    const moved = order(['pub/two', 'pub/one', 'pub/three']);
    // the read after the write is held; meanwhile the hub tells of a change, and the page reads once more
    // (every read after the write is held until the page has asked again, so the order of the answers is known)
    const held = Promise.withResolvers<void>();
    let calls = 0;
    m.hub.workOrder = async () => {
      calls += 1;
      await held.promise;
      return moved as never;
    };
    control(page, 'pub/one', 'down').click();
    await vi.waitFor(() => expect(m.hub.sent.at(-1)?.dry_run).toBeUndefined());
    await settle();
    const before = calls;
    expect(before).toBeGreaterThan(0);
    m.hub.doc = snapshot(TASKS, 'rev:2');
    await m.app.refresh();
    await vi.waitFor(() => expect(calls).toBeGreaterThan(before));
    held.resolve();
    await vi.waitFor(() => expect(note(page).dataset['workorderNote']).not.toBe(''));
    expect(note(page).dataset['workorderNote']).toBe('ok');
    expect(note(page).textContent).toContain('Moved "One" to place 2.');
  });

  it('claims nothing about the place when the list could not be read after the write', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 1 }, true), result({ writes: 1 })];
    m.hub.workOrder = async () => {
      throw new ApiError(504, 'timeout', 'no answer in time');
    };
    control(page, 'pub/one', 'down').click();
    await vi.waitFor(() => expect(page.querySelector('[data-workorder-stale]')).not.toBeNull());
    await vi.waitFor(() => expect(control(page, 'pub/one', 'down').disabled).toBe(false));
    expect(note(page).textContent.trim()).toBe('');
  });

  it('leaves the focus where the person went while the move was written', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 1 }, true), result({ writes: 1 })];
    const held = Promise.withResolvers<void>();
    m.hub.workOrder = async () => {
      await held.promise;
      return order(['pub/two', 'pub/one', 'pub/three']) as never;
    };
    control(page, 'pub/one', 'grip').focus();
    control(page, 'pub/one', 'down').click();
    await vi.waitFor(() => expect(m.hub.sent.at(-1)?.dry_run).toBeUndefined());
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    elsewhere.focus();
    held.resolve();
    await vi.waitFor(() => expect(note(page).dataset['workorderNote']).toBe('ok'));
    await vi.waitFor(() => expect(control(page, 'pub/one', 'grip').disabled).toBe(false));
    await settle();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('drops a move, and what the engine says of it, when another order was chosen before the answer', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    const held = Promise.withResolvers<void>();
    const ops = m.hub.ops.bind(m.hub);
    m.hub.ops = async (body) => {
      await held.promise;
      return ops(body);
    };
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 9 }, true)];
    const before = m.hub.sent.length;
    control(page, 'pub/one', 'down').click();
    await settle();
    await choose(page, 'variant', 'quick');
    held.resolve();
    await vi.waitFor(() => expect(m.hub.sent.length).toBe(before + 1));
    await settle();
    expect(page.querySelector('[data-workorder-confirm]')).toBeNull();
    expect(m.hub.sent.length).toBe(before + 1);
  });

  it('shows no failure of the order before while the next one is asked for', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    m.hub.workOrder = async () => {
      throw new ApiError(504, 'timeout', 'no answer in time');
    };
    await choose(page, 'variant', 'quick');
    await vi.waitFor(() => expect(page.querySelector('[role="alert"]')?.textContent).toContain('no answer in time'));
    m.hub.workOrder = () => new Promise(() => {});
    await choose(page, 'variant', 'default');
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('marks characters nobody can see in a note and in a reason, as in the row', async () => {
    const hidden = String.fromCharCode(0x202e);
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    const moved = order(['pub/one', 'pub/two', 'pub/three']);
    moved.entries[1]!.why = `claimed by ${hidden}x`;
    moved.held[0]!.waits_for = [`other/${hidden}x`];
    m.hub.workOrderDoc = moved;
    m.hub.doc = snapshot([task('one', `On${hidden}e`), ...TASKS.slice(1)], 'rev:2');
    await m.app.refresh();
    await vi.waitFor(() => expect(rows(page)[0]!.textContent).not.toContain('One'));
    await vi.waitFor(() => expect(rows(page)[1]!.textContent).toContain('claimed by'));
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 1 }, true), result({ writes: 1 })];
    control(page, 'pub/one', 'down').click();
    await vi.waitFor(() => expect(note(page).dataset['workorderNote']).toBe('kept'));
    expect(note(page).textContent).not.toContain(hidden);
    expect(rows(page)[1]!.textContent).not.toContain(hidden);
    expect(page.querySelector('[data-workorder-held]')!.textContent).not.toContain(hidden);
  });

  // jsdom knows no layout (every row is at 0) and no pointer capture: a pointer above 0 is before the first row.
  const pointer = (el: Element, type: string, y: number) =>
    el.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientY: y, button: 0 }), { pointerId: 1 }));
  async function hold(page: HTMLElement, id: string): Promise<HTMLButtonElement> {
    const grip = control(page, id, 'grip');
    grip.setPointerCapture = () => {};
    pointer(grip, 'pointerdown', 0);
    pointer(grip, 'pointermove', -10);
    await settle();
    expect(page.querySelector('[data-workorder-marker]')).not.toBeNull();
    return grip;
  }

  it('places a dragged row where the line stood, also when the list changed while it was held', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    const grip = await hold(page, 'pub/three');
    // another session wrote: the first row is another one now
    m.hub.workOrderDoc = order(['pub/two', 'pub/one', 'pub/three']);
    m.hub.doc = snapshot(TASKS, 'rev:2');
    await m.app.refresh();
    await vi.waitFor(() => expect(rows(page).map((li) => li.dataset['id'])).toEqual(['pub/two', 'pub/one', 'pub/three']));
    m.hub.ops_queue = [result({ id: 'pub/three', outcome: 'would_change', writes: 1 }, true), result({ id: 'pub/three', writes: 1 })];
    pointer(grip, 'pointerup', -10);
    await vi.waitFor(() => expect(m.hub.sent.at(-1)?.ops[0]).toMatchObject({ op: 'reorder', id: 'pub/three' }));
    expect(m.hub.sent.at(-1)!.ops[0]).toMatchObject({ before: 'pub/one' });
  });

  it('cancels a drag, and says so, when the held row left the list', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    const grip = await hold(page, 'pub/three');
    const sent = m.hub.sent.length;
    m.hub.workOrderDoc = order(['pub/one', 'pub/two']);
    m.hub.doc = snapshot(TASKS, 'rev:2');
    await m.app.refresh();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(2));
    await vi.waitFor(() => expect(note(page).textContent).toContain('"Three" is no longer in the list'));
    expect(page.querySelector('[data-workorder-marker]')).toBeNull();
    pointer(grip, 'pointerup', -10);
    await settle();
    expect(m.hub.sent.length).toBe(sent);
  });

  it('says above the list that it could not be read again, and keeps what stood there', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    expect(page.querySelector('[data-workorder-stale]')).toBeNull();
    m.hub.workOrderError = new ApiError(503, 'engine_unavailable', 'the engine does not answer');
    m.hub.doc = snapshot(TASKS, 'rev:2');
    await m.app.refresh();
    await vi.waitFor(() => expect(page.querySelector('[data-workorder-stale]')).not.toBeNull());
    expect(page.querySelector('[data-workorder-stale]')!.textContent).toContain('the engine does not answer');
    expect(rows(page)).toHaveLength(3);
    // the next read that works takes the line away
    m.hub.workOrderError = null;
    m.hub.doc = snapshot(TASKS, 'rev:3');
    await m.app.refresh();
    await vi.waitFor(() => expect(page.querySelector('[data-workorder-stale]')).toBeNull());
  });

  it('keeps the hint of the grip off the rows: one line above the list, which every grip names', async () => {
    const { page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    const grip = control(page, 'pub/one', 'grip');
    expect(grip.hasAttribute('data-hint')).toBe(false);
    const line = page.querySelector<HTMLElement>(`#${grip.getAttribute('aria-describedby')}`)!;
    expect(line.textContent).toContain('Alt+Up');
  });

  it('waits for a yes before more than five files are written, and writes nothing on a no', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 23 }, true)];
    control(page, 'pub/one', 'down').click();
    await vi.waitFor(() => expect(page.querySelector('[data-workorder-confirm]')).not.toBeNull());
    const confirm = page.querySelector<HTMLElement>('[data-workorder-confirm]')!;
    expect(confirm.textContent).toContain('This numbers 23 tasks of this area anew.');
    const sent = m.hub.sent.length;
    // no: nothing is sent
    confirm.querySelectorAll('button')[1]!.click();
    await settle();
    expect(page.querySelector('[data-workorder-confirm]')).toBeNull();
    expect(m.hub.sent.length).toBe(sent);
    // again, and yes: the same operation goes out for real
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 23 }, true), result({ writes: 23 })];
    m.hub.workOrderDoc = order(['pub/two', 'pub/one', 'pub/three']);
    control(page, 'pub/one', 'down').click();
    await vi.waitFor(() => expect(page.querySelector('[data-workorder-confirm]')).not.toBeNull());
    page.querySelector<HTMLButtonElement>('[data-workorder-confirm] button')!.click();
    await vi.waitFor(() => expect(note(page).dataset['workorderNote']).toBe('ok'));
    expect(m.hub.sent.at(-1)!.dry_run).toBeUndefined();
    expect(m.hub.sent.at(-1)!.ops[0]).toMatchObject({ op: 'reorder', id: 'pub/one', after: 'pub/two', basis: 'work_order', area: 'pub' });
  });

  it('exactly five files are written without a question', async () => {
    const { m, page } = await show();
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    m.hub.ops_queue = [result({ outcome: 'would_change', writes: 5 }, true), result({ writes: 5 })];
    m.hub.workOrderDoc = order(['pub/two', 'pub/one', 'pub/three']);
    control(page, 'pub/one', 'down').click();
    await vi.waitFor(() => expect(note(page).dataset['workorderNote']).toBe('ok'));
    expect(page.querySelector('[data-workorder-confirm]')).toBeNull();
  });

  it('offers no move in a vault that is read only, and says why', async () => {
    const { page } = await show({ readOnly: true });
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    expect(page.querySelector('button[data-control="grip"]')).toBeNull();
    expect(page.querySelector('[data-workorder-fixed]')!.textContent).toContain('read only');
  });

  it('offers no move with an engine that would number tasks of other areas', async () => {
    const { page } = await show({ caps: ['ops', 'reorder', 'work_order', 'reorder_basis'] });
    await vi.waitFor(() => expect(rows(page)).toHaveLength(3));
    expect(page.querySelector('button[data-control="grip"]')).toBeNull();
    expect(page.querySelector('[data-workorder-fixed]')!.textContent).toContain('newer engine');
  });

  it('says that the engine gives no working order, without asking for one', async () => {
    const { m, page } = await show({ caps: ['ops', 'reorder'] });
    expect(page.textContent).toContain('does not give a working order yet');
    expect(m.hub.workOrderCalls).toHaveLength(0);
  });
});
