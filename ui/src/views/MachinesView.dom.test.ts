// @vitest-environment jsdom
// The page of the machines: the details of one say when its finished tasks could not be read, and read them again on
// demand, instead of staying at "reading".
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { Snapshot } from '../lib/contract';
import MachineFilter from './MachineFilter.svelte';
import MachinesView from './MachinesView.svelte';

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

describe('the details of a machine', () => {
  it('says that its tasks could not be read, and reads them again', async () => {
    const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime() });
    made = m;
    m.hub.doc = { ...snapshot([]), plans: [], projects: [] } as unknown as Snapshot;
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'finished', 'machines'];
    m.hub.machinesDoc = { machines: [{ ...sum, name: 'box-a' }], unknown: { ...sum, finished: 0 }, total: 1 };
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());

    const root = document.createElement('div');
    document.body.append(root);
    mounted.push(mount(MachinesView, { target: root, props: { app: m.app } }));
    flushSync();
    const button = (name: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
    await vi.waitFor(() => expect(button('Einzelheiten')).toBeDefined());

    // the double has no finished tasks until a test gives them: the question fails
    button('Einzelheiten')!.click();
    flushSync();
    await vi.waitFor(() => expect(root.querySelector('#machines-details [role="alert"]')).not.toBeNull());

    m.hub.finishedDoc = { kind: 'tasks.finished', items: [], total: 0, stats: { effort_days: 0, by_area: [], by_kind: [], by_prio: [] } };
    button('Neu lesen')!.click();
    flushSync();
    await vi.waitFor(() => expect(root.querySelector('#machines-details')!.textContent).toContain('In den letzten 30 Tagen wurde'));
    expect(root.querySelector('#machines-details [role="alert"]')).toBeNull();
  });
});

describe('the display name of a machine', () => {
  it('is shown with the real name, on the choice too, while the questions keep the real name', async () => {
    const prefs = new Map<string, string>();
    const m = make({ token: 't', now: new Date('2026-11-21T10:00:00').getTime(), prefs });
    made = m;
    m.hub.doc = { ...snapshot([]), plans: [], projects: [] } as unknown as Snapshot;
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'finished', 'machines'];
    m.hub.machinesDoc = { machines: [{ ...sum, name: 'box-a' }], unknown: { ...sum, finished: 0 }, total: 1 };
    m.hub.finishedDoc = { kind: 'tasks.finished', items: [], total: 0, stats: { effort_days: 0, by_area: [], by_kind: [], by_prio: [] } };
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.snapshot).not.toBeNull());

    const root = document.createElement('div');
    document.body.append(root);
    mounted.push(mount(MachinesView, { target: root, props: { app: m.app } }), mount(MachineFilter, { target: root, props: { app: m.app } }));
    flushSync();
    const button = (name: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
    await vi.waitFor(() => expect(button('Einzelheiten')).toBeDefined());
    button('Einzelheiten')!.click();
    flushSync();
    const input = root.querySelector<HTMLInputElement>('[data-machine-label]')!;
    input.value = 'Schreibtisch';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();

    const heading = root.querySelector('.card[data-machine="box-a"] h3')!;
    expect(heading.textContent).toContain('Schreibtisch');
    expect(heading.textContent).toContain('box-a');
    await vi.waitFor(() => expect(button('Schreibtisch')).toBeDefined());
    button('Schreibtisch')!.click();
    flushSync();
    expect(m.app.machineScope()).toEqual({ machine: ['box-a'] });
    expect(prefs.get('tasks-desktop.machine-names')).toBe('[["box-a","Schreibtisch"]]');
  });
});
