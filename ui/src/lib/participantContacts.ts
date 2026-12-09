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

/**
 * The contacts the participant field may suggest for a meeting of an area: those of an area of the same or a narrower
 * class (a public meeting: public contacts only; an internal one: public and internal; a private one: all), as a private
 * contact would go with name and role to the phone coupled with a public meeting. The class of an area is the hub's
 * (`areas.json`), nothing is decided here beyond the order of the three. No class of the meeting's area (not read yet,
 * unclassified): nothing is left out. A contact of an area with no class counts as private (fail closed, as the hub does).
 */
export function suggestable(
  items: readonly ContactEntry[],
  meetingArea: string,
  classOf: (area: string) => AreaClass | undefined,
): ContactEntry[] {
  const meeting = classOf(meetingArea);
  if (meeting === undefined || meeting === 'unclassified') return [...items];
  return items.filter((c) => {
    const own = classOf(c.area);
    return WIDTH[own === undefined || own === 'unclassified' ? 'private' : own] <= WIDTH[meeting];
  });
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
