// @vitest-environment jsdom
// The card "Sums per area" in a DOM, with its effect running: the engine's sums asked with the words of the filter,
// asked again when those words change and not for a change they do not carry, and no card from an engine without
// `list_query`.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { freshFilter } from '../lib/filter';
import { task } from '../lib/fixtures';
import StatsView from './StatsView.svelte';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  await tick();
  flushSync();
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function view(capabilities: string[]): Promise<{ m: Made; target: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = capabilities;
  m.hub.doc = snapshot([task('pub/alpha', { status: 'open' }), task('other/beta', { status: 'open' })]);
  await m.app.start(null);
  m.app.setLang('en');
  const target = document.createElement('div');
  document.body.append(target);
  m.app.setView('stats');
  mounted = mount(StatsView, { target, props: { app: m.app } });
  flushSync();
  await settle();
  return { m, target };
}

describe('the sums per area of the engine', () => {
  it('show the rows as the engine sends them with the sums over all areas, asked again only for the words it takes', async () => {
    const { m, target } = await view(['estimate', 'list_query']);
    await vi.waitFor(() => expect(target.querySelector('table[data-sums]')).not.toBeNull());
    expect(m.hub.listGroupsCalls).toEqual([{}]);
    const cells = (tr: Element) => [...tr.querySelectorAll('th, td')].map((c) => c.textContent?.replace(/\s+/g, ' ').trim());
    const rows = [...target.querySelectorAll('table[data-sums] tbody tr')].map(cells);
    expect(rows).toEqual([
      ['pub', '3', '4.5 d from 2'],
      ['other', '1', '0 d from 0'],
    ]);
    expect(cells(target.querySelector('table[data-sums] tfoot tr')!)).toEqual(['All areas', '4', '4.5 d from 2']);
    expect(target.querySelector('[data-note="sums-left"]')).toBeNull();

    // Words the engine takes: asked again with them.
    m.app.filter = { ...freshFilter(), areas: ['pub'], missing: ['prio'], ranges: { effort: { min: { label: 'XL', n: 5 } } } };
    await settle();
    await vi.waitFor(() => expect(m.hub.listGroupsCalls).toHaveLength(2));
    expect(m.hub.listGroupsCalls[1]).toEqual({ area: 'pub', missing: 'prio', effort: '>=XL' });
    // A part the words do not carry: no new question, and the card says the sums count more than the list.
    m.app.filter = { ...m.app.filter, overdue: true };
    await settle();
    expect(m.hub.listGroupsCalls).toHaveLength(2);
    expect(target.querySelector('[data-note="sums-left"]')?.textContent).toContain('not part of these sums');
  });

  it('keep the answer to the latest words: an answer to earlier words that comes late is not shown', async () => {
    const { m, target } = await view(['estimate', 'list_query']);
    await vi.waitFor(() => expect(target.querySelector('table[data-sums]')).not.toBeNull());
    // The answer to the next words is held back and comes after the answer to the words after them, as a response
    // that was already on its way when the question was called off.
    const asked = m.hub.listGroups.bind(m.hub);
    let release = (): void => undefined;
    const held = new Promise<void>((r) => (release = r));
    let first = true;
    m.hub.listGroups = async (query) => {
      const late = first;
      first = false;
      const doc: object = await asked(query);
      if (late) await held;
      const area = late ? 'stale' : 'fresh';
      return { ...doc, groups: [{ area, count: 1, days: 1, with_effort: 1 }] } as never;
    };
    m.app.filter = { ...freshFilter(), areas: ['pub'] };
    await settle();
    m.app.filter = { ...freshFilter(), areas: ['other'] };
    await settle();
    await vi.waitFor(() => expect(target.querySelector('table[data-sums] tbody th')?.textContent).toContain('fresh'));
    release();
    await held;
    await settle();
    await settle();
    expect(target.querySelector('table[data-sums] tbody th')?.textContent).toContain('fresh');
  });

  it('say so when the engine cannot sum up, and are no card at all without list_query', async () => {
    const { m, target } = await view(['estimate', 'list_query']);
    m.hub.listGroupsDoc = null;
    m.app.filter = { ...freshFilter(), statuses: ['open'] };
    await settle();
    await vi.waitFor(() => expect(target.textContent).toContain('The engine could not sum up the tasks.'));
    void unmount(mounted!);
    mounted = undefined;
    m.app.stop();
    made = undefined;
    document.body.replaceChildren();

    const plain = await view(['estimate']);
    await settle();
    expect(plain.target.querySelector('#stats-sums')).toBeNull();
    expect(plain.m.hub.listGroupsCalls).toEqual([]);
  });
});
