import { describe, expect, it } from 'vitest';
import palette from '../palette.css?raw';
import colours from '../timeColours.css?raw';
import de from './i18n-views-de';
import en from './i18n-views-en';
import { bookOf, categoryLabel, colourClass, countsAsWork, entryColour, COLOUR_PLACES, FALLBACK_BOOK, groupLabel, isAbsence, isStudy, LEARNING, LEARNING_TYPES, MARKED_TYPES, markOf, offeredGroups, reducesTarget, type TimeBook, typeGroups, typeLabel, typeWords } from './timeTypes';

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

/** A vault with types and categories of its own (`time-types.json`), as the engine lists them. */
const OWN: TimeBook = {
  types: [
    ...FALLBACK_BOOK.types,
    { name: 'club', category: 'volunteering', counts_as_work: false, reduces_target: false, label: { de: 'Verein', en: 'Club' }, custom: true, mark: 'V' },
    { name: 'parental', category: 'family', counts_as_work: false, reduces_target: true, label: { de: 'Elternzeit', en: 'Parental leave' }, custom: true },
    { name: 'standby', category: 'family', counts_as_work: true, reduces_target: false, label: { de: 'Bereitschaft', en: 'Standby' }, custom: true, hidden: true },
    { name: 'strike', category: 'absence', counts_as_work: false, reduces_target: false, label: { de: 'Streik', en: 'Strike' }, custom: true },
  ],
  categories: [
    ...FALLBACK_BOOK.categories,
    { name: 'volunteering', label: { de: 'Ehrenamt', en: 'Volunteering' }, counts_as: 'none', colour: 7, custom: true },
    { name: 'family', label: { de: 'Familie', en: 'Family' }, counts_as: 'absence', custom: true },
  ],
};

describe('the types of the vault', () => {
  it('knows an absence by what its category counts as, not by the name of the category', () => {
    expect(isAbsence(OWN, 'parental')).toBe(true);
    expect(isAbsence(OWN, 'strike')).toBe(true);
    expect(isAbsence(OWN, 'pto')).toBe(true);
    expect(isAbsence(OWN, 'club')).toBe(false);
    expect(isAbsence(OWN, 'lunch_break')).toBe(false);
    // the type may differ from its category: work time is none
    expect(isAbsence(OWN, 'standby')).toBe(false);
    expect(isAbsence(OWN, 'gone')).toBe(false);
    expect(isAbsence(OWN, 'travel')).toBe(false);
    expect(reducesTarget(OWN, 'parental')).toBe(true);
  });

  it('gives the mark of the definition, a built-in type the word of the page', () => {
    const word = (x: string): string => `w:${x}`;
    expect(markOf(OWN, 'club', word)).toBe('V');
    expect(markOf(OWN, 'parental', word)).toBe('');
    expect(markOf(OWN, 'meeting', word)).toBe('w:meeting');
    expect(markOf(OWN, 'work', word)).toBe('');
    expect(markOf(OWN, 'gone', word)).toBe('');
  });

  it('gives the colour place of the category, a neutral colour without one, never a word of the file', () => {
    expect(colourClass(OWN, 'club')).toBe('tc-place-7');
    expect(colourClass(OWN, 'parental')).toBe('tc-own');
    expect(colourClass(OWN, 'strike')).toBe('tc-absence');
    for (const colour of [0, 13, 1.5, Number.NaN]) {
      const book: TimeBook = { ...OWN, categories: OWN.categories.map((c) => (c.name === 'volunteering' ? { ...c, colour } : c)) };
      expect(colourClass(book, 'club')).toBe('tc-own');
    }
  });

  it('does not offer a hidden type, unless an entry on view is of it', () => {
    const names = (used?: Set<string>): string[] => offeredGroups(OWN, used).flatMap((g) => g.types.map((x) => x.name));
    expect(names()).toContain('club');
    expect(names()).not.toContain('standby');
    expect(names(new Set(['standby']))).toContain('standby');
  });

  it('names a group of the vault by its label, a built-in one by the word of the page', () => {
    const word = (x: string): string => `w:${x}`;
    expect(groupLabel(OWN, 'family', 'de', word)).toBe('Familie');
    expect(groupLabel(OWN, 'break', 'de', word)).toBe('w:break');
    expect(groupLabel(OWN, null, 'de', word)).toBe('w:other');
  });

  it('keeps the word of a type nobody lists any more', () => {
    expect(typeWords(OWN, 'gone', 'de', 'Unbekannt')).toBe('Unbekannt: gone');
    expect(typeWords(OWN, 'club', 'en', 'Unknown')).toBe('Club');
  });
});

describe('the colour places', () => {
  type Lab = readonly [number, number, number];
  const linear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const rgbOf = (hex: string): Lab => [1, 3, 5].map((i) => linear(Number.parseInt(hex.slice(i, i + 2), 16) / 255)) as unknown as Lab;
  const token = (name: string, dark: boolean): Lab => {
    const m = new RegExp(`--${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`).exec(palette);
    if (!m) throw new Error(`no token ${name}`);
    return rgbOf(m[dark ? 2 : 1]!);
  };
  const toLab = ([r, g, b]: Lab): Lab => {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const fromLab = ([L, a, b]: Lab): Lab => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const cut = (v: number): number => Math.min(1, Math.max(0, v));
    return [cut(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), cut(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), cut(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
  };
  /** The colour halfway between two in oklch, the short way round (`color-mix(in oklch, a, b)`). */
  const between = (x: Lab, y: Lab): Lab => {
    const [p, q] = [toLab(x), toLab(y)];
    const hue = Math.atan2(p[2], p[1]);
    let turn = Math.atan2(q[2], q[1]) - hue;
    if (turn > Math.PI) turn -= 2 * Math.PI;
    if (turn < -Math.PI) turn += 2 * Math.PI;
    const chroma = (Math.hypot(p[1], p[2]) + Math.hypot(q[1], q[2])) / 2;
    return fromLab([(p[0] + q[0]) / 2, chroma * Math.cos(hue + turn / 2), chroma * Math.sin(hue + turn / 2)]);
  };
  const placeOf = (n: number, dark: boolean): Lab => {
    const value = new RegExp(`--time-place-${n}: (.*);`).exec(colours)?.[1] ?? '';
    const names = [...value.matchAll(/var\(--(chart-\d)\)/g)].map((m) => token(m[1]!, dark));
    if (names.length === 1) return names[0]!;
    if (names.length !== 2 || !value.startsWith('color-mix(in oklch,')) throw new Error(`place ${n}: ${value}`);
    return between(names[0]!, names[1]!);
  };
  const light = ([r, g, b]: Lab): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const contrast = (x: Lab, y: Lab): number => (Math.max(light(x), light(y)) + 0.05) / (Math.min(light(x), light(y)) + 0.05);

  it('there is a token and a class for each', () => {
    for (let n = 1; n <= COLOUR_PLACES; n += 1) {
      expect(colours).toContain(`--time-place-${n}: `);
      expect(colours).toContain(`.tc-place-${n} {\n  --time-color: var(--time-place-${n});`);
    }
    expect(colours).not.toContain(`--time-place-${COLOUR_PLACES + 1}`);
  });

  it('each stands 3:1 or more against the surfaces, light and dark, and none is another', () => {
    for (const dark of [false, true]) {
      const places = Array.from({ length: COLOUR_PLACES }, (_, i) => placeOf(i + 1, dark));
      for (const [i, colour] of places.entries()) {
        for (const under of ['bg', 'surface', 'surface-2']) expect(contrast(colour, token(under, dark)), `place ${i + 1} on ${under}, dark ${dark}`).toBeGreaterThanOrEqual(3);
        for (const [j, other] of places.entries()) {
          if (j <= i) continue;
          const [p, q] = [toLab(colour), toLab(other)];
          expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), `places ${i + 1} and ${j + 1}, dark ${dark}`).toBeGreaterThan(0.03);
        }
      }
    }
  });
});
