import { readRoute } from 'appkit-ui/route';
import { describe, expect, it, vi } from 'vitest';
import { AreaPins, pinId, pinnedThing, pinOf, PINS_KEY } from './areaPins.svelte';
import { routePlace } from './history';
import { VAULT_KEYS } from './vaultKeys';

function store() {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}
const open = (id: string): boolean => id.startsWith('pub/');
const task = (id: string) => pinOf('task', id, id.toUpperCase(), 'board');
const ids = (pins: AreaPins, area: 'tasks' | 'plan' = 'tasks'): string[] => pins.of(area).list.map((tab) => tab.id);

describe('the pinned tabs of an area', () => {
  it('stay over a restart, each in its area and per vault', () => {
    const prefs = store();
    const pins = new AreaPins(prefs, open);
    pins.of('tasks').pin(task('pub/a'));
    pins.of('tasks').pin(task('pub/b'));
    pins.of('plan').pin(pinOf('plan', 'pub/p', 'P', 'plan'));
    const again = new AreaPins(prefs, open);
    expect(ids(again)).toEqual(['task:pub/a', 'task:pub/b']);
    expect(ids(again, 'plan')).toEqual(['plan:pub/p']);
    expect(VAULT_KEYS).toContain(PINS_KEY);
  });

  it('of an area the browser may not keep are shown and never written; it is said once', () => {
    const prefs = store();
    const held = vi.fn();
    const pins = new AreaPins(prefs, open, held);
    pins.of('tasks').pin(task('secret/x'));
    pins.of('tasks').pin(task('pub/a'));
    pins.of('tasks').move('task:pub/a', 0);
    expect(ids(pins)).toEqual(['task:pub/a', 'task:secret/x']);
    expect([...prefs.kept.values()].join()).not.toMatch(/secret/i);
    expect(held.mock.calls).toEqual([['SECRET/X']]);
    expect(ids(new AreaPins(prefs, open))).toEqual(['task:pub/a']);
  });

  it('take what another window pinned, and keep what only this one has', () => {
    const prefs = store();
    const mine = new AreaPins(prefs, open);
    mine.of('tasks').pin(task('secret/x'));
    new AreaPins(prefs, open).of('tasks').pin(task('pub/other'));
    mine.of('tasks').pin(task('pub/a'));
    expect(ids(mine)).toEqual(['task:pub/other', 'task:secret/x', 'task:pub/a']);
  });

  it('pinned before the classes of the areas are known are written once they are, and what was kept stays till then', () => {
    const prefs = store();
    new AreaPins(prefs, open).of('tasks').pin(task('pub/old'));
    let known = false;
    const held = vi.fn();
    const pins = new AreaPins(prefs, (id) => (known ? open(id) : null), held);
    pins.of('tasks').pin(task('pub/a'));
    pins.of('tasks').pin(task('secret/x'));
    expect(ids(pins)).toEqual(['task:pub/old', 'task:pub/a', 'task:secret/x']);
    expect(ids(new AreaPins(prefs, open))).toEqual(['task:pub/old']);
    expect(held).not.toHaveBeenCalled();
    known = true;
    pins.settle();
    expect(ids(new AreaPins(prefs, open))).toEqual(['task:pub/old', 'task:pub/a']);
    expect(ids(pins)).toEqual(['task:pub/old', 'task:pub/a', 'task:secret/x']);
    expect(held.mock.calls).toEqual([['SECRET/X']]);
    pins.settle();
    expect(held).toHaveBeenCalledTimes(1);
  });

  it('leave the browser when their area became private', () => {
    const prefs = store();
    new AreaPins(prefs, open).of('tasks').pin(task('pub/a'));
    const pins = new AreaPins(prefs, () => false);
    pins.settle();
    expect([...prefs.kept.values()].join()).not.toContain('pub/a');
    expect(ids(pins)).toEqual(['task:pub/a']);
  });

  it('follow a task that got another id, in its place', () => {
    const pins = new AreaPins(store(), open);
    for (const id of ['pub/a', 'pub/b', 'pub/c']) pins.of('tasks').pin(task(id));
    pins.renamed('task', 'pub/b', 'pub2/b');
    expect(ids(pins)).toEqual(['task:pub/a', 'task:pub2/b', 'task:pub/c']);
    expect(pins.of('tasks').list[1]).toEqual(pinOf('task', 'pub2/b', 'PUB/B', 'board'));
  });

  it('start empty where what was kept is broken', () => {
    for (const text of ['{', '[]', 'null', '{"tasks":7}', '{"tasks":[null,7,{}]}', '{"tasks":[{"id":"task:pub/a","label":"A","href":"https://x"}]}']) {
      const prefs = store();
      prefs.kept.set(PINS_KEY, text);
      const pins = new AreaPins(prefs, open);
      expect(() => pins.settle(), text).not.toThrow();
      expect(ids(pins), text).toEqual([]);
    }
  });
});

it('the address of a tab is the place it shows', () => {
  const place = (tab: { href: string }) => routePlace(readRoute(tab.href));
  expect(place(pinOf('task', 'pub/a b', 'A', 'board'))).toEqual({ view: 'board', selectedId: 'pub/a b', full: true });
  expect(place(pinOf('plan', 'pub/p', 'P', 'list'))).toEqual({ view: 'plan', selectedId: null, plan: 'pub/p' });
  expect(place(pinOf('report', 'pub/r', 'R', 'list'))).toMatchObject({ view: 'reports', report: 'pub/r' });
  expect(place(pinOf('report', 'pub/ref/r', 'R', 'list'))).toMatchObject({ view: 'references', report: 'pub/ref/r' });
});

it('the id of a tab says what it is the tab of; a view is none', () => {
  expect(pinnedThing(pinId('task', 'pub/a:b'))).toEqual({ kind: 'task', id: 'pub/a:b' });
  for (const id of ['list', 'view:list', ':x']) expect(pinnedThing(id)).toBeNull();
});
