import { describe, expect, it } from 'vitest';
import type { ContactEntry } from './contract';
import { fillFromContact, nameOptions, suggestable, withoutUnsuggestable, type AreaClass } from './participantContacts';

function contact(id: string, name: string, extra: Partial<ContactEntry> = {}): ContactEntry {
  return { id, area: 'lib', slug: id.split('/')[1]!, name, emails: [], phones: [], tags: [], summary: '', file: `${id}.md`, valid: true, problems: [], ...extra } as ContactEntry;
}

const RICK = contact('lib/rick', 'Rick Beispiel', { emails: ['rick@example.org', 'r2@example.org'], role: 'Support', org: 'Beispiel GmbH' });
const ANNA = contact('lib/anna', 'Anna Muster');
const TWIN_A = contact('lib/twin-a', 'Twin', { emails: ['a@example.org'] });
const TWIN_B = contact('lib/twin-b', 'Twin', { emails: ['b@example.org'] });
const BROKEN = contact('lib/broken', 'Broken', { valid: false, emails: ['x@example.org'] });

describe('nameOptions', () => {
  it('lists each name once, sorted, with the organisation as the label', () => {
    expect(nameOptions([RICK, TWIN_A, ANNA, TWIN_B, BROKEN])).toEqual([
      { value: 'Anna Muster', label: '' },
      { value: 'Rick Beispiel', label: 'Beispiel GmbH' },
      { value: 'Twin', label: '' },
    ]);
  });
});

describe('fillFromContact', () => {
  it('fills the first address and the role that are empty, whatever the case of the name', () => {
    expect(fillFromContact({ name: 'rick beispiel', email: '', role: '' }, [RICK, ANNA])).toEqual({
      name: 'Rick Beispiel',
      email: 'rick@example.org',
      role: 'Support',
    });
  });
  it('keeps what was typed', () => {
    const row = { name: 'Rick Beispiel', email: 'other@example.org', role: 'Gast' };
    expect(fillFromContact(row, [RICK])).toEqual(row);
  });
  it('leaves a name that is no contact, and a name two contacts have', () => {
    const stranger = { name: 'Fremd', email: '', role: '' };
    expect(fillFromContact(stranger, [RICK])).toBe(stranger);
    const twin = { name: 'Twin', email: '', role: '' };
    expect(fillFromContact(twin, [TWIN_A, TWIN_B])).toBe(twin);
  });
  it('does not take a contact whose file is broken', () => {
    const row = { name: 'Broken', email: '', role: '' };
    expect(fillFromContact(row, [BROKEN])).toBe(row);
  });
});

describe('suggestable', () => {
  const classes: Record<string, AreaClass> = { pub: 'public', int: 'internal', sec: 'private', open: 'unclassified' };
  const classOf = (a: string): AreaClass | undefined => classes[a];
  const P = contact('pub/p', 'P', { area: 'pub' });
  const I = contact('int/i', 'I', { area: 'int' });
  const S = contact('sec/s', 'S', { area: 'sec' });
  const U = contact('open/u', 'U', { area: 'open' });
  const N = contact('new/n', 'N', { area: 'new' });
  const all = [P, I, S, U, N];

  it('offers a public meeting the public contacts only', () => {
    expect(suggestable(all, 'pub', classOf)).toEqual([P]);
  });
  it('offers an internal meeting the public and internal ones', () => {
    expect(suggestable(all, 'int', classOf)).toEqual([P, I]);
  });
  it('offers a private meeting every contact, an area with no class counting as private', () => {
    expect(suggestable(all, 'sec', classOf)).toEqual(all);
  });
  it('offers a meeting whose area has no class (not read yet, unclassified) the public contacts only', () => {
    expect(suggestable(all, 'new', classOf)).toEqual([P]);
    expect(suggestable(all, 'open', classOf)).toEqual([P]);
  });
});

describe('withoutUnsuggestable', () => {
  const classes: Record<string, AreaClass> = { pub: 'public', sec: 'private' };
  const classOf = (a: string): AreaClass | undefined => classes[a];
  const P = contact('pub/p', 'Pat Public', { area: 'pub', emails: ['pat@example.org'] });
  const S = contact('sec/s', 'Sam Secret', { area: 'sec', emails: ['sam@example.org'] });
  const row = (name: string, email = '') => ({ name, email, role: '' });

  it('takes out the rows that name a contact the meeting may not be offered, by name or by address', () => {
    const rows = [row('Pat Public'), row('sam secret'), row('', 'SAM@example.org'), row('Somebody Else')];
    const out = withoutUnsuggestable(rows, [P, S], 'pub', classOf);
    expect(out.rows.map((r) => r.name)).toEqual(['Pat Public', 'Somebody Else']);
    expect(out.removed).toEqual(['sam secret', 'SAM@example.org']);
  });
  it('keeps everything and the same array when the class is as wide as the contacts, or nothing matches', () => {
    const rows = [row('Sam Secret'), row('Nobody')];
    expect(withoutUnsuggestable(rows, [P, S], 'sec', classOf).rows).toBe(rows);
    expect(withoutUnsuggestable(rows, [], 'pub', classOf).removed).toEqual([]);
  });
  it('treats an area without a class as public: the private contacts go', () => {
    expect(withoutUnsuggestable([row('Sam Secret')], [P, S], 'new', classOf).removed).toEqual(['Sam Secret']);
  });
});
