// @vitest-environment jsdom
// The release targets in a DOM: the rows of a plan in all four states with the tag of each, the list of the vault with
// what is due first and nothing tagged, and nothing at all from an engine without the capability.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { ReleaseRow } from '../lib/releases';
import ReleaseTargets from './ReleaseTargets.svelte';

type Made = ReturnType<typeof make>;

const row = (id: string, want: string, state: string, over: Partial<ReleaseRow> = {}): ReleaseRow =>
  ({ id, kind: 'plan', area: 'pub', title: `Plan ${id}`, finished: false, repo: 'lib.nvim', want, state, ...over }) as ReleaseRow;

const ITEMS = [
  row('pub/app', 'v1.0.0', 'tagged', { tag: 'v1.0.0' }),
  row('pub/app', 'minor', 'open', { suggest: 'v1.1.0' }),
  row('pub/app', 'major', 'unchecked'),
  row('pub/old', 'patch', 'due', { finished: true, since: '2026-12-01', suggest: 'v1.0.1' }),
  row('pub/proj', 'v2.0.0', 'open', { kind: 'project', suggest: 'v2.0.0' }),
];

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function show(id: string, capabilities: string[], items: ReleaseRow[] | null = ITEMS): Promise<HTMLElement> {
  made = make();
  await made.app.setLang('en');
  made.hub.releaseDoc = items === null ? null : { kind: 'tasks.release_state', items };
  made.app.capabilities = capabilities;
  made.app.snapshot = snapshot([], 'rev:1');
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(ReleaseTargets, { target, props: { app: made.app, id } });
  flushSync();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  flushSync();
  return target;
}

const rows = (el: HTMLElement) =>
  [...el.querySelectorAll('[data-release]')].map((li) => `${li.getAttribute('data-state')} ${li.getAttribute('data-release')}`);

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the release targets', () => {
  it('of a plan stand in the order of its file, each with its state and its tag', async () => {
    const el = await show('pub/app', ['release_state']);
    expect(rows(el)).toEqual(['tagged lib.nvim@v1.0.0', 'open lib.nvim@minor', 'unchecked lib.nvim@major']);
    const text = [...el.querySelectorAll('li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    expect(text).toEqual(['tagged lib.nvim@v1.0.0 as v1.0.0', 'open lib.nvim@minor next tag v1.1.0', 'not checked lib.nvim@major']);
    expect(el.querySelector('[data-releases-due]')).toBeNull();
  });

  it('of the vault are those not tagged yet, what is due first and counted, with the finished plan by name', async () => {
    const el = await show('', ['release_state']);
    expect(rows(el)).toEqual(['due lib.nvim@patch', 'unchecked lib.nvim@major', 'open lib.nvim@minor', 'open lib.nvim@v2.0.0']);
    expect(el.querySelector('[data-releases-due]')?.textContent).toBe('1 due');
    const first = el.querySelector('li');
    expect(first?.textContent).toContain('v1.0.1');
    expect(first?.textContent).toContain('Plan pub/old');
    // A finished plan opens nowhere: no button.
    expect(first?.querySelector('button')).toBeNull();
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('li button')];
    expect(buttons).toHaveLength(3);
    buttons.at(-1)?.click();
    expect(made?.app.projectChoice).toBe('pub/proj');
    buttons[0]?.click();
    expect(made?.app.planChoice).toBe('pub/app');
  });

  it('are not asked for and not drawn without the capability, nor drawn without a target', async () => {
    let el = await show('', []);
    expect(made?.hub.releaseCalls).toBe(0);
    expect(el.textContent?.trim()).toBe('');
    if (mounted) await unmount(mounted);
    made?.app.stop();
    el = await show('pub/none', ['release_state']);
    expect(made?.hub.releaseCalls).toBe(1);
    expect(el.textContent?.trim()).toBe('');
  });

  it('say that the engine did not answer', async () => {
    const el = await show('', ['release_state'], null);
    expect(el.querySelector('[data-releases-failed]')).not.toBeNull();
  });
});
