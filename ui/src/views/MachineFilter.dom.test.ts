// @vitest-environment jsdom
// The choice of a machine above the finished tasks: the names the engine gives, one click to choose and to take off, kept
// for the next visit, and the tile Today asks for the tasks of the chosen one only.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { Snapshot } from '../lib/contract';
import { forgetMachineNames } from '../lib/machineNames';
import DailyTile from './DailyTile.svelte';
import MachineFilter from './MachineFilter.svelte';
import MachineNotice from './MachineNotice.svelte';

let mounted: ReturnType<typeof mount>[] = [];
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  for (const component of mounted) void unmount(component);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const sum = { finished: 1, by_finish: 1, closed: 1, days: [], areas: [], claims: [] };

async function start(capabilities: string[] = ['finished', 'machines']) {
  const prefs = new Map<string, string>();
  const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime(), prefs });
  made = m;
  m.hub.doc = { ...snapshot([]), plans: [], projects: [] } as unknown as Snapshot;
  m.hub.capabilities = [...(m.hub.capabilities ?? []), ...capabilities];
  m.hub.machinesDoc = { machines: [{ ...sum, name: 'box-b' }, { ...sum, name: 'box-a' }], unknown: sum, total: 3 };
  m.hub.finishedDoc = { kind: 'tasks.finished', items: [], total: 0, stats: { effort_days: 0, by_area: [], by_kind: [], by_prio: [] } };
  await m.app.start(null);
  await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());
  return { ...m, prefs };
}

function draw(component: typeof MachineFilter | typeof MachineNotice | typeof DailyTile, app: unknown): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(component, { target: root, props: { app: app as never } }));
  flushSync();
  return root;
}

const buttons = (root: HTMLElement) => [...root.querySelectorAll('button')];
const pressed = (root: HTMLElement) => buttons(root).filter((b) => b.getAttribute('aria-pressed') === 'true');

describe('the choice of a machine', () => {
  it('offers all, the machines by name and the unknown one, and keeps the choice', async () => {
    const m = await start();
    const root = draw(MachineFilter, m.app);
    await vi.waitFor(() => expect(buttons(root)).toHaveLength(4));
    expect(buttons(root).map((b) => b.textContent)).toEqual(['Alle Rechner', 'box-a', 'box-b', 'Unbekannter Rechner']);
    expect(pressed(root).map((b) => b.textContent)).toEqual(['Alle Rechner']);
    // the engine counts at most 800 days in one question and refuses more
    const asked = m.hub.machinesAsked[0] as { since: string; until: string };
    expect((Date.parse(asked.until) - Date.parse(asked.since)) / 86_400_000).toBeLessThan(800);
    buttons(root)[1]!.click();
    flushSync();
    expect([m.app.machine, m.app.machineScope()]).toEqual(['box-a', { machine: ['box-a'] }]);
    expect(pressed(root).map((b) => b.textContent)).toEqual(['box-a']);
    expect(m.prefs.get('tasks-desktop.machine')).toBe('box-a');
    buttons(root)[0]!.click();
    flushSync();
    expect(m.app.machineScope()).toEqual({});
  });

  it('comes folded, says in its head what is chosen, and keeps how it was left', async () => {
    const m = await start();
    const root = draw(MachineFilter, m.app);
    await vi.waitFor(() => expect(root.querySelector('summary')).not.toBeNull());
    const details = root.querySelector('details')!;
    const head = () => root.querySelector('summary')!.textContent;
    expect([details.open, m.app.machine]).toEqual([false, '']);
    expect(head()).toBe('Erledigt auf: Alle Rechner');
    expect(root.querySelector('.restore')).toBeNull();
    // a restriction is said and can be taken off while folded
    m.app.setMachine('box-a');
    flushSync();
    expect(head()).toBe('Erledigt auf: box-a');
    root.querySelector<HTMLButtonElement>('.restore')!.click();
    flushSync();
    expect([m.app.machine, head()]).toEqual(['', 'Erledigt auf: Alle Rechner']);
    m.app.setMachine('box-a');
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    flushSync();
    expect(m.prefs.get('tasks-desktop.machine-open')).toBe('open');
    expect(root.querySelector('.restore')).toBeNull();
    const again = make({ token: 't', prefs: m.prefs });
    expect(again.app.machineOpen).toBe(true);
    again.app.stop();
  });

  it('is not there where the engine knows no machines, and then narrows nothing', async () => {
    const m = await start(['finished']);
    m.app.setMachine('box-a');
    const root = draw(MachineFilter, m.app);
    expect(root.querySelector('button')).toBeNull();
    expect(m.app.machineScope()).toEqual({});
  });

  it('says when the kept machine is named by no task any more', async () => {
    const m = await start();
    m.app.setMachine('box-old');
    const root = draw(MachineFilter, m.app);
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain('box-old'));
    expect(pressed(root).map((b) => b.textContent)).toEqual(['box-old']);
    m.app.setMachine('BOX-A');
    flushSync();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('asks for the names once a day, not for every new list, and anew after the page of the machines', async () => {
    const m = await start();
    const root = draw(MachineFilter, m.app);
    await vi.waitFor(() => expect(buttons(root)).toHaveLength(4));
    m.app.snapshot = { ...m.app.snapshot!, rev: 'rev-2' };
    flushSync();
    draw(MachineFilter, m.app);
    expect(m.hub.machinesAsked).toHaveLength(1);
    forgetMachineNames(m.app);
    draw(MachineFilter, m.app);
    expect(m.hub.machinesAsked).toHaveLength(2);
  });

  it('does not ask before the first list of the hub', async () => {
    const m = await start();
    const list = m.app.snapshot;
    m.app.snapshot = null;
    const root = draw(MachineFilter, m.app);
    expect(m.hub.machinesAsked).toHaveLength(0);
    m.app.snapshot = list;
    flushSync();
    await vi.waitFor(() => expect(buttons(root)).toHaveLength(4));
    expect(m.hub.machinesAsked).toHaveLength(1);
  });

  it('says on a page that cannot narrow that its numbers are of all machines', async () => {
    const m = await start();
    m.app.setView('board');
    const root = draw(MachineNotice, m.app);
    expect(root.textContent?.trim()).toBe('');
    m.app.setMachine('box-a');
    flushSync();
    expect(root.textContent).toContain('box-a');
    m.app.setView('done');
    flushSync();
    expect(root.querySelector('button')).toBeNull();
    m.app.setView('board');
    flushSync();
    buttons(root)[0]!.click();
    flushSync();
    expect([m.app.machine, root.querySelector('button')]).toEqual(['', null]);
  });

  it('says it too where the choice itself is not shown: the list without the finished tasks, Today without the tile', async () => {
    const m = await start();
    m.app.setMachine('box-a');
    m.app.setView('list');
    m.app.showFinished = false;
    const root = draw(MachineNotice, m.app);
    expect(root.textContent).toContain('box-a');
    m.app.showFinished = true;
    flushSync();
    expect(root.querySelector('button')).toBeNull();
    m.app.setView('today');
    flushSync();
    expect(root.querySelector('button')).toBeNull();
    m.app.hideTile('daily');
    flushSync();
    expect(root.textContent).toContain('box-a');
  });

  it('narrows the finished tasks of Today, not the made ones', async () => {
    const m = await start(['finished', 'machines', 'finished_window']);
    m.app.setDailyPrefs({ mode: 'day', metrics: ['finished', 'created', 'balance'] });
    m.app.setMachine('box-a');
    draw(DailyTile, m.app);
    await vi.waitFor(() => expect(m.hub.finishedQueries.length).toBeGreaterThanOrEqual(2));
    const made = m.hub.finishedQueries.filter((q) => q.window === 'created');
    const done = m.hub.finishedQueries.filter((q) => q.window === undefined && q.ci === undefined);
    expect(made.length).toBeGreaterThan(0);
    expect(done.length).toBeGreaterThan(0);
    expect(made.every((q) => q.machine === undefined)).toBe(true);
    expect(done.every((q) => q.machine?.join() === 'box-a')).toBe(true);
  });
});
