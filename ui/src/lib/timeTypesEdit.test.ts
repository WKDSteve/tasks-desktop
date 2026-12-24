// The form of a type or category of the vault: what it reads, what it sends, and the question before a change.
import { describe, expect, it } from 'vitest';
import type { TimeTypesAffected, TimeTypesOwn } from './contract';
import { FALLBACK_BOOK, type TimeBook } from './timeTypes';
import { answerKey, effectsOf, emptyForm, fieldOf, formOf, mustAsk, nameFrom, patchOf, rebase, taken } from './timeTypesEdit';

const L = { de: 'Verein', en: 'Club' };
const OWN: TimeTypesOwn = {
  types: [
    { name: 'club', category: 'volunteering', label: L, mark: 'V', counts_as_work: false },
    { name: 'choir', category: 'volunteering', label: L },
  ],
  categories: [{ name: 'volunteering', label: { de: 'Ehrenamt', en: 'Volunteering' }, counts_as: 'none', colour: 7 }],
  hidden: { types: [], categories: [] },
};
const affected = (more: Partial<TimeTypesAffected>): TimeTypesAffected => ({ entries: 3, since: '2026-01-05', until: '2026-02-07', types: ['club'], changes: ['counts_as_work'], ...more });
const BOOK: TimeBook = {
  types: [...FALLBACK_BOOK.types, { name: 'club', category: 'volunteering', counts_as_work: true, reduces_target: false, label: L }],
  categories: FALLBACK_BOOK.categories,
};

describe('the form', () => {
  it('reads what the file says, not what follows from the category', () => {
    expect(formOf(OWN, 'type', 'club')).toMatchObject({ category: 'volunteering', mark: 'V', work: 'no', target: false });
    expect(formOf(OWN, 'type', 'choir')).toMatchObject({ mark: '', work: '' });
    expect(formOf(OWN, 'category', 'volunteering')).toMatchObject({ counts: 'none', colour: 7 });
    expect(formOf(OWN, 'type', 'work')).toBeNull();
    expect(formOf(OWN, 'category', 'club')).toBeNull();
  });

  it('sends a new one whole, without what is empty', () => {
    expect(patchOf(null, { ...emptyForm('type'), name: 'club', de: ' Verein ', en: 'Club', category: 'break' })).toEqual({ label: L, category: 'break' });
    expect(patchOf(null, { ...emptyForm('category'), name: 'x', de: 'Verein', en: 'Club', colour: 3 })).toEqual({ label: L, counts_as: 'work', colour: 3 });
  });

  it('sends of a changed one only what changed, and null for what was emptied', () => {
    const club = formOf(OWN, 'type', 'club')!;
    expect(patchOf(club, { ...club })).toBeNull();
    expect(patchOf(club, { ...club, en: 'Society' })).toEqual({ label: { en: 'Society' } });
    expect(patchOf(club, { ...club, mark: '', work: '', target: true })).toEqual({ mark: null, counts_as_work: null, reduces_target: true });
    const cat = formOf(OWN, 'category', 'volunteering')!;
    expect(patchOf(cat, { ...cat, colour: 0 })).toEqual({ colour: null });
  });

  it('keeps what was entered over a change of the file, and takes nothing of that change back', () => {
    const old = formOf(OWN, 'type', 'club')!;
    const now = { ...old, mark: 'X', de: 'Klub' };
    const merged = rebase(old, now, { ...old, de: 'Bund' });
    expect(merged).toMatchObject({ de: 'Bund', mark: 'X' });
    expect(patchOf(now, merged)).toEqual({ label: { de: 'Bund' } });
  });

  it('knows a name that is taken, of its kind only', () => {
    expect(taken(BOOK, 'type', 'work')).toBe(true);
    expect(taken(BOOK, 'type', 'club')).toBe(true);
    expect(taken(BOOK, 'category', 'club')).toBe(false);
  });

  it('proposes a name from the label', () => {
    expect(nameFrom('Freiwillige Feuerwehr')).toBe('freiwillige_feuerwehr');
    expect(nameFrom('Übung Straße')).toBe('uebung_strasse');
    expect(nameFrom('  3. Café! ')).toBe('cafe');
    expect(nameFrom('???')).toBe('');
    expect(nameFrom('a'.repeat(39) + ' b')).toBe('a'.repeat(39));
  });
});

describe('a refusal', () => {
  it('stands at the field the engine names, when the form has it', () => {
    expect(fieldOf({ details: { field: 'label.en' } }, 'type')).toBe('label.en');
    expect(fieldOf({ details: { field: 'colour' } }, 'category')).toBe('colour');
    expect(fieldOf({ details: { field: 'colour' } }, 'type')).toBeNull();
    expect(fieldOf({ details: { field: 'label' } }, 'type')).toBe('label.de');
    expect(fieldOf({ details: { field: 'hidden' } }, 'type')).toBeNull();
    expect(fieldOf({}, 'type')).toBeNull();
  });
});

describe('the question before a change', () => {
  it('is asked for entries that count otherwise, and for a day file nobody could read', () => {
    expect(mustAsk(undefined)).toBe(false);
    expect(mustAsk(affected({ entries: 0 }))).toBe(false);
    expect(mustAsk(affected({}))).toBe(true);
    expect(mustAsk(affected({ entries: 0, incomplete: true }))).toBe(true);
  });

  it('is another one when the number, the span or the effect is another', () => {
    const said = answerKey(affected({}));
    expect(answerKey(affected({}))).toBe(said);
    for (const other of [{ entries: 4 }, { until: '2026-02-08' }, { since: '2026-01-04' }, { types: ['choir'] }, { changes: ['reduces_target' as const] }, { incomplete: true as const }]) {
      expect(answerKey(affected(other)), JSON.stringify(other)).not.toBe(said);
    }
  });

  it('says which way it goes only where the answer does', () => {
    expect(effectsOf(affected({}), BOOK)).toEqual(['work_no']);
    expect(effectsOf(affected({ types: ['lunch_break'] }), BOOK)).toEqual(['work_yes']);
    // a type nobody lists yet counts as nothing now
    expect(effectsOf(affected({ types: ['gone'] }), BOOK)).toEqual(['work_yes']);
    expect(effectsOf(affected({ types: ['pto'], changes: ['reduces_target'] }), BOOK)).toEqual(['target_no']);
    expect(effectsOf(affected({ types: ['club', 'lunch_break'] }), BOOK)).toEqual(['work_mixed']);
    expect(effectsOf(affected({ types: ['club', 'work'], changes: ['counts_as_work', 'reduces_target'] }), BOOK)).toEqual(['work_mixed', 'target_mixed']);
    expect(effectsOf(affected({ changes: ['counts_as_work', 'shared_minutes'] }), BOOK)).toEqual(['work_no', 'shared']);
    expect(effectsOf(affected({ changes: ['shared_minutes'] }), BOOK)).toEqual(['shared']);
  });
});
