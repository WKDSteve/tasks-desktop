// The types of the calendar entries that are no meetings, as the engine names them (`time_types`, `time_categories` of
// `tasks.time_entries` and `tasks.time_stats`, capability `time_types`): the name and the category of a type, whether it
// counts as work time and lowers the target, and the words in both languages. The page shows these and computes none
// of them (WEB-13); the list below is only the fallback for an engine that does not send them yet, and the one place
// that holds the colour class of a type. Pure.

import type { TimeCategoryInfo, TimeEntryItem, TimeTypeInfo } from './contract';

/** What the page knows of the types and categories: the engine's lists, or the fallback. */
export interface TimeBook {
  types: readonly TimeTypeInfo[];
  categories: readonly TimeCategoryInfo[];
}

const type = (name: string, category: string | undefined, de: string, en: string, flags: { work?: true; target?: true } = {}): TimeTypeInfo => ({
  name,
  ...(category === undefined ? {} : { category }),
  counts_as_work: flags.work === true,
  reduces_target: flags.target === true,
  label: { de, en },
});

/** The fallback (the engine of 90d447c; 8af1b95 has the same): used until an answer of the engine brings the real lists. */
export const FALLBACK_BOOK: TimeBook = {
  types: [
    type('work', 'work_time', 'Arbeitszeit', 'Work', { work: true }),
    type('meeting', 'work_time', 'Meeting', 'Meeting', { work: true }),
    type('customer_call', 'work_time', 'Remote-Kundencall', 'Remote customer call', { work: true }),
    type('internal_call', 'work_time', 'Interner Call', 'Internal call', { work: true }),
    type('online_meeting', 'work_time', 'Online-Meeting', 'Online meeting', { work: true }),
    type('training', 'work_time', 'Weiterbildung', 'Training', { work: true }),
    type('online_training', 'work_time', 'Online-Weiterbildung', 'Online training', { work: true }),
    type('administrative', 'work_time', 'Administratives', 'Administrative', { work: true }),
    type('break', 'break', 'Kurze Pause', 'Short break', { work: true }),
    type('lunch_break', 'break', 'Mittagspause', 'Lunch break'),
    type('away', undefined, 'Weg', 'Away'),
    type('absence', 'absence', 'Abwesenheit', 'Absence'),
    type('pto', 'absence', 'PTO', 'PTO', { target: true }),
    type('vacation', 'absence', 'Urlaub', 'Vacation', { target: true }),
    type('paid_absence', 'absence', 'Bezahlte Abwesenheit', 'Paid absence', { target: true }),
    type('unpaid', 'absence', 'Unbezahlt', 'Unpaid'),
    type('travel', undefined, 'Reise', 'Travel'),
    type('note', undefined, 'Notiz', 'Note'),
  ],
  categories: [
    { name: 'work_time', label: { de: 'Arbeitszeit', en: 'Work time' } },
    { name: 'break', label: { de: 'Pausen', en: 'Breaks' } },
    { name: 'absence', label: { de: 'Abwesenheit', en: 'Absence' } },
  ],
};

/** The lists of an answer of the engine, or the fallback when it sends none. */
export function bookOf(doc: { time_types?: readonly TimeTypeInfo[]; time_categories?: readonly TimeCategoryInfo[] } | null | undefined): TimeBook {
  if (doc?.time_types === undefined || doc.time_types.length === 0) return FALLBACK_BOOK;
  return { types: doc.time_types, categories: doc.time_categories ?? FALLBACK_BOOK.categories };
}

/** The row of a type, or undefined for a word the engine did not list. */
export function infoOf(book: TimeBook, name: string): TimeTypeInfo | undefined {
  return book.types.find((x) => x.name === name);
}

/** The words of a type in a language; a type that is not listed has none (the caller says "unknown"). */
export function typeLabel(book: TimeBook, name: string, lang: string): string | null {
  const label = infoOf(book, name)?.label;
  return label === undefined ? null : lang === 'de' ? label.de : label.en;
}

/** The words of a category in a language, or null. */
export function categoryLabel(book: TimeBook, name: string, lang: string): string | null {
  const label = book.categories.find((x) => x.name === name)?.label;
  return label === undefined ? null : lang === 'de' ? label.de : label.en;
}

/**
 * The words of a type wherever an entry is named: its label, or for a word the engine did not list (a type that was taken
 * out of `time-types.json`) `unknown` with that word, so that the entry stays readable.
 */
export const typeWords = (book: TimeBook, name: string, lang: string, unknown: string): string => typeLabel(book, name, lang) ?? `${unknown}: ${name}`;

/** What the built-in categories count as; one of the vault says it itself (`counts_as`). */
const COUNTS_AS: ReadonlyMap<string, string> = new Map([
  ['work_time', 'work'],
  ['break', 'break'],
  ['absence', 'absence'],
]);

/** The type is an absence: a type of a category that counts as one, built in or of the vault, and no work time itself. */
export function isAbsence(book: TimeBook, name: string): boolean {
  const info = infoOf(book, name);
  if (info?.category === undefined || info.counts_as_work === true) return false;
  const row = book.categories.find((c) => c.name === info.category);
  return (row?.counts_as ?? COUNTS_AS.get(info.category)) === 'absence';
}

/** The minutes of the type count as work time (the engine's flag, per type). */
export function countsAsWork(book: TimeBook, name: string): boolean {
  return infoOf(book, name)?.counts_as_work === true;
}

/** The type lowers the target of its day (the engine's flag; the engine computes no target). */
export function reducesTarget(book: TimeBook, name: string): boolean {
  return infoOf(book, name)?.reduces_target === true;
}

/** A group of the type choice: the types of one category, or the rest (`category` null). */
export interface TypeGroup {
  category: string | null;
  types: TimeTypeInfo[];
}

/** The types in groups by category, in the order of the categories, the types outside every category last. */
export function typeGroups(book: TimeBook): TypeGroup[] {
  const known = new Set(book.categories.map((c) => c.name));
  const groups: TypeGroup[] = book.categories.map((c) => ({ category: c.name, types: book.types.filter((x) => x.category === c.name) }));
  groups.push({ category: null, types: book.types.filter((x) => x.category === undefined || !known.has(x.category)) });
  return groups.filter((g) => g.types.length > 0);
}

/**
 * The groups to choose from: without the types that are hidden in `time-types.json`, except those of `used` (an entry on
 * view, the entry being edited), which must stay named.
 */
export function offeredGroups(book: TimeBook, used: ReadonlySet<string> = new Set()): TypeGroup[] {
  return typeGroups({ ...book, types: book.types.filter((x) => x.hidden !== true || used.has(x.name)) });
}

/**
 * The name over a group of the choice: the word of the page for a built-in category and for the rest (`word`, asked with
 * the category or `other`), the label of the file for one of the vault.
 */
export function groupLabel(book: TimeBook, category: string | null, lang: string, word: (name: string) => string): string {
  if (category === null) return word('other');
  return COUNTS_AS.has(category) ? word(category) : (categoryLabel(book, category, lang) ?? category);
}

/** The colour places a category of the vault can name (the engine's `MAX_COLOUR`), `--time-place-<n>` in `timeColours.css`. */
export const COLOUR_PLACES = 12;

/**
 * The class that gives an entry its colour: one colour per category (`timeColours.css`), a type outside every category its
 * own; the types of a category differ by their mark, not by their colour. A category of the vault has the colour of the
 * place it names, a neutral one without; the class is made of the number, never of a word of the file.
 */
export function colourClass(book: TimeBook, name: string): string {
  const info = infoOf(book, name);
  if (info === undefined) return 'tc-unknown';
  const row = info.category === undefined ? undefined : book.categories.find((c) => c.name === info.category);
  return row?.custom === true ? placeClass(row.colour) : `tc-${info.category ?? info.name}`;
}

/** The class of a colour place of a category of the vault; a neutral one for none, or one the page does not have. */
export const placeClass = (place: number | undefined): string =>
  place !== undefined && Number.isInteger(place) && place >= 1 && place <= COLOUR_PLACES ? `tc-place-${place}` : 'tc-own';

/** The class of a category, for a row of its own. */
export const categoryClass = (row: TimeCategoryInfo): string => (row.custom === true ? placeClass(row.colour) : `tc-${row.name}`);

/**
 * Whether an entry is private study time (`<area>/STUDY/<date>#<n>`, capability `time_study`) and not of the work time:
 * its id names its calendar.
 */
export const isStudy = (e: Pick<TimeEntryItem, 'id'>): boolean => /[/]STUDY[/][^/]+$/.test(e.id);

/** The colour of an entry: private study time has one of its own, whatever its type (it is no work time). */
export const entryColour = (book: TimeBook, e: Pick<TimeEntryItem, 'id' | 'type'>): string => (isStudy(e) ? 'tc-study' : colourClass(book, e.type));

/** The value of the type filter that is no type: further training, the types below and the private study time together. */
export const LEARNING = '+learning';

/** The types of the work time that are further training (Stefan, 2026-12-21). */
export const LEARNING_TYPES: ReadonlySet<string> = new Set(['training', 'online_training']);

/**
 * The mark of a type, or '' for one without: a type of the vault has the one of its definition, a built-in one the word of
 * the page (`word`, asked with the name of the type).
 */
export function markOf(book: TimeBook, name: string, word: (name: string) => string): string {
  const info = infoOf(book, name);
  if (info?.custom === true) return info.mark ?? '';
  return MARKED_TYPES.has(name) ? word(name) : '';
}

/**
 * The built-in types that carry a mark (a letter in the block, the month cell and the legend): the marks are words of the page
 * (`time.mark.<type>`, one per language, none twice in a view). `work` is the plain type of its category and has none.
 */
export const MARKED_TYPES: ReadonlySet<string> = new Set([
  'meeting',
  'customer_call',
  'internal_call',
  'online_meeting',
  'training',
  'online_training',
  'administrative',
  'break',
  'lunch_break',
  'absence',
  'pto',
  'vacation',
  'paid_absence',
  'unpaid',
]);

/** The minutes of the sums that count as work time: the engine's flag per type, added up (the engine's own total is `work` of a period). */
export function workMinutes(book: TimeBook, sums: readonly { type: string; minutes: number }[]): number {
  return sums.filter((x) => countsAsWork(book, x.type)).reduce((n, x) => n + x.minutes, 0);
}
