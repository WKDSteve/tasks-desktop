// The dialog of the types and categories of the calendar entries (`TimeTypesDialog`): its form, what a form changes, and
// the question before a change after which entries count otherwise. What a value may be, and what counts how, is said by
// the engine (`time_type_set`, `time_category_set` as a dry run); the page only lays it out. Pure.

import type { Op } from './api';
import type { TimeTypesAffected, TimeTypesOwn } from './contract';
import { countsAsWork, reducesTarget, type TimeBook } from './timeTypes';

export type Kind = 'type' | 'category';
export const COUNTS_AS = ['work', 'break', 'absence', 'none'] as const;
export type CountsAs = (typeof COUNTS_AS)[number];

/** The form of one type or category; a field that is not of its kind keeps its empty value. */
export interface TypeForm {
  kind: Kind;
  name: string;
  de: string;
  en: string;
  /** Of a type: its category, its mark, whether it counts as work (`''`: as its category), whether it lowers the target. */
  category: string;
  mark: string;
  work: '' | 'yes' | 'no';
  target: boolean;
  /** Of a category: what it counts as, and its colour place (0: none). */
  counts: CountsAs;
  colour: number;
}

export const emptyForm = (kind: Kind): TypeForm => ({ kind, name: '', de: '', en: '', category: '', mark: '', work: '', target: false, counts: 'work', colour: 0 });

/** The form of a type or category the vault has, as its file says it; null for a name it does not have. */
export function formOf(own: TimeTypesOwn, kind: Kind, name: string): TypeForm | null {
  const base = emptyForm(kind);
  if (kind === 'type') {
    const row = own.types.find((x) => x.name === name);
    if (!row) return null;
    const work = row.counts_as_work === undefined ? '' : row.counts_as_work ? 'yes' : 'no';
    return { ...base, name, de: row.label.de, en: row.label.en, category: row.category, mark: row.mark ?? '', work, target: row.reduces_target === true };
  }
  const row = own.categories.find((x) => x.name === name);
  return row ? { ...base, name, de: row.label.de, en: row.label.en, counts: row.counts_as, colour: row.colour ?? 0 } : null;
}

/** The keys of the file a form stands for; an optional one that is empty is null. */
function keysOf(form: TypeForm): Record<string, unknown> {
  if (form.kind === 'category') return { counts_as: form.counts, colour: form.colour === 0 ? null : form.colour };
  return {
    category: form.category,
    mark: form.mark.trim() === '' ? null : form.mark.trim(),
    counts_as_work: form.work === '' ? null : form.work === 'yes',
    reduces_target: form.target ? true : null,
  };
}

/** The patch of a form: everything of a new one (`before` null), else what differs from `before`; null when nothing does. */
export function patchOf(before: TypeForm | null, form: TypeForm): Record<string, unknown> | null {
  const label = { de: form.de.trim(), en: form.en.trim() };
  const keys = Object.entries(keysOf(form));
  if (before === null) return { label, ...Object.fromEntries(keys.filter(([, v]) => v !== null)) };
  const old = new Map(Object.entries(keysOf(before)));
  const patch: Record<string, unknown> = Object.fromEntries(keys.filter(([k, v]) => old.get(k) !== v));
  const words = Object.entries(label).filter(([lang, text]) => text !== (lang === 'de' ? before.de : before.en));
  if (words.length > 0) patch['label'] = Object.fromEntries(words);
  return Object.keys(patch).length === 0 ? null : patch;
}

export const setOp = (kind: Kind, id: string, patch: Record<string, unknown>, etag: string): Op => ({
  op: kind === 'type' ? 'time_type_set' : 'time_category_set',
  id,
  patch,
  if_match: etag,
});
export const removeOp = (kind: Kind, id: string, etag: string): Op => ({ op: kind === 'type' ? 'time_type_remove' : 'time_category_remove', id, if_match: etag });

/** The name is one of its kind already: a new one under it would change the one there, so the form does not send it. */
export const taken = (book: TimeBook, kind: Kind, name: string): boolean => (kind === 'type' ? book.types : book.categories).some((x) => x.name === name);

/**
 * The form after the file changed under it: what the person changed (`form` against `before`) stays, everything else is
 * what the file says now (`now`), so that sending it takes back nothing of the other change.
 */
export function rebase(before: TypeForm, now: TypeForm, form: TypeForm): TypeForm {
  const kept = Object.entries(form).filter(([k, v]) => v !== before[k as keyof TypeForm]);
  return { ...now, ...(Object.fromEntries(kept) as Partial<TypeForm>) };
}

const LETTERS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
/** A name proposed from a label: "Freiwillige Feuerwehr" is `freiwillige_feuerwehr`; '' when nothing is left of it. */
export function nameFrom(label: string): string {
  return label
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => LETTERS[c] ?? c)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40)
    .replace(/_+$/, '');
}

/** The fields of the form an error of the engine can name (`details.field`). */
export const FIELDS = ['name', 'label.de', 'label.en', 'category', 'mark', 'counts_as_work', 'reduces_target', 'counts_as', 'colour'] as const;
export type Field = (typeof FIELDS)[number];
/** The field of the form a refusal is about, or null: then its words stand above the buttons (an older engine names none). */
export const fieldOf = (error: { details?: { field?: string } } | undefined, kind: Kind): Field | null => {
  // the label as a whole (none given, another language) is said at the first of its two fields
  const field = error?.details?.field === 'label' ? 'label.de' : error?.details?.field;
  const own = kind === 'type' ? ['counts_as', 'colour'] : ['category', 'mark', 'counts_as_work', 'reduces_target'];
  return FIELDS.find((x) => x === field && !own.includes(x)) ?? null;
};

/** The change has to be asked about: entries count otherwise after it, or there may be some in a day file nobody could read. */
export const mustAsk = (affected: TimeTypesAffected | undefined): affected is TimeTypesAffected => affected !== undefined && (affected.entries > 0 || affected.incomplete === true);

/** What a "change it all the same" was said to: another number, span or effect is another question. */
export const answerKey = (affected: TimeTypesAffected | undefined): string =>
  affected === undefined ? '' : JSON.stringify([affected.entries, affected.since, affected.until, affected.types, affected.changes, affected.incomplete === true]);

/** What a change does to the entries it is about; `*_mixed`: not the same for all of them. */
export type Effect = 'work_yes' | 'work_no' | 'work_mixed' | 'target_yes' | 'target_no' | 'target_mixed' | 'shared';

/**
 * What the change does, read off the engine's answer: it names the types whose flag turns over, so what they are now
 * (`book`, before the change) says which way. Several types with several changes, or with different flags, are only named as
 * mixed: the answer does not say which of them changes in what.
 */
export function effectsOf(affected: TimeTypesAffected, book: TimeBook): Effect[] {
  const flags = affected.changes.filter((c) => c !== 'shared_minutes');
  const out: Effect[] = flags.map((change): Effect => {
    const what = change === 'counts_as_work' ? 'work' : 'target';
    const was = new Set(affected.types.map((x) => (change === 'counts_as_work' ? countsAsWork(book, x) : reducesTarget(book, x))));
    const sure = was.size === 1 && (affected.types.length === 1 || affected.changes.length === 1);
    return sure ? `${what}_${was.has(true) ? 'no' : 'yes'}` : `${what}_mixed`;
  });
  return affected.changes.includes('shared_minutes') ? [...out, 'shared'] : out;
}
