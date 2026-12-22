import { describe, expect, it } from 'vitest';
import { HUB_VAULT_KEYS, HubPrefs, LAST_VAULT_KEY } from './hubPrefs';

/** A storage in memory; `room`: how many values may still be written before it is full. */
function storage(start: Record<string, string> = {}, room = Infinity) {
  const map = new Map(Object.entries(start));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (room-- <= 0) throw new Error('full');
      map.set(k, v);
    },
    removeItem: (k: string) => void map.delete(k),
  };
}

const SORT = 'tasks-desktop.sort';
const FILTER = 'tasks-desktop.filter';

describe('the preferences of the page of a hub with several vaults', () => {
  it('gives everything of before to the first vault that reads it, and to no other', () => {
    const old = Object.fromEntries(HUB_VAULT_KEYS.map((key) => [key, `{"of":"${key}"}`]));
    const s = storage(old);
    const prefs = new HubPrefs(s);
    // read before the hub named its vault: the values of before
    for (const key of HUB_VAULT_KEYS) expect(prefs.getItem(key)).toBe(old[key]);
    // and they stay the same ones once it did: nothing to read again
    expect(prefs.read('main')).toBe(false);
    for (const key of HUB_VAULT_KEYS) {
      expect(prefs.getItem(key)).toBe(old[key]);
      expect(s.map.has(key)).toBe(false);
    }
    expect(prefs.read('native')).toBe(true);
    for (const key of HUB_VAULT_KEYS) expect(prefs.getItem(key)).toBeNull();
    expect(prefs.read('main')).toBe(true);
    for (const key of HUB_VAULT_KEYS) expect(prefs.getItem(key)).toBe(old[key]);
  });

  it('gives a filter of before to the vault it says it was made in', () => {
    const made = '{"areas":["x"],"vault":"native"}';
    const s = storage({ [FILTER]: made, [SORT]: 'roi' });
    const prefs = new HubPrefs(s);
    expect(prefs.read('main')).toBe(true);
    expect(prefs.getItem(FILTER)).toBeNull();
    expect(prefs.getItem(SORT)).toBe('roi');
    prefs.read('native');
    expect(prefs.getItem(FILTER)).toBe(made);
  });

  it('starts with the values of the vault of the last time, without asking', () => {
    const s = storage({ [`${SORT}@main`]: 'roi', [`${SORT}@native`]: 'due', [LAST_VAULT_KEY]: 'main' });
    const page = new HubPrefs(s);
    expect(page.getItem(SORT)).toBe('roi');
    // a switch: this page keeps its own values, the next one has the others
    page.next('native');
    page.setItem(SORT, 'title');
    expect(new HubPrefs(s).getItem(SORT)).toBe('due');
    expect(s.map.get(`${SORT}@main`)).toBe('title');
  });

  it('leaves alone what is the person\'s and what keeps its vault itself', () => {
    const own = ['tasks-desktop.lang', 'tasks-desktop.theme', 'tasks-desktop.list-columns', 'tasks-desktop.sizes', 'tasks-desktop.daily',
      'tasks-desktop.minutes-shortcuts', 'tasks-desktop.lists', 'tasks-desktop.minutes-drafts'];
    const s = storage(Object.fromEntries(own.map((key) => [key, key])));
    const prefs = new HubPrefs(s);
    prefs.read('main');
    prefs.read('native');
    for (const key of own) expect([prefs.getItem(key), s.map.get(key)]).toEqual([key, key]);
  });

  it('keeps a value the vault has already, and does not hand the plain one to the next vault', () => {
    const s = storage({ [`${SORT}@main`]: 'roi', [SORT]: 'due' });
    const prefs = new HubPrefs(s);
    prefs.read('main');
    expect(prefs.getItem(SORT)).toBe('roi');
    prefs.read('native');
    expect(prefs.getItem(SORT)).toBeNull();
  });

  it('a hub without a list of vaults has the plain keys', () => {
    const s = storage({ [`${SORT}@main`]: 'roi', [LAST_VAULT_KEY]: 'main' });
    const prefs = new HubPrefs(s);
    expect(prefs.read(null)).toBe(true);
    expect(prefs.getItem(SORT)).toBeNull();
    prefs.setItem(SORT, 'due');
    expect(s.map.get(SORT)).toBe('due');
    expect(new HubPrefs(s).getItem(SORT)).toBe('due');
  });

  it('a storage that is full loses nothing of before', () => {
    const s = storage({ [SORT]: 'roi', 'tasks-desktop.view': 'list' }, 1);
    const prefs = new HubPrefs(s);
    expect(() => prefs.read('main')).toThrow('full');
    expect([prefs.getItem(SORT), prefs.getItem('tasks-desktop.view')]).toEqual(['roi', 'list']);
  });

  it('a storage that is blocked does not keep the page from starting', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    expect(() => new HubPrefs({ getItem: blocked, setItem: blocked, removeItem: blocked })).not.toThrow();
  });
});
