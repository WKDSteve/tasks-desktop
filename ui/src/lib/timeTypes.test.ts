import { describe, expect, it } from 'vitest';
import { bookOf, categoryLabel, colourClass, countsAsWork, FALLBACK_BOOK, reducesTarget, typeGroups, typeLabel } from './timeTypes';

describe('timeTypes', () => {
  it('groups the types by the categories of the engine, the rest last', () => {
    const groups = typeGroups(FALLBACK_BOOK);
    expect(groups.map((g) => g.category)).toEqual(['work_time', 'break', 'absence', null]);
    expect(groups[0]!.types.map((x) => x.name)).toEqual(['work', 'meeting', 'customer_call', 'internal_call', 'online_meeting']);
    expect(groups[1]!.types.map((x) => x.name)).toEqual(['break', 'lunch_break']);
    expect(groups[2]!.types.map((x) => x.name)).toEqual(['absence', 'pto', 'vacation', 'paid_absence', 'unpaid']);
    expect(groups[3]!.types.map((x) => x.name)).toEqual(['away', 'travel', 'note']);
  });

  it('takes the lists of an answer, the fallback only without them', () => {
    const own = bookOf({ time_types: [{ name: 'focus', category: 'work_time', counts_as_work: true, label: { de: 'Fokus', en: 'Focus' } }], time_categories: [{ name: 'work_time', label: { de: 'AZ', en: 'WT' } }] });
    expect(own.types.map((x) => x.name)).toEqual(['focus']);
    expect(typeLabel(own, 'focus', 'de')).toBe('Fokus');
    expect(categoryLabel(own, 'work_time', 'en')).toBe('WT');
    expect(typeLabel(own, 'work', 'en')).toBeNull();
    expect(bookOf({})).toBe(FALLBACK_BOOK);
    expect(bookOf(null)).toBe(FALLBACK_BOOK);
  });

  it('counts per type, not per category (the short break counts, the lunch break does not)', () => {
    expect(countsAsWork(FALLBACK_BOOK, 'meeting')).toBe(true);
    expect(countsAsWork(FALLBACK_BOOK, 'break')).toBe(true);
    expect(countsAsWork(FALLBACK_BOOK, 'lunch_break')).toBe(false);
    expect(countsAsWork(FALLBACK_BOOK, 'vacation')).toBe(false);
    expect(reducesTarget(FALLBACK_BOOK, 'pto')).toBe(true);
    expect(reducesTarget(FALLBACK_BOOK, 'unpaid')).toBe(false);
  });

  it('gives one colour class per category, a type outside every category its own', () => {
    expect(colourClass(FALLBACK_BOOK, 'work')).toBe('tc-work_time');
    expect(colourClass(FALLBACK_BOOK, 'customer_call')).toBe('tc-work_time');
    expect(colourClass(FALLBACK_BOOK, 'lunch_break')).toBe('tc-break');
    expect(colourClass(FALLBACK_BOOK, 'pto')).toBe('tc-absence');
    expect(colourClass(FALLBACK_BOOK, 'travel')).toBe('tc-travel');
    expect(colourClass(FALLBACK_BOOK, 'nonsense')).toBe('tc-unknown');
  });
});
