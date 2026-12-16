// The filter in the words of the engine's `list` for the sums by area, the missing fields of the filter, and the sums
// over all areas.
import { describe, expect, it } from 'vitest';
import { sumsOf, sumsTotal } from './areaSums';
import { activeFilters, applyFilter, freshFilter, NONE, parseFilter, serializeFilter, without, type Filter } from './filter';
import { chipLabel } from './filter-chips';
import { task } from './fixtures';
import { selectOfFilter } from './views';

const f = (part: Partial<Filter>): Filter => ({ ...freshFilter(), ...part });

describe('the sums by area ask the engine', () => {
  it('with nothing for a filter of nothing', () => {
    expect(sumsOf(freshFilter())).toEqual({ query: {}, left: [] });
  });

  it('with the areas and groups, the statuses, the effort and the missing fields as comma lists', () => {
    const s = sumsOf(f({ areas: ['streamtap', 'family'], statuses: ['open', 'doing'], fields: { effort: ['S', 'M'] }, missing: ['prio', 'value'] }));
    expect(s.query).toEqual({ area: 'streamtap,family', status: 'open,doing', effort: 'S,M', missing: 'prio,value' });
    expect(s.left).toEqual([]);
  });

  it('with a bound of the effort at least or at most, the second bound named', () => {
    const min = { label: 'XL', n: 5 };
    const max = { label: '1d', n: 1 };
    expect(sumsOf(f({ ranges: { effort: { min } } }))).toEqual({ query: { effort: '>=XL' }, left: [] });
    expect(sumsOf(f({ ranges: { effort: { max } } }))).toEqual({ query: { effort: '<=1d' }, left: [] });
    expect(sumsOf(f({ ranges: { effort: { min, max } } }))).toEqual({ query: { effort: '>=XL' }, left: ['range:effort'] });
  });

  it('with "no effort" as the missing effort, and names it where one word cannot say it', () => {
    expect(sumsOf(f({ fields: { effort: [NONE] } }))).toEqual({ query: { missing: 'effort' }, left: [] });
    expect(sumsOf(f({ fields: { effort: [NONE, 'S'] } }))).toEqual({ query: { effort: 'S' }, left: ['effort'] });
    expect(sumsOf(f({ fields: { effort: [NONE] }, missing: ['prio'] }))).toEqual({ query: { missing: 'prio' }, left: ['effort'] });
  });

  it('and names every other part of the filter, and the search words', () => {
    const s = sumsOf(
      f({ statuses: [''], fields: { tag: ['ui'] }, ranges: { prio: { max: { label: '2', n: 2 } } }, overdue: true, query: ' board ' }),
    );
    expect(s.query).toEqual({});
    expect(s.left.toSorted()).toEqual(['overdue', 'query', 'range:prio', 'status', 'tag']);
  });

  it('adds up the rows over all areas without the noise of floats', () => {
    expect(
      sumsTotal([
        { area: 'a', count: 2, days: 0.1, with_effort: 1 },
        { area: 'b', count: 3, days: 0.2, with_effort: 2 },
      ]),
    ).toEqual({ area: '', count: 5, days: 0.3, with_effort: 3 });
    expect(sumsTotal([])).toEqual({ area: '', count: 0, days: 0, with_effort: 0 });
  });
});

describe('the missing fields of the filter', () => {
  const list = [
    task('a/full', { prio: 1, effort: 'S', effort_days: 1, value: 3 }),
    task('a/no-prio', { effort: 'S', effort_days: 1, value: 3 }),
    task('a/no-effort', { prio: 2, value: 3 }),
    task('a/no-value', { prio: 2, effort: 'M', effort_days: 3 }),
    task('a/nothing', {}),
  ];
  const ids = (part: Partial<Filter>) => applyFilter(list, f(part), '2026-11-01').map((t) => t.id);

  it('keep a task that lacks any one of them', () => {
    expect(ids({ missing: ['prio'] })).toEqual(['a/no-prio', 'a/nothing']);
    expect(ids({ missing: ['prio', 'value'] })).toEqual(['a/no-prio', 'a/no-value', 'a/nothing']);
    expect(ids({ missing: ['effort'] })).toEqual(['a/no-effort', 'a/nothing']);
    expect(ids({})).toHaveLength(5);
  });

  it('are a chip each, taken off one by one, remembered, and not part of a saved view', () => {
    const filter = f({ missing: ['prio', 'effort'] });
    expect(activeFilters(filter)).toEqual([
      { kind: 'missing', value: 'prio' },
      { kind: 'missing', value: 'effort' },
    ]);
    expect(chipLabel('en', filter, { kind: 'missing', value: 'prio' }, { short: false, all: [] })).toBe('no Priority');
    expect(without(filter, { kind: 'missing', value: 'prio' }).missing).toEqual(['effort']);
    expect(parseFilter(serializeFilter(filter))).toEqual(filter);
    expect(parseFilter(JSON.stringify({ missing: ['prio', 'title', 3, 'prio'] })).missing).toEqual(['prio']);
    expect(selectOfFilter(filter).dropped).toBe(true);
  });
});
