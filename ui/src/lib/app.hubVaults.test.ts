import { describe, expect, it, vi } from 'vitest';
import type { VaultList } from './api';
import { make } from './appDouble';
import { serializeFilter, freshFilter } from './filter';
import { LAST_VAULT_KEY } from './hubPrefs';

// What belongs to a vault on the page of a hub with two of them (`main`, `native`): each page is built on the same
// storage of the browser, as after a reload.

type Prefs = Map<string, string>;

async function page(prefs: Prefs, active: string, before?: (m: ReturnType<typeof make>) => void) {
  const m = make({ token: 't', prefs, perVault: true });
  m.hub.vaultDoc = { ...(m.hub.vaultDoc as VaultList), active };
  for (const word of ['roi', 'due']) m.hub.orders.set(word, ['pub/a']);
  before?.(m);
  await m.app.start(null);
  m.app.stop();
  await vi.waitFor(() => expect(m.app.vaultList?.active).toBe(active));
  return m;
}

/** What the page has of a vault, to compare. */
const seen = ({ app }: ReturnType<typeof make>) => ({
  view: app.view,
  sort: app.sort,
  areas: app.filter.areas,
  board: app.folds.board,
  order: app.graphOrder,
  start: app.defaults.startWith,
  lists: app.lists.map((l) => l.name),
});

const NOTHING = { view: 'today', sort: 'default', areas: [], board: {}, order: {}, start: 'last', lists: [] };

describe('what belongs to a vault, on the page of a hub with two of them', () => {
  it('is not there after a switch, and there again back in the vault it was made in', async () => {
    const prefs: Prefs = new Map();
    const a = await page(prefs, 'main');
    a.app.setView('list');
    a.app.setSort('roi');
    a.app.filter = { ...a.app.filter, areas: ['pub'] };
    a.app.setFolds('board', { done: 'folded' });
    a.app.setDefaults({ startWith: 'last', startView: 'last' });
    expect(a.app.saveList('Mine')).toBe('saved');
    const made = seen(a);
    const reload = vi.fn();
    a.app.env.reload = reload;
    await a.app.selectVault('native');
    // the address names the view, the order and the filter of the vault that is left
    expect(reload).toHaveBeenCalledExactlyOnceWith(true);

    const b = await page(prefs, 'native', (m) => expect(seen(m)).toEqual(NOTHING));
    expect(seen(b)).toEqual(NOTHING);
    b.app.setView('plan');
    await b.app.selectVault('main');

    const back = await page(prefs, 'main', (m) => expect(m.app.view).toBe('list'));
    expect(seen(back)).toEqual(made);
    expect((await page(prefs, 'native')).app.view).toBe('plan');
  });

  /** The storage of a browser that used the page before it kept these values per vault. */
  const before = (): Prefs =>
    new Map([
      ['tasks-desktop.view', 'list'],
      ['tasks-desktop.sort', 'roi'],
      ['tasks-desktop.filter', serializeFilter({ ...freshFilter(), areas: ['pub'] }, 'main')],
      ['tasks-desktop.folds', JSON.stringify({ board: { done: 'folded' } })],
      ['tasks-desktop.lists', JSON.stringify({ main: [{ name: 'M', filter: '{}', sort: 'default' }], native: [{ name: 'N', filter: '{}', sort: 'default' }] })],
      ['tasks-desktop.lang', 'en'],
      ['tasks-desktop.daily', JSON.stringify({ mode: 'week' })],
    ]);

  it('takes what was kept for all vaults into the first one, with nothing lost and the lists of each vault its own', async () => {
    const prefs = before();
    const first = await page(prefs, 'main');
    expect(seen(first)).toMatchObject({ view: 'list', sort: 'roi', areas: ['pub'], lists: ['M'] });
    expect(first.app.folds.board).not.toEqual({});
    const other = await page(prefs, 'native');
    expect(seen(other)).toEqual({ ...NOTHING, lists: ['N'] });
    // what is the person's is the same in both
    expect([first.app.lang, other.app.lang]).toEqual(['en', 'en']);
    expect([first.app.dailyPrefs.mode, other.app.dailyPrefs.mode]).toEqual(['week', 'week']);
    expect(seen(await page(prefs, 'main'))).toEqual(seen(first));
  });

  it('a hub that does not answer: the page has the values of before at once and loses none', async () => {
    const prefs = before();
    const m = make({ token: 't', prefs, perVault: true });
    expect(seen(m)).toMatchObject({ view: 'list', sort: 'roi', areas: ['pub'] });
    m.hub.vaults = () => Promise.reject(new Error('no answer'));
    await m.app.loadVaults();
    expect(seen(m)).toMatchObject({ view: 'list', sort: 'roi', areas: ['pub'] });
    expect(prefs.get('tasks-desktop.sort')).toBe('roi');
    expect(prefs.has(LAST_VAULT_KEY)).toBe(false);
  });

  it('the hub reads another vault than the last time: its values come with the first list, the view too', async () => {
    const prefs: Prefs = new Map([
      [LAST_VAULT_KEY, 'main'],
      ['tasks-desktop.view@main', 'list'],
      ['tasks-desktop.sort@main', 'roi'],
      ['tasks-desktop.view@native', 'plan'],
      ['tasks-desktop.sort@native', 'due'],
    ]);
    const m = await page(prefs, 'native', ({ app }) => expect([app.view, app.sort]).toEqual(['list', 'roi']));
    expect([m.app.view, m.app.sort]).toEqual(['plan', 'due']);
    // the history replaces the place of the start instead of adding a step
    expect(m.app.takeFallBack()).toBe(true);
    expect(prefs.get('tasks-desktop.view@main')).toBe('list');
  });

  it('a view this engine cannot show is not opened by it either', async () => {
    const prefs: Prefs = new Map([[LAST_VAULT_KEY, 'main'], ['tasks-desktop.view@native', 'board']]);
    const m = await page(prefs, 'native', ({ hub }) => {
      hub.capabilities = (hub.capabilities ?? []).filter((c) => c !== 'reorder');
    });
    expect(m.app.view).toBe('today');
  });

  it('the view the address names, and a page somebody reads, stay where they are', async () => {
    const kept = (): Prefs => new Map([[LAST_VAULT_KEY, 'main'], ['tasks-desktop.view@native', 'plan'], ['tasks-desktop.sort@native', 'due']]);
    const named = await page(kept(), 'native', ({ app }) => app.openPlace('today', null));
    expect([named.app.view, named.app.sort]).toEqual(['today', 'due']);

    const open = await page(kept(), 'main');
    // another tab chose the other vault
    open.hub.vaultDoc = { ...(open.hub.vaultDoc as VaultList), active: 'native' };
    await open.app.loadVaults();
    expect([open.app.view, open.app.sort]).toEqual(['today', 'due']);
    // what is changed from now on is of that vault
    open.app.setSort('roi');
    expect(open.prefs.get('tasks-desktop.sort@native')).toBe('roi');
    expect(open.prefs.has('tasks-desktop.sort@main')).toBe(false);
  });
});
