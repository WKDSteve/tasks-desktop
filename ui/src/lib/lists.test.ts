import { describe, expect, it } from 'vitest';
import { emptyFilter, FIELD_KEYS, filterText, freshFilter, type Filter } from './filter';
import {
  MAX_LISTS,
  MAX_NAME,
  activeList,
  cleanName,
  filterOfList,
  makeList,
  parseListMemory,
  serializeListMemory,
  vaultKey,
  withList,
  withoutList,
} from './lists';

const doing = () => ({ ...freshFilter(), statuses: ['doing'] });

describe('names', () => {
  it('trims and collapses spaces, and refuses empty, long and control characters', () => {
    expect(cleanName('  small   and worth it ')).toBe('small and worth it');
    expect(cleanName('   ')).toBeNull();
    expect(cleanName('x'.repeat(MAX_NAME))).not.toBeNull();
    expect(cleanName('x'.repeat(MAX_NAME + 1))).toBeNull();
    expect(cleanName('a\u0007b')).toBeNull();
  });
});

describe('lists', () => {
  it('keeps the filter, the search words (trimmed) and the order', () => {
    const list = makeList('Doing', { ...doing(), query: '  some words ' }, 'roi');
    expect(list.sort).toBe('roi');
    expect(list.query).toBe('some words');
    // The search words are kept beside the filter, not in it (the filter text stays the one of the page's memory).
    expect(list.filter).not.toContain('some words');
    expect(JSON.parse(list.filter).statuses).toEqual(['doing']);
  });

  it('replaces a list of the same name whatever the case, and adds another', () => {
    const a = makeList('Doing', doing(), 'default');
    const b = makeList('doing', doing(), 'roi');
    expect(withList([a], b)).toEqual([b]);
    const c = makeList('Other', freshFilter(), 'default');
    expect(withList([a], c)).toEqual([a, c]);
  });

  it('refuses a list past the limit, but still replaces one', () => {
    const full = Array.from({ length: MAX_LISTS }, (_, i) => makeList(`list ${i}`, freshFilter(), 'default'));
    expect(withList(full, makeList('one more', freshFilter(), 'default'))).toBeNull();
    expect(withList(full, makeList('LIST 3', doing(), 'roi'))?.length).toBe(MAX_LISTS);
  });

  it('removes by name', () => {
    const lists = [makeList('A', freshFilter(), 'default'), makeList('B', freshFilter(), 'default')];
    expect(withoutList(lists, 'a').map((l) => l.name)).toEqual(['B']);
    expect(withoutList(lists, 'nothing')).toEqual(lists);
  });

  it('knows which list is the one shown now', () => {
    const lists = [makeList('Doing', doing(), 'default'), makeList('Doing by return', doing(), 'roi')];
    expect(activeList(lists, doing(), 'roi')?.name).toBe('Doing by return');
    expect(activeList(lists, doing(), 'default')?.name).toBe('Doing');
    expect(activeList(lists, freshFilter(), 'default')).toBeUndefined();
    // The search words are part of the list: other words are another filter.
    expect(activeList(lists, { ...doing(), query: 'x' }, 'default')).toBeUndefined();
  });
});

/** A filter with every part on: each key of the filter carries a value the address writes. */
function everything(): Filter {
  return {
    areas: ['lib', 'web'],
    statuses: ['open', 'decision'],
    actors: ['ai', 'none'],
    query: 'board drag',
    fields: Object.fromEntries(FIELD_KEYS.map((key) => [key, ['none']])),
    others: { tag: ['ui', 'docs'], plan: [] },
    matchAll: ['tag'],
    missing: ['prio', 'value'],
    notTags: ['needs-live-test'],
    updated: '30',
    reminder: 'due',
    ranges: { prio: { min: { label: '1', n: 1 } }, effort: { max: { label: 'M', n: 3 } } },
    dates: { due: { from: '2026-12-01', to: '2026-12-31' }, start: { from: '2026-11-01' } },
    cross: true,
    quickWin: true,
    overdue: true,
    claims: ['own', 'none'],
  };
}

describe('a saved filter', () => {
  it('sets the whole filter again, as the address writes it: nothing is dropped', () => {
    const made = everything();
    // The sample has every part on: a part added to the filter later must be added here (and kept by the list).
    const written = JSON.parse(filterText(made)) as Record<string, unknown>;
    expect(Object.keys(written).toSorted()).toEqual(Object.keys(emptyFilter).toSorted());
    const kept = parseListMemory(serializeListMemory({ work: [makeList('All', made, 'roi')] })).work?.[0];
    if (!kept) throw new Error('the list was not read back');
    const loaded = filterOfList(kept, { ...freshFilter(), statuses: ['doing'], query: 'other words' });
    expect(filterText(loaded)).toBe(filterText(made));
    expect(activeList([kept], loaded, 'roi')?.name).toBe('All');
  });

  it('without search words clears the ones typed, and is only the one shown with none typed', () => {
    const list = makeList('Doing', doing(), 'default');
    expect(filterOfList(list, { ...freshFilter(), query: 'typed' }).query).toBe('');
    expect(activeList([list], doing(), 'default')?.name).toBe('Doing');
    expect(activeList([list], { ...doing(), query: 'typed' }, 'default')).toBeUndefined();
  });

  it('kept before lists held the search words leaves the ones typed as they are', () => {
    const old = parseListMemory(JSON.stringify({ '': [{ name: 'Old', filter: '{"statuses":["doing"]}', sort: 'default' }] }))['']?.[0];
    if (!old) throw new Error('the old list was not read back');
    expect(old.query).toBeUndefined();
    expect(filterOfList(old, { ...freshFilter(), query: 'typed' })).toEqual({ ...doing(), query: 'typed' });
    expect(activeList([old], { ...doing(), query: 'typed' }, 'default')?.name).toBe('Old');
  });
});

describe('the same filter in another order of choices', () => {
  it('is the list that was kept, however the fields were chosen', () => {
    const made = { ...freshFilter(), fields: { tag: ['x'], kind: ['bug'] } };
    const list = makeList('Bugs', made, 'default');
    // Read back, the fields stand in the order of the fields of the page, not of the person's clicks.
    const back = { ...freshFilter(), fields: { kind: ['bug'], tag: ['x'] } };
    expect(activeList([list], back, 'default')?.name).toBe('Bugs');
    expect(activeList([list], made, 'default')?.name).toBe('Bugs');
  });
});

describe('the memory', () => {
  it('survives a round trip, by vault', () => {
    const memory = { '': [makeList('A', doing(), 'severity')], work: [makeList('B', freshFilter(), 'default')] };
    expect(parseListMemory(serializeListMemory(memory))).toEqual(memory);
  });

  it('keeps what it can of a damaged memory', () => {
    expect(parseListMemory(null)).toEqual({});
    expect(parseListMemory('{not json')).toEqual({});
    expect(parseListMemory('[1]')).toEqual({});
    const damaged = JSON.stringify({
      work: [
        { name: 'ok', filter: '{"statuses":["open"]}', sort: 'sideways' },
        { name: '', filter: '{}', sort: 'roi' },
        { name: 'no filter', sort: 'roi' },
        { name: 'OK', filter: '{}', sort: 'roi' },
        7,
      ],
      other: 'x',
    });
    const read = parseListMemory(damaged);
    expect(Object.keys(read)).toEqual(['work']);
    expect(read.work?.map((l) => [l.name, l.sort])).toEqual([['ok', 'default']]);
  });

  it('names the vault of the hub, or none', () => {
    expect(vaultKey('work')).toBe('work');
    expect(vaultKey(null)).toBe('');
    expect(vaultKey(undefined)).toBe('');
  });
});
