// @vitest-environment jsdom
// The view of the machines in a DOM: the panel of the kit with what the hub's engine says, the tasks worked on at each
// machine by the claim, the claims of an unknown computer below it with the name they give, and the web variant that
// asks for nothing. What the panel itself does (when it asks again, its words) is tested in the kit.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import golden from 'appkit-ui/pool.golden.json';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import MachinesView from './MachinesView.svelte';

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await tick();
    await Promise.resolve();
    flushSync();
  }
}

const POOL = {
  ...golden,
  status: 'ok',
  stale: false,
  machines: [
    { id: 'desk', label: 'My desk', kind: 'local', state: 'online', capabilities: [], last: [] },
    { id: 'box1', label: 'Old box', kind: 'ssh', state: 'asleep', capabilities: [], last: [] },
  ],
};
const claimed = (id: string, place: { host?: string; on?: string }, by = 'cdx') =>
  task(id, { title: `Title of ${id}`, claim: { by, since: '2026-01-01T00:00:00Z', until: '2099-01-01T00:00:00Z', expired: false, ...place } });

async function show(setup: (m: Made) => void = () => undefined, overrides: Parameters<typeof make>[0] = {}) {
  const m = make({ token: 't', ...overrides });
  made = m;
  m.hub.poolDoc = POOL;
  m.hub.poolOwnHost = 'DESK-1';
  m.hub.doc = snapshot([
    claimed('a/here', { host: 'desk-1' }),
    claimed('a/there', { host: 'DESK-1', on: 'BOX1' }, 'ohana'),
    claimed('a/lost', { host: 'LAPTOP' }),
    task('a/free', { title: 'Title of a/free' }),
  ]);
  setup(m);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(MachinesView, { target: root, props: { app: m.app } });
  flushSync();
  await settle();
  return { m, root };
}
const at = (root: HTMLElement, id: string): string => root.querySelector(`[data-machine="${id}"] [data-machine-tasks]`)?.textContent ?? '';

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('MachinesView', () => {
  it('shows each task in work at the machine its claim names', async () => {
    const { m, root } = await show();
    expect(m.hub.poolAsked).toEqual([false]);
    expect([...root.querySelectorAll('[data-machine]')].map((e) => (e as HTMLElement).dataset.machine)).toEqual(['desk', 'box1']);
    expect(root.querySelector('[data-pool] h2')?.textContent).toBe('Rechner');
    expect(at(root, 'desk')).toContain('Title of a/here');
    expect(at(root, 'desk')).not.toContain('a/there');
    expect(at(root, 'box1')).toContain('Title of a/there');
    expect(at(root, 'box1')).toContain('ohana');
    expect(root.textContent).not.toContain('a/free');
  });

  it('puts a claim of an unknown computer below, with the name it gives', async () => {
    const { root } = await show();
    const others = root.querySelector('[data-machines-others]');
    expect([...(others?.querySelectorAll('h3') ?? [])].map((h) => h.textContent)).toEqual(['LAPTOP']);
    expect(others?.textContent).toContain('Title of a/lost');
  });

  it('opens a task from its machine', async () => {
    const { m, root } = await show();
    root.querySelector<HTMLButtonElement>('button[data-task="a/here"]')?.click();
    await settle();
    expect(m.app.selectedId).toBe('a/here');
  });

  it('does without the name of the hub: the machine is not guessed', async () => {
    const { root } = await show((m) => (m.hub.poolOwnHost = null));
    expect(at(root, 'desk')).toBe('');
    expect(root.querySelector('[data-machines-others]')?.textContent).toContain('Title of a/here');
  });

  it('says it when the hub has no answer, and still lists what is in work', async () => {
    const { root } = await show((m) => (m.hub.poolDoc = null));
    expect(root.querySelector('[data-pool]')?.getAttribute('data-status')).toBe('unreachable');
    expect(root.querySelector('[data-machines-others]')?.textContent).toContain('Title of a/lost');
  });

  it('asks nothing in the web variant and says why', async () => {
    const { m, root } = await show(() => undefined, { mode: 'web' });
    expect(root.querySelector('[data-machines-web]')?.textContent).toContain('Desktop-App');
    expect(root.querySelector('[data-pool]')).toBeNull();
    expect(m.hub.poolAsked).toEqual([]);
  });
});
