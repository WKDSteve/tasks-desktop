// The calendars of other programs beside the calendar entries (`GET/POST /api/tasks/calendars`, `GET
// /api/tasks/calendar_events`): the sources this PC has for the vault, and their events in a window of days, as the
// engine read them. Shown while the page is open and nowhere kept: nothing of them goes into the vault. Pure.

import type { MeetingFill } from './meetings';
import type { TimeEntryItem } from './contract';
import { emptyForm, minutesOf, type TimeEntryForm, type TimeOrigin } from './timeEntries';

/** The symbols a source can have, all drawn by the page (`views/SourceIcon.svelte`). */
export const SOURCE_ICONS = ['general', 'outlook', 'zoom', 'google'] as const;
export type SourceIcon = (typeof SOURCE_ICONS)[number];

/** A source as the hub names it; the link itself is never in an answer. */
export interface CalendarSource {
  id: string;
  name: string;
  kind: 'file' | 'link';
  /** The file of a `file` source. */
  path: string | null;
  /** The host and the last characters of a link. */
  hint: string | null;
  /** When it was read last (RFC 3339); null: not yet. */
  readAt: string | null;
  error: string | null;
  icon: SourceIcon;
  /** Paired phones are told its events (when, title, link). A new source is not released. */
  released: boolean;
}

export interface CalendarsState {
  /** This system can keep a link. */
  keyring: boolean;
  /** The engine can read a calendar. */
  reader: boolean;
  /** A file is chosen in the browser, not named by its path, and there are no links (the web variant). */
  pick?: true;
  sources: CalendarSource[];
}

/** What the hub is told: add a file or a link, give a source another symbol, release it to paired phones or not, or take it away. */
export type CalendarOrder = { name: string; path: string; icon: SourceIcon } | { name: string; pick: true; icon: SourceIcon } | { name: string; link: string; icon: SourceIcon } | { set: string; icon: SourceIcon } | { set: string; class: 'private' | 'devices' } | { remove: string };

/** An event of another calendar on one day (one over several days is one per day). */
export interface ForeignEvent {
  /** Of its source and its key: one name on the page. */
  id: string;
  /** The id of its source. */
  source: string;
  sourceName: string;
  /** Stable per event and day. */
  key: string;
  date: string;
  all_day: boolean;
  start?: string;
  end?: string;
  minutes: number;
  type: string;
  reason?: string;
  title: string;
  tags: string[];
  /** Only `https`; null: it has none. */
  link: string | null;
}

/** What became of one source in a reading: its events, and why there are none (or only older ones). */
export interface ForeignSource {
  id: string;
  name: string;
  error: string | null;
  readAt: string | null;
  /** When the file was written last, as the browser says; left out: the hub reads it (its `readAt` says how old it is). */
  fileAt?: string;
  /** The browser wants to be asked for the file again, by a click (after a restart). */
  access?: true;
  /** What the engine left out, by the number of the event, never by its title. */
  messages: string[];
  events: ForeignEvent[];
}

export interface ForeignRead {
  from: string;
  to: string;
  sources: ForeignSource[];
}

const record = (doc: unknown): Record<string, unknown> | null => (typeof doc === 'object' && doc !== null && !Array.isArray(doc) ? (doc as Record<string, unknown>) : null);
const list = (doc: unknown): unknown[] => (Array.isArray(doc) ? (doc as unknown[]) : []);
const words = (doc: unknown): string[] => list(doc).filter((x): x is string => typeof x === 'string');
const text = (doc: unknown): string | null => (typeof doc === 'string' && doc !== '' ? doc : null);

/** An `https` address as it is opened, or null for anything else (a calendar comes from outside). */
export function safeLink(value: unknown): string | null {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.href : null;
  } catch {
    return null;
  }
}

/** The sources of this vault, or null for anything else. */
export function parseCalendars(doc: unknown): CalendarsState | null {
  const d = record(doc);
  if (d === null || d['kind'] !== 'hub.calendars' || !Array.isArray(d['sources'])) return null;
  const sources: CalendarSource[] = [];
  for (const raw of list(d['sources'])) {
    const s = record(raw);
    if (s === null || typeof s['id'] !== 'string' || typeof s['name'] !== 'string') continue;
    sources.push({
      id: s['id'],
      name: s['name'],
      kind: s['kind'] === 'link' ? 'link' : 'file',
      path: text(s['path']),
      hint: text(s['hint']),
      readAt: text(s['read_at']),
      error: text(s['error']),
      icon: SOURCE_ICONS.find((icon) => icon === s['icon']) ?? 'general',
      released: s['class'] === 'devices',
    });
  }
  return { keyring: d['keyring'] === true, reader: d['reader'] === true, ...(d['pick'] === true ? { pick: true as const } : {}), sources };
}

function eventOf(raw: unknown, source: string, sourceName: string): ForeignEvent | null {
  const e = record(raw);
  if (e === null || typeof e['key'] !== 'string' || typeof e['date'] !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(e['date'])) return null;
  const allDay = e['all_day'] === true;
  const start = text(e['start']);
  const end = text(e['end']);
  if (!allDay && start === null) return null;
  const reason = text(e['reason']);
  return {
    id: `${source}/${e['key']}`,
    source,
    sourceName,
    key: e['key'],
    date: e['date'],
    all_day: allDay,
    ...(start !== null ? { start } : {}),
    ...(end !== null ? { end } : {}),
    minutes: allDay ? 0 : Math.max(0, (minutesOf(end ?? undefined) ?? 0) - (minutesOf(start ?? undefined) ?? 0)),
    type: text(e['type']) ?? 'work',
    ...(reason !== null ? { reason } : {}),
    title: text(e['title']) ?? '',
    tags: words(e['tags']),
    link: safeLink(e['link']),
  };
}

/** The events of a window, or null for anything else. An event that is none is left out. */
export function parseCalendarEvents(doc: unknown): ForeignRead | null {
  const d = record(doc);
  if (d === null || d['kind'] !== 'hub.calendar_events' || typeof d['from'] !== 'string' || typeof d['to'] !== 'string') return null;
  const sources: ForeignSource[] = [];
  for (const raw of list(d['sources'])) {
    const s = record(raw);
    if (s === null || typeof s['id'] !== 'string' || typeof s['name'] !== 'string') continue;
    const { id, name } = s as { id: string; name: string };
    sources.push({
      id,
      name,
      error: text(s['error']),
      readAt: text(s['read_at']),
      ...(text(s['file_at']) === null ? {} : { fileAt: text(s['file_at']) as string }),
      ...(s['access'] === true ? { access: true as const } : {}),
      messages: words(record(s['report'])?.['messages']),
      events: list(record(s['blocks'])?.['entries']).flatMap((e) => eventOf(e, id, name) ?? []),
    });
  }
  return { from: d['from'], to: d['to'], sources };
}

/** Whether a source cannot be called this. */
export const nameProblem = (name: string): boolean => name.trim() === '' || [...name].length > 60;

/** The first field of a new source the page knows to be wrong (the hub checks again), or null. */
export function sourceProblem(kind: 'file' | 'link', name: string, place: string): 'name' | 'path' | 'link' | null {
  if (nameProblem(name)) return 'name';
  const at = place.trim();
  // a path copied from the Explorer comes in quotes
  if (kind === 'file') return /^(?:[A-Za-z]:[\\/]|[\\/])/.test(at.replace(/^"/, '')) && /\.ics"?$/i.test(at) ? null : 'path';
  return safeLink(at.replace(/^webcal:\/\//i, 'https://')) === null ? 'link' : null;
}

/** From this many days on, an exported file is marked as old. */
export const OLD_FILE_DAYS = 7;

/** The whole days since `at`, or null for no time; a file dated ahead (another clock) counts as new. */
export function daysOld(at: string | null, now: number): number | null {
  const then = at === null ? Number.NaN : new Date(at).getTime();
  return Number.isNaN(then) ? null : Math.max(0, Math.floor((now - then) / 86_400_000));
}

/** The events of each day: whole days first, then by their beginning. */
export function foreignByDay(events: readonly ForeignEvent[]): Map<string, ForeignEvent[]> {
  const out = new Map<string, ForeignEvent[]>();
  for (const e of events) {
    const day = out.get(e.date) ?? [];
    day.push(e);
    out.set(e.date, day);
  }
  const at = (e: ForeignEvent): number => (e.all_day ? -1 : (minutesOf(e.start) ?? 0));
  for (const day of out.values()) day.sort((a, b) => at(a) - at(b) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return out;
}

/** The word before the name of a calendar in the `source` of an entry made from an event (the engine takes no colon). */
const FROM_ICS = 'ics.';
/** The longest `source` the engine takes, in bytes. */
const MAX_SOURCE = 40;

/** What an entry made from an event keeps: `ics.<name of its calendar>` in the letters the engine takes, and its key. */
export function originOf(e: ForeignEvent): TimeOrigin {
  const name = e.sourceName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_SOURCE - FROM_ICS.length)
    .replace(/^-+|-+$/g, '');
  return { source: `${FROM_ICS}${name === '' ? 'calendar' : name}`, key: e.key, date: e.date };
}

/** The keys of the events that are entries already. */
export function takenKeys(items: readonly TimeEntryItem[]): Set<string> {
  return new Set(items.flatMap((x) => (x.key !== undefined && x.source?.startsWith(FROM_ICS) === true ? [x.key] : [])));
}

/** Why an event cannot become an entry, or null. */
export function takeProblem(e: ForeignEvent): 'all_day' | 'no_end' | null {
  if (e.all_day) return 'all_day';
  return e.start === undefined || e.end === undefined ? 'no_end' : null;
}

/**
 * The form of an entry made from an event: its title, its time and the type its category names; its tags stay behind.
 * `note` is the engine's word for an event without such a category: it is taken over as work, which the form can change.
 */
export function formOfEvent(area: string, e: ForeignEvent): TimeEntryForm {
  const end = e.end === '24:00' ? '00:00' : e.end;
  return { ...emptyForm(area, e.date, e.start, end), type: e.type === 'note' ? 'work' : e.type, reason: e.reason ?? '', title: e.title };
}

/**
 * What the form of a meeting is filled with from an event: its title, its time, its link and the key it is found again
 * by. An event without an end keeps the length the form proposes. The reader gives neither the place nor the people.
 */
export function meetingOfEvent(e: ForeignEvent): MeetingFill {
  return {
    title: e.title,
    date: e.date,
    allDay: e.all_day,
    ...(e.start !== undefined && !e.all_day ? { time: e.start } : {}),
    ...(e.minutes > 0 ? { duration: `${e.minutes}m` } : {}),
    online: e.link ?? '',
    source: e.key,
  };
}

/** The most hidden sources remembered (a hub keeps 8 per vault); the oldest go first. */
const MAX_HIDDEN = 200;

/** The ids of the hidden sources, read back; anything damaged goes. An id belongs to one vault, so one list does. */
export function parseHidden(value: string | null): string[] {
  try {
    return words(value ? JSON.parse(value) : null).slice(-MAX_HIDDEN);
  } catch {
    return [];
  }
}
export const serializeHidden = (ids: Iterable<string>): string => JSON.stringify([...ids].slice(-MAX_HIDDEN));
