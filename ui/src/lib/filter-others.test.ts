// "Further" of the statistics as one choice of the filter (`Filter.others`): a value beyond the named ones, matched,
// named on one chip, taken off with it, remembered and read back, and never taken into a saved view.
import { describe, expect, it } from 'vitest';
import { activeFilters, applyFilter, emptyFilter, filterOfText, filterText, freshFilter, NONE, parseFilter, serializeFilter, without, type Filter } from './filter';
import { chipJoins, chipLabel } from './filter-chips';
import { task } from './fixtures';
import { selectOfFilter } from './views';

const list = [
  task('a/ui', { tags: ['ui'] }),
  task('a/ui-menu', { tags: ['ui', 'menu'] }),
  task('a/menu', { tags: ['menu'] }),
  task('a/rare', { tags: ['rare'] }),
  task('a/none', {}),
];
const ids = (f: Partial<Filter>) => applyFilter(list, { ...emptyFilter, ...f }).map((t) => t.id);
const areas = { short: false, all: [] as string[] };

describe('a value beyond the named ones', () => {
  it('keeps a task that holds a written value outside the list, never one without a value', () => {
    expect(ids({ others: { tag: ['ui'] } })).toEqual(['a/ui-menu', 'a/menu', 'a/rare']);
    expect(ids({ others: { tag: ['ui', 'menu'] } })).toEqual(['a/rare']);
    // Nothing named: every task with a tag.
    expect(ids({ others: { tag: [] } })).toEqual(['a/ui', 'a/ui-menu', 'a/menu', 'a/rare']);
  });

  it('is one more choice of its field: any of them adds its tasks, all of them narrows', () => {
    expect(ids({ fields: { tag: ['ui'] }, others: { tag: ['ui', 'menu'] } })).toEqual(['a/ui', 'a/ui-menu', 'a/rare']);
    expect(ids({ fields: { tag: ['ui'] }, others: { tag: ['ui'] }, matchAll: ['tag'] })).toEqual(['a/ui-menu']);
  });

  it('is one chip, with the number of values it stands for when told, joined to its field like a value', () => {
    const filter = { ...freshFilter(), fields: { tag: ['ui'] }, others: { tag: ['ui', 'menu'] } };
    expect(activeFilters(filter)).toEqual([
      { kind: 'tag', value: 'ui' },
      { kind: 'others', value: 'tag' },
    ]);
    const item = { kind: 'others' as const, value: 'tag' };
    expect(chipLabel('en', filter, item, areas)).toBe('Tag: further');
    expect(chipLabel('en', filter, item, { ...areas, further: (key, named) => (key === 'tag' ? 140 + named.length : 0) })).toBe(
      'Tag: further (142)',
    );
    expect(chipLabel('de', filter, item, areas)).toBe('Tag: weitere');
    expect(chipJoins(filter)).toEqual([null, 'or']);
    expect(chipJoins({ ...filter, matchAll: ['tag'] })).toEqual([null, 'and']);
    // Another field (the kind comes first) holds together with them.
    expect(chipJoins({ ...filter, fields: { ...filter.fields, kind: ['bug'] } })).toEqual([null, 'and', 'or']);
  });

  it('goes with its chip, and the values of the field stay', () => {
    const filter = { ...freshFilter(), fields: { tag: ['ui'] }, others: { tag: ['ui'], plan: ['a/p'] } };
    const off = without(filter, { kind: 'others', value: 'tag' });
    expect(off.others).toEqual({ plan: ['a/p'] });
    expect(off.fields).toEqual({ tag: ['ui'] });
  });

  it('is remembered and linked, and read back; a broken or older memory has none', () => {
    const filter = { ...freshFilter(), others: { tag: ['ui', 'menu'], plan: [] } };
    expect(parseFilter(serializeFilter(filter))).toEqual(filter);
    expect(filterOfText(filterText(filter))).toEqual(filter);
    expect(parseFilter(JSON.stringify({ others: { tag: 'ui', bogus: ['x'], plan: [1, 'a/p', NONE] } })).others).toEqual({ plan: ['a/p'] });
    expect(parseFilter(JSON.stringify({ others: ['tag'] })).others).toEqual({});
    expect(parseFilter(JSON.stringify({ fields: { tag: ['ui'] } })).others).toEqual({});
  });

  it('has no word in a saved view: the hint says it is left out', () => {
    expect(selectOfFilter({ ...freshFilter(), others: { tag: ['ui'] } }).dropped).toBe(true);
    expect(selectOfFilter(freshFilter()).dropped).toBe(false);
  });
});
