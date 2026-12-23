import { describe, expect, it } from 'vitest';
import de from './i18n-views-de';
import en from './i18n-views-en';
import { bookOf, categoryLabel, colourClass, countsAsWork, entryColour, FALLBACK_BOOK, isStudy, LEARNING, LEARNING_TYPES, MARKED_TYPES, reducesTarget, typeGroups, typeLabel } from './timeTypes';

describe('timeTypes', () => {
  it('groups the types by the categories of the engine, the rest last', () => {
    const groups = typeGroups(FALLBACK_BOOK);
    expect(groups.map((g) => g.category)).toEqual(['work_time', 'break', 'absence', null]);
    expect(groups[0]!.types.map((x) => x.name)).toEqual(['work', 'meeting', 'customer_call', 'internal_call', 'online_meeting', 'training', 'online_training', 'administrative']);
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

  it('knows further training as work time, shown apart by its own mark', () => {
    for (const [name, german, english] of [
      ['training', 'Weiterbildung', 'Training'],
      ['online_training', 'Online-Weiterbildung', 'Online training'],
    ] as const) {
      expect(countsAsWork(FALLBACK_BOOK, name)).toBe(true);
      expect(reducesTarget(FALLBACK_BOOK, name)).toBe(false);
      expect(colourClass(FALLBACK_BOOK, name)).toBe('tc-work_time');
      expect(typeLabel(FALLBACK_BOOK, name, 'de')).toBe(german);
      expect(typeLabel(FALLBACK_BOOK, name, 'en')).toBe(english);
      expect(MARKED_TYPES.has(name)).toBe(true);
    }
  });

  it('knows administrative work as work time with its own mark, and does not offer it when the engine does not list it', () => {
    expect(countsAsWork(FALLBACK_BOOK, 'administrative')).toBe(true);
    expect(reducesTarget(FALLBACK_BOOK, 'administrative')).toBe(false);
    expect(colourClass(FALLBACK_BOOK, 'administrative')).toBe('tc-work_time');
    expect(typeLabel(FALLBACK_BOOK, 'administrative', 'de')).toBe('Administratives');
    expect(typeLabel(FALLBACK_BOOK, 'administrative', 'en')).toBe('Administrative');
    expect(MARKED_TYPES.has('administrative')).toBe(true);
    expect(LEARNING_TYPES.has('administrative')).toBe(false);
    // an engine that lists its types without the new one: the page shows what the engine lists, so saving never names it
    const older = bookOf({ time_types: FALLBACK_BOOK.types.filter((x) => x.name !== 'administrative') });
    expect(typeGroups(older)[0]!.types.map((x) => x.name)).not.toContain('administrative');
    expect(typeLabel(older, 'administrative', 'de')).toBeNull();
  });

  it('knows private study time by the id of an entry, not by an area of that name', () => {
    expect(isStudy({ id: 'Zeit/STUDY/2026-12-01#1' })).toBe(true);
    expect(isStudy({ id: 'Zeit/2026-12-01#1' })).toBe(false);
    expect(isStudy({ id: 'STUDY/2026-12-01#1' })).toBe(false);
    expect(entryColour(FALLBACK_BOOK, { id: 'Zeit/STUDY/2026-12-01#1', type: 'work' })).toBe('tc-study');
    expect(entryColour(FALLBACK_BOOK, { id: 'Zeit/2026-12-01#1', type: 'work' })).toBe('tc-work_time');
  });

  it('the filter of further training is no type, and names types there are', () => {
    const names = FALLBACK_BOOK.types.map((x) => x.name);
    expect(names).not.toContain(LEARNING);
    expect([...LEARNING_TYPES].every((x) => names.includes(x))).toBe(true);
  });

  it('gives every marked type a mark, none twice in a language, nor that of the study time', () => {
    for (const dict of [de, en]) {
      const marks = [...MARKED_TYPES].map((name) => (dict as Record<string, string>)[`time.mark.${name}`]);
      expect(marks.every((m) => m !== undefined && m !== '')).toBe(true);
      marks.push((dict as Record<string, string>)['time.mark.study']);
      expect(new Set(marks).size).toBe(marks.length);
    }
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
