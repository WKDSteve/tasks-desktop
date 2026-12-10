// The suggestions of the participant field of the meeting form (Office concept, wave 4): the names of the contacts are
// offered as the person types, and a name that is exactly one contact fills the address and the role that are still
// empty. The participant line stays what it was (`Name <mail> (role)`); which contact a line is, is the engine's to say
// when the meeting is read (`participants[].contact`), nothing is decided here beyond a name that matches.

import type { ContactEntry } from './contract';

/** A participant row of the form, as typed. */
export interface ParticipantRow {
  name: string;
  email: string;
  role: string;
}

/** The class of an area as the hub names it (`HubArea.data_class`); `undefined`: the hub told nothing about the area. */
export type AreaClass = 'public' | 'internal' | 'private' | 'unclassified';

const WIDTH: Record<'public' | 'internal' | 'private', number> = { public: 0, internal: 1, private: 2 };

/** The width of a class, an area with none (not read yet, unclassified) counting as private: the widest, as the hub does. */
function contactWidth(c: AreaClass | undefined): number {
  return WIDTH[c === undefined || c === 'unclassified' ? 'private' : c];
}

/**
 * The contacts the participant field may suggest for a meeting of an area: those of an area of the same or a narrower
 * class (a public meeting: public contacts only; an internal one: public and internal; a private one: all), as a private
 * contact would go with name and role to the phone coupled with a public meeting. The class of an area is the hub's
 * (`areas.json`), nothing is decided here beyond the order of the three. Fail closed on both sides: a meeting whose
 * area has no class (not read yet, unclassified) counts as public, so it is offered the public contacts only, and a
 * contact of an area with no class counts as private.
 */
export function suggestable(
  items: readonly ContactEntry[],
  meetingArea: string,
  classOf: (area: string) => AreaClass | undefined,
): ContactEntry[] {
  const meeting = classOf(meetingArea);
  const limit = meeting === undefined || meeting === 'unclassified' ? WIDTH.public : WIDTH[meeting];
  return items.filter((c) => contactWidth(classOf(c.area)) <= limit);
}

/**
 * The participant rows once the meeting's area (and so what may be suggested) is what it is now: a row that names a
 * contact the area may not be offered (by its name, or by an address of that contact) is taken out, as it would have
 * gone to the phone with the meeting; a row that names a contact that is offered, or none, stays. The rows are the
 * same array when nothing goes; `removed` holds the names of the rows that went, as typed.
 */
export function withoutUnsuggestable(
  rows: readonly ParticipantRow[],
  items: readonly ContactEntry[],
  meetingArea: string,
  classOf: (area: string) => AreaClass | undefined,
): { rows: readonly ParticipantRow[]; removed: string[] } {
  const allowed = new Set(suggestable(items, meetingArea, classOf).map((c) => c.id));
  const known = items.filter((c) => c.valid);
  const names = (c: ContactEntry): string => c.name.trim().toLowerCase();
  const kept: ParticipantRow[] = [];
  const removed: string[] = [];
  for (const row of rows) {
    const name = row.name.trim().toLowerCase();
    const mail = row.email.trim().toLowerCase();
    const named = known.filter((c) => (name !== '' && names(c) === name) || (mail !== '' && c.emails.some((e) => e.toLowerCase() === mail)));
    // a name that an allowed contact has too is that one's: nothing to take out
    if (named.length > 0 && !named.some((c) => allowed.has(c.id))) removed.push(row.name.trim() || row.email.trim());
    else kept.push(row);
  }
  return removed.length === 0 ? { rows, removed } : { rows: kept, removed };
}

/** What the name field offers: the contact names, sorted, once each; the organisation tells two of a name apart. */
export function nameOptions(items: readonly ContactEntry[]): { value: string; label: string }[] {
  const seen = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const c of [...items].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!c.valid) continue;
    const key = c.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ value: c.name, label: c.org ?? c.role ?? '' });
  }
  return out;
}

/**
 * The row once its name was chosen: the address (the first one of the contact) and the role are filled in where they
 * are empty. A name that is no contact, or that two contacts have, leaves the row as it is (nothing is guessed, as the
 * engine does not guess).
 */
export function fillFromContact(row: ParticipantRow, items: readonly ContactEntry[]): ParticipantRow {
  const name = row.name.trim().toLowerCase();
  if (name === '') return row;
  const same = items.filter((c) => c.valid && c.name.toLowerCase() === name);
  if (same.length !== 1) return row;
  const c = same[0]!;
  return {
    name: c.name,
    email: row.email.trim() === '' ? (c.emails[0] ?? '') : row.email,
    role: row.role.trim() === '' ? (c.role ?? '') : row.role,
  };
}
