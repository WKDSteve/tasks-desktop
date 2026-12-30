// The calendar entries that are no meetings (`tasks.time_entries`, capability `time_entries`) as the calendar lays them
// out: the day-long ones above the grid, the timed ones in a lane of their own beside the meetings, overlapping ones
// side by side (as drawn: a short one is drawn one line high); the sums the engine counted, per day and type; the form of an entry made into the request the engine
// judges. The page computes no rule of an entry (WEB-13): whether a time is valid, an import's merge and the sums are
// the engine's word. Pure.

import type { TimeEntryItem, TimeSum } from './contract';
import { FALLBACK_BOOK, infoOf, isAbsence, isStudy, type TimeBook } from './timeTypes';

/** The reasons of an absence (`time_entries.REASONS`). */
export const TIME_REASONS = ['vacation', 'sick', 'holiday', 'comp_time'] as const;

/** The schema of the exchange document of another program (casedesk's worklog). */
export const BLOCKS_SCHEMA = 'time-blocks/1';

/** The most bytes of a `time-blocks/1` file the page reads (the engine's request limit is 256 KiB). */
export const MAX_BLOCKS_BYTES = 240_000;

/** What a request gives of an entry (`time_add`, `time_set`): the engine checks every field. */
export interface TimeEntryInput {
  all_day?: boolean;
  start?: string;
  end?: string;
  /** Begun and not ended (capability `time_open_entries`): a beginning and no end. */
  open?: boolean;
  /** Only its end is known (capability `time_open_start`): an end and no beginning. */
  open_start?: boolean;
  type: string;
  reason?: string;
  title?: string;
  tags?: string[];
  note?: string;
  source?: string;
  key?: string;
  certainty?: string;
  sum?: string;
  /** The learning path it was spent on, or a point of it (`<area>/<slug>#<key>`, capability `time_path`). */
  path?: string;
  /** The project the entry belongs to (capability `time_projects`): a free token, checked against no list. */
  project?: string;
  /** The kind of case (capability `time_cases`). */
  case_kind?: 'sap' | 'cs';
  /** The flow of a case entry (capability `time_cases`); only with a `case_kind`. */
  case_flow?: 'handover' | 'fts';
}

/**
 * The shortest span a block of the hour grid is drawn with in the grid of a quarter hour: one line of text (at 0.8 px a
 * minute, 20 px; another zoom gives `gridStep.minDrawnMinutes`). Blocks are put side by side by the span they are drawn
 * with, so that two short ones close to one another never cover each other.
 */
export const MIN_DRAWN = 25;

/** The end a block of `start` to `end` is drawn to: at least `least` minutes long, but not past the end of the day. */
export const drawnEnd = (start: number, end: number, least = MIN_DRAWN): number => Math.max(end, Math.min(24 * 60, start + least));

/** Minutes since midnight of `HH:MM` (`24:00` is 1440), or null. */
export function minutesOf(text: string | undefined): number | null {
  if (text === undefined) return null;
  if (text === '24:00') return 1440;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** `HH:MM` of minutes since midnight (0..1439). */
export const clockOf = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * The end of a form when its beginning changes from `before` to `after`, as calendar programs do: the end moves along and
 * the length stays. An end that was not after the old beginning (or no old beginning) keeps its place when it is still
 * after the new one, else it becomes the new beginning and `fallback` minutes. The end never passes the end of the day:
 * it stops there, written as `dayEnd` (`00:00` for a calendar entry, whose fields show its midnight so; `23:59` for a
 * meeting). An empty end, or a beginning that is not a time yet (a field being typed), changes nothing. Only help with
 * typing: the engine judges the times when the form is saved (WEB-13).
 */
export function endFollowingStart(before: string, after: string, end: string, dayEnd: '00:00' | '23:59', fallback = 60): string {
  const from = minutesOf(after);
  const to = minutesOf(end === '00:00' && dayEnd === '00:00' ? '24:00' : end);
  if (from === null || to === null) return end;
  const old = minutesOf(before);
  let next: number;
  if (old !== null && to > old) next = from + (to - old);
  else if (to > from) return end;
  else next = from + fallback;
  if (next >= 1440) return dayEnd;
  return clockOf(next);
}

/** `7:05` of a number of minutes. */
export function hoursText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** What the layout reads of an entry (an event of another calendar has it too, `foreignCalendars`). */
export type Laid = Pick<TimeEntryItem, 'id' | 'date' | 'all_day' | 'minutes'> & { type: string; start?: string | undefined; end?: string | undefined; open?: boolean | undefined; open_start?: boolean | undefined };

/** One edge of it is not known: its end (`open`) or its beginning (`open_start`). Such an entry is one line at the other. */
export const isOpen = (e: { open?: boolean | undefined; open_start?: boolean | undefined }): boolean => e.open === true || e.open_start === true;

/** `09:00–10:15` of a timed entry, with the words given for an edge that is not known. */
export const spanWords = (e: Pick<TimeEntryItem, 'start' | 'end' | 'open' | 'open_start'>, openEnd: string, openStart: string): string =>
  `${e.open_start === true ? openStart : (e.start ?? '')}–${e.open === true ? openEnd : (e.end ?? '')}`;

/**
 * A timed entry placed in its lane: minutes of the day, and its column among those it overlaps. One with an open
 * beginning has its end as both: no minute of it is known.
 */
export interface PlacedEntry<E extends Laid = TimeEntryItem> {
  entry: E;
  start: number;
  end: number;
  col: number;
  cols: number;
  /** An ended entry whose group an open one stands beside: in the plan of Worktime it leaves the right part to it. */
  beside?: true;
}

/** The entries of the days on view: the day-long ones, and the timed ones placed in their lane. */
export interface TimeLayout<E extends Laid = TimeEntryItem> {
  allDay: Map<string, E[]>;
  timed: Map<string, PlacedEntry<E>[]>;
}

/**
 * Give the entries of a day (in the order they are drawn from) their columns: groups of entries that overlap one another,
 * one after the other, each entry the first column free at its start. `drawn` is the end an entry is drawn to, `from`
 * where it is drawn from.
 */
function inColumns<P extends { start: number; col: number; cols: number }>(
  list: readonly P[],
  drawn: (p: P) => number,
  from: (p: P) => number = (p) => p.start,
): { start: number; end: number; members: P[] }[] {
  const groups: { start: number; end: number; members: P[] }[] = [];
  for (const p of list) {
    let group = groups.at(-1);
    if (group === undefined || from(p) >= group.end) {
      group = { start: from(p), end: from(p), members: [] };
      groups.push(group);
    }
    const busy = new Set(group.members.filter((q) => drawn(q) > from(p)).map((q) => q.col));
    let col = 0;
    while (busy.has(col)) col += 1;
    p.col = col;
    group.members.push(p);
    group.end = Math.max(group.end, drawn(p));
  }
  for (const { members } of groups) {
    const cols = members.reduce((n, p) => Math.max(n, p.col + 1), 1);
    for (const p of members) p.cols = cols;
  }
  return groups;
}

/** Where the line of an entry with an open beginning is drawn from: `line` minutes above its end, not before the day. */
export const lineAbove = (end: number, line: number): number => Math.max(0, end - line);

/**
 * Lay out the entries of `days`. Entries whose times overlap stand side by side: a group of overlapping entries gets as
 * many columns as it needs at most, each entry the first column free at its start. An entry of a type the filter leaves
 * out is not laid out (`types`: the types shown; none given: all). An open entry is drawn one line high (`line`, in
 * minutes) at its known edge (from its beginning down, or down to its end), on the right of the column: the open ones share columns only among themselves, and an ended
 * one that stands beside such a line says so (`beside`).
 */
export function layoutEntries<E extends Laid = TimeEntryItem>(
  items: readonly E[],
  days: readonly string[],
  types?: ReadonlySet<string>,
  least = MIN_DRAWN,
  line = least,
): TimeLayout<E> {
  const allDay = new Map<string, E[]>();
  const timed = new Map<string, PlacedEntry<E>[]>();
  const wanted = new Set(days);
  const byDay = new Map<string, PlacedEntry<E>[]>();
  for (const e of items) {
    if (!wanted.has(e.date)) continue;
    if (types && !types.has(e.type)) continue;
    if (e.all_day) {
      const list = allDay.get(e.date) ?? [];
      list.push(e);
      allDay.set(e.date, list);
      continue;
    }
    if (e.open_start === true) {
      const at = minutesOf(e.end);
      if (at === null) continue;
      const list = byDay.get(e.date) ?? [];
      list.push({ entry: e, start: at, end: at, col: 0, cols: 1 });
      byDay.set(e.date, list);
      continue;
    }
    const start = minutesOf(e.start);
    // an open entry (no end, capability `time_open_entries`) lasts as far as the engine counted it: up to now on its
    // own day, nothing on another; the joints of the form ask for it, the grid draws one line (`line`)
    const end = e.open === true && start !== null ? Math.min(24 * 60, start + Math.max(1, e.minutes)) : minutesOf(e.end);
    if (start === null || end === null || end <= start) continue;
    const list = byDay.get(e.date) ?? [];
    list.push({ entry: e, start, end, col: 0, cols: 1 });
    byDay.set(e.date, list);
  }
  for (const [day, list] of byDay) {
    list.sort((a, b) => a.start - b.start || a.end - b.end || a.entry.id.localeCompare(b.entry.id));
    // by the span drawn, not the time: a short entry is drawn longer than it lasts (`MIN_DRAWN`), an open one one line
    const from = (p: PlacedEntry<E>): number => (p.entry.open_start === true ? lineAbove(p.end, line) : p.start);
    const drawn = (p: PlacedEntry<E>): number => (isOpen(p.entry) ? drawnEnd(from(p), p.entry.open_start === true ? p.end : p.start, line) : drawnEnd(p.start, p.end, least));
    const open = list.filter((p) => isOpen(p.entry)).toSorted((a, b) => from(a) - from(b));
    inColumns(open, drawn, from);
    for (const g of inColumns(list.filter((p) => !isOpen(p.entry)), drawn)) {
      if (open.some((o) => from(o) < g.end && drawn(o) > g.start)) for (const p of g.members) p.beside = true;
    }
    timed.set(day, list);
  }
  return { allDay, timed };
}

/**
 * The figures hold an open entry of today (capability `time_open_entries`): the engine counted it up to the minute it
 * was asked, so a reader asks again as the minutes pass (the sums and the figures grow with the clock).
 */
export function holdsOpen(doc: { open?: true; totals?: readonly { open?: true }[] } | null): boolean {
  return doc !== null && (doc.open === true || (doc.totals ?? []).some((s) => s.open === true));
}

/**
 * The group a type shares its minutes with (the engine's `overlap_group`): the types that count as work time are one,
 * else the category, else the type alone. Null for a type that covers nothing (a note, an absence).
 */
function coverGroup(book: TimeBook, type: string): string | null {
  const info = infoOf(book, type);
  if (type === 'note' || isAbsence(book, type)) return null;
  return info?.counts_as_work === true ? 'work_time' : (info?.category ?? type);
}

/** How much of an entry counts, as the engine said (`counted`, `covered`), and the entries over its minutes. */
export interface Cover {
  /** No minute of it counts. */
  covered: boolean;
  /** The minutes that count; less than the entry lasts. */
  counted: number;
  /** The entries of its day over the same minutes that count themselves, hand-made ones first. */
  by: TimeEntryItem[];
}

/**
 * What of a timed entry does not count in the sums, or null when all of it counts. Whether and how much counts is the
 * engine's word (`covered`, `counted`; WEB-13): the page only looks for the entries of the same day whose times lie over
 * it, to name them ("covered by ..."), and only among those that can take minutes from it (the engine's
 * `apply_priority`): a hand-made entry (no `source`, or `edited`) from an imported one, whatever its type; else one of
 * the same group and the same origin that comes before it. They count at least a minute themselves; hand-made ones come
 * first, then by their beginning. Work time and private study time take nothing from one another.
 */
export function coverOf(e: TimeEntryItem, items: readonly TimeEntryItem[], book: TimeBook = FALLBACK_BOOK): Cover | null {
  if (e.all_day || e.counted === undefined) return null;
  const covered = e.covered === true;
  if (!covered && e.counted >= e.minutes) return null;
  const span = (x: TimeEntryItem): [number, number] | null => {
    const start = minutesOf(x.start);
    const end = x.open === true && start !== null ? start + Math.max(1, x.minutes) : minutesOf(x.end);
    return start === null || end === null || end <= start ? null : [start, end];
  };
  const own = span(e);
  const hand = (x: TimeEntryItem): boolean => x.source === undefined || x.edited;
  const group = coverGroup(book, e.type);
  const line = (x: TimeEntryItem): number => Number(x.id.slice(x.id.lastIndexOf('#') + 1));
  // the order the engine gives the minutes out in, among entries of one origin
  const before = (x: TimeEntryItem): boolean =>
    ((x.start ?? '').localeCompare(e.start ?? '') || (x.area < e.area ? -1 : x.area > e.area ? 1 : 0) || line(x) - line(e)) < 0;
  const takes = (x: TimeEntryItem): boolean => {
    const its = coverGroup(book, x.type);
    if (its === null || group === null) return false;
    if (hand(x) !== hand(e)) return hand(x);
    return its === group && before(x);
  };
  const by =
    own === null
      ? []
      : items
          .filter((x) => {
            if (x.id === e.id || x.date !== e.date || isStudy(x) !== isStudy(e) || x.all_day || x.covered === true || !takes(x)) return false;
            if (x.counted !== undefined && x.counted <= 0) return false;
            const at = span(x);
            return at !== null && at[0] < own[1] && at[1] > own[0];
          })
          .toSorted((a, b) => Number(hand(b)) - Number(hand(a)) || (a.start ?? '').localeCompare(b.start ?? '') || a.id.localeCompare(b.id));
  return { covered, counted: covered ? 0 : e.counted, by };
}

/** The entries the page holds for the days it shows: what the form of an entry joins its neighbours from. */
export interface TimeNear {
  /** They are the private study time, else the work time: a form joins its neighbours in its own calendar. */
  study?: boolean;
  days: readonly string[];
  items: readonly TimeEntryItem[];
}

/** Where a form's beginning or end can join its neighbour, or why it cannot: no neighbour, an open neighbour. */
export type Joint = { at: number } | { why: 'none' | 'open' | 'open_start' | 'start' };

/**
 * The beginning that joins the entry before, for "join the one before" (display: the same laid out entries of the day as
 * in the grid, the one being edited left out by its id): one minute after the end of the entry that ends last among
 * those that began before `start`. Where in the day the beginning stands does not matter, also inside an entry (a
 * click in the grid falls on a step of it). An open entry has no end: when it began after the last known end there is
 * nothing to join.
 */
export function previousEnd(placed: readonly PlacedEntry[], selfId: string | null, start: number | null): Joint {
  if (start === null) return { why: 'start' };
  const others = placed.filter((p) => p.entry.id !== selfId);
  // one with an open beginning is placed at its end (start = end), so the end alone says whether it is before
  const before = others.filter((p) => p.entry.open !== true && (p.end <= start || p.start < start)).sort((a, b) => b.end - a.end || b.start - a.start)[0];
  const openAt = Math.max(-1, ...others.filter((p) => p.entry.open === true && p.start <= start).map((p) => p.start));
  if (openAt >= 0 && (before === undefined || before.end <= openAt)) return { why: 'open' };
  // a beginning at 24:00 would be none
  if (before === undefined || before.end + 1 >= 24 * 60) return { why: 'none' };
  return { at: before.end + 1 };
}

/** One minute before the beginning of the entry that begins first after `start` (the one being edited left out), for "up to the next one". */
export function nextStart(placed: readonly PlacedEntry[], selfId: string | null, start: number | null): Joint {
  if (start === null) return { why: 'start' };
  const others = placed.filter((p) => p.entry.id !== selfId);
  const after = others.filter((p) => p.entry.open_start !== true && p.start > start).sort((a, b) => a.start - b.start)[0];
  // an entry with an open beginning ends in between: where it begins, and so where this one may end, is not known
  if (others.some((p) => p.entry.open_start === true && p.end > start && (after === undefined || p.end <= after.start))) return { why: 'open_start' };
  // the next one begins with the next minute: no span is left to end in
  return after === undefined || after.start - 1 <= start ? { why: 'none' } : { at: after.start - 1 };
}

/** The sums of one day, the engine's, in the order of the types (a type it does not list comes last). */
export function sumsOf(sums: readonly TimeSum[], day: string, book: TimeBook = FALLBACK_BOOK): TimeSum[] {
  const order = (t: string): number => {
    const i = book.types.findIndex((x) => x.name === t);
    return i < 0 ? book.types.length : i;
  };
  return sums.filter((s) => s.date === day).sort((a, b) => order(a.type) - order(b.type));
}

/** What the form of an entry holds, every text as typed. */
export interface TimeEntryForm {
  area: string;
  date: string;
  allDay: boolean;
  start: string;
  end: string;
  /** "End open" (capability `time_open_entries`): the entry has a beginning and no end; `end` is not sent. */
  open?: boolean;
  /** "Beginning open" (capability `time_open_start`): the entry has an end and no beginning; `start` is not sent. */
  openStart?: boolean;
  type: string;
  reason: string;
  title: string;
  /** Comma separated, as in the task form. */
  tags: string;
  note: string;
  /** Private study time (`time_study`), else the work time. */
  study?: boolean;
  /** The learning path, or a point of it (`<area>/<slug>#<key>`, `time_path`); empty or absent: none. */
  path?: string;
  /** The project the time belongs to (capability `time_projects`); a free token, empty or absent: none. */
  project?: string;
  /** The kind of case (capability `time_cases`). */
  caseKind?: 'sap' | 'cs';
  /** The flow of a case entry (capability `time_cases`); only with a `caseKind`. */
  caseFlow?: 'handover' | 'fts';
}

/** The event of another calendar a new entry is made from: the engine keeps both, so that it is known again. */
export interface TimeOrigin {
  source: string;
  key: string;
  date: string;
}

/** An empty form for a day (and a time, from the grid). */
export function emptyForm(area: string, date: string, start = '09:00', end = '10:00'): TimeEntryForm {
  return { area, date, allDay: false, start, end, type: 'work', reason: '', title: '', tags: '', note: '' };
}

/** The type a new entry of the private study time starts with: "Work" would say the opposite of what it is. */
export const STUDY_TYPE = 'training';

/** An empty form for a day of the private study time. */
export const emptyStudyForm = (area: string, date: string): TimeEntryForm => ({ ...emptyForm(area, date), type: STUDY_TYPE, study: true });

/** The form of an existing entry. */
export function formOf(e: TimeEntryItem): TimeEntryForm {
  return {
    area: e.area,
    date: e.date,
    allDay: e.all_day,
    // an entry of which only the end is known has no beginning to show, and none is made up when its beginning is asked for
    start: e.open_start === true ? '' : (e.start ?? '09:00'),
    // a field of a time has no 24:00: the end of the day is shown as 00:00 (and sent as 24:00 again, `entryOf`)
    end: e.end === '24:00' ? '00:00' : (e.end ?? (e.open === true ? '' : '10:00')),
    open: e.open === true,
    ...(e.open_start === true ? { openStart: true } : {}),
    type: e.type,
    reason: e.reason ?? '',
    title: e.title,
    tags: e.tags.join(', '),
    note: e.note ?? '',
    ...(isStudy(e) ? { study: true } : {}),
    ...(e.path === undefined ? {} : { path: e.path }),
    ...(e.project === undefined ? {} : { project: e.project }),
    ...(e.case_kind === undefined ? {} : { caseKind: e.case_kind }),
    ...(e.case_flow === undefined ? {} : { caseFlow: e.case_flow }),
  };
}

/** The mark of an entry that has a note, before its text; a screen reader hears words instead. */
export const NOTE_MARK = '≡';
export const hasNote = (e: Pick<TimeEntryItem, 'note'>): boolean => (e.note ?? '').trim() !== '';

/** The tags of the form's text: comma or blank separated, without `#`, each once. */
export function tagsOf(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[,\s]+/)) {
    const tag = raw.replace(/^#/, '').trim();
    if (tag !== '' && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/** The entry of a form, as `time_add` takes it. */
export function entryOf(form: TimeEntryForm): TimeEntryInput {
  const entry: TimeEntryInput = { type: form.type };
  // 00:00 as an end is the end of the day: the engine's word for it is 24:00 (its end must come after the start)
  const end = form.end === '00:00' ? '24:00' : form.end;
  if (form.allDay) entry.all_day = true;
  else if (form.openStart === true) {
    entry.end = end;
    entry.open_start = true;
  } else if (form.open === true) {
    entry.start = form.start;
    entry.open = true;
  } else {
    entry.start = form.start;
    entry.end = end;
  }
  if (form.type === 'absence' && form.reason !== '') entry.reason = form.reason;
  if (form.title.trim() !== '') entry.title = form.title.trim();
  const tags = tagsOf(form.tags);
  if (tags.length > 0) entry.tags = tags;
  if (form.note.trim() !== '') entry.note = form.note.replace(/\s+$/, '');
  if (form.path) entry.path = form.path;
  if (form.project && form.project.trim() !== '') entry.project = form.project.trim();
  if (form.caseKind) entry.case_kind = form.caseKind;
  if (form.caseKind && form.caseFlow) entry.case_flow = form.caseFlow;
  return entry;
}

/**
 * The patch of `time_set` from an entry to a form: the fields that differ; `null` takes a reason, a title, the tags, the
 * note or the learning path away. Nothing when nothing changed (no write).
 */
export function patchOf(e: TimeEntryItem, form: TimeEntryForm): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  const next = entryOf(form);
  // the time: day-long, open (a beginning, `open: true`, or an end, `open_start: true`) or a range (the edge that was
  // missing closes an open entry)
  const timed = (): void => {
    if (next.open_start === true) {
      patch['end'] = next.end;
      patch['open_start'] = true;
      return;
    }
    patch['start'] = next.start;
    if (next.open === true) patch['open'] = true;
    else patch['end'] = next.end;
  };
  if (form.allDay !== e.all_day) {
    if (form.allDay) patch['all_day'] = true;
    else timed();
  } else if (!form.allDay && (next.start !== e.start || (next.open_start === true) !== (e.open_start === true) || (next.open === true) !== (e.open === true) || (next.open !== true && next.end !== e.end))) {
    timed();
  }
  if (next.type !== e.type) patch['type'] = next.type;
  if ((next.reason ?? null) !== (e.reason ?? null)) patch['reason'] = next.reason ?? null;
  if ((next.title ?? '') !== e.title) patch['title'] = next.title ?? null;
  const tags = next.tags ?? [];
  if (tags.join('\n') !== e.tags.join('\n')) patch['tags'] = tags.length > 0 ? tags : null;
  if ((next.note ?? '') !== (e.note ?? '')) patch['note'] = next.note ?? null;
  if ((next.path ?? '') !== (e.path ?? '')) patch['path'] = next.path ?? null;
  if ((next.project ?? '') !== (e.project ?? '')) patch['project'] = next.project ?? null;
  if ((next.case_kind ?? '') !== (e.case_kind ?? '')) patch['case_kind'] = next.case_kind ?? null;
  if ((next.case_flow ?? '') !== (e.case_flow ?? '')) patch['case_flow'] = next.case_flow ?? null;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Why a picked file cannot be imported, or its document. The engine judges every entry; this is the shape only. */
export type BlocksFile = { ok: true; doc: Record<string, unknown>; days: number; entries: number } | { ok: false; why: 'too_large' | 'not_json' | 'not_blocks' };

/** Read a `time-blocks/1` file the person picked: JSON with that schema and a list of entries. */
export function readBlocksFile(text: string): BlocksFile {
  if (new TextEncoder().encode(text).length > MAX_BLOCKS_BYTES) return { ok: false, why: 'too_large' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, why: 'not_json' };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, why: 'not_blocks' };
  const doc = value as Record<string, unknown>;
  if (doc['schema'] !== BLOCKS_SCHEMA || !Array.isArray(doc['entries'])) return { ok: false, why: 'not_blocks' };
  const entries = doc['entries'] as unknown[];
  const days = new Set<string>();
  for (const e of entries) {
    if (typeof e === 'object' && e !== null && typeof (e as Record<string, unknown>)['date'] === 'string') {
      days.add((e as Record<string, unknown>)['date'] as string);
    }
  }
  if (Array.isArray(doc['days'])) for (const d of doc['days']) if (typeof d === 'string') days.add(d);
  return { ok: true, doc, days: days.size, entries: entries.length };
}

