import { describe, expect, it } from 'vitest';
import {
  ACCEPTANCE_TAG,
  activeFilters,
  applyFilter,
  areaCounts,
  emptyFilter,
  extraCount,
  filterOfText,
  filterText,
  freshFilter,
  leavesOut,
  parseFilter,
  serializeFilter,
  without,
  withTagLeftOut,
  withTagsChosen,
  withTagsLeftOut,
  type Filter,
} from './filter';
import { chipJoins, chipLabel } from './filter-chips';
import { task } from './fixtures';
import { selectOfFilter } from './views';

const tasks = [
  task('a/check', { tags: [ACCEPTANCE_TAG, 'ui'] }),
  task('a/plain', { tags: ['ui'] }),
  task('b/check', { tags: [ACCEPTANCE_TAG] }),
  task('b/bare'),
];
const ids = (filter: Filter): string[] => applyFilter(tasks, filter).map((t) => t.id);
const hidden = (filter: Filter = freshFilter()): Filter => withTagLeftOut(filter, ACCEPTANCE_TAG, true);

describe('leaving a tag out', () => {
  it('hides every task that carries the tag and keeps the others, the untagged ones too', () => {
    expect(ids(emptyFilter)).toEqual(['a/check', 'a/plain', 'b/check', 'b/bare']);
    expect(ids(hidden())).toEqual(['a/plain', 'b/bare']);
  });

  it('is off by default: a fresh filter and an old memory without the word hide nothing', () => {
    expect(freshFilter().notTags).toEqual([]);
    expect(parseFilter('{"areas":["a"]}').notTags).toEqual([]);
    expect(leavesOut(freshFilter(), ACCEPTANCE_TAG)).toBe(false);
  });

  it('switches on and off again', () => {
    const on = hidden();
    expect(leavesOut(on, ACCEPTANCE_TAG)).toBe(true);
    const off = withTagLeftOut(on, ACCEPTANCE_TAG, false);
    expect(off.notTags).toEqual([]);
    expect(ids(off)).toHaveLength(4);
  });

  it('never leaves a tag chosen and left out at once, whichever comes last', () => {
    const chosen = withTagsChosen(freshFilter(), [ACCEPTANCE_TAG, 'ui']);
    const out = hidden(chosen);
    expect(out.fields.tag).toEqual(['ui']);
    expect(out.notTags).toEqual([ACCEPTANCE_TAG]);
    const back = withTagsChosen(out, [ACCEPTANCE_TAG]);
    expect(back.fields.tag).toEqual([ACCEPTANCE_TAG]);
    expect(back.notTags).toEqual([]);
    // The last chosen tag taken away leaves no empty list behind (it would be a word in the address).
    expect(withTagsLeftOut(withTagsChosen(freshFilter(), ['ui']), ['ui']).fields).toEqual({});
  });

  it('is a chip "without <tag>" that takes the exclusion off, and counts among the further filters', () => {
    const on = withTagsLeftOut(freshFilter(), [ACCEPTANCE_TAG, 'ui']);
    expect(activeFilters(on)).toEqual([
      { kind: 'notTag', value: ACCEPTANCE_TAG },
      { kind: 'notTag', value: 'ui' },
    ]);
    expect(chipLabel('de', on, { kind: 'notTag', value: ACCEPTANCE_TAG }, { short: false, all: [] })).toBe(
      `ohne ${ACCEPTANCE_TAG}`,
    );
    expect(chipLabel('en', on, { kind: 'notTag', value: 'ui' }, { short: false, all: [] })).toBe('without ui');
    // A task must lack each of them: the chips hold together.
    expect(chipJoins(on)).toEqual([null, 'and']);
    expect(extraCount(on)).toBe(2);
    expect(without(on, { kind: 'notTag', value: 'ui' }).notTags).toEqual([ACCEPTANCE_TAG]);
  });

  it('is kept in the address, the history and the memory, and read back', () => {
    const on = hidden();
    expect(filterText(on)).toBe(`{"notTags":["${ACCEPTANCE_TAG}"]}`);
    expect(filterOfText(filterText(on)).notTags).toEqual([ACCEPTANCE_TAG]);
    expect(parseFilter(serializeFilter(on)).notTags).toEqual([ACCEPTANCE_TAG]);
    // A hand-made address with a tag chosen and left out hides it; junk is left off.
    const both = filterOfText(`{"fields":{"tag":["${ACCEPTANCE_TAG}","ui"]},"notTags":["${ACCEPTANCE_TAG}",3,""]}`);
    expect(both.fields.tag).toEqual(['ui']);
    expect(both.notTags).toEqual([ACCEPTANCE_TAG]);
  });

  it('holds in the counts of the areas', () => {
    const counts = areaCounts(tasks, hidden(), ['a', 'b']);
    expect(Object.fromEntries(counts)).toEqual({ a: 1, b: 1 });
  });

  it('cannot be kept in a saved view: the view leaves it out and says so', () => {
    const { select, dropped } = selectOfFilter(withTagsChosen(hidden(), ['ui']));
    expect(select.tags).toEqual(['ui']);
    expect(dropped).toBe(true);
    expect(selectOfFilter(withTagsChosen(freshFilter(), ['ui'])).dropped).toBe(false);
  });
});
