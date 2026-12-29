// The hour grid of the calendar (concept 7.3, decision F9: week and day alike) and the meetings in the month: only
// layout. Where a meeting stands, which ones overlap, what a drag makes of it (the `meeting_set` patch). Whether a
// meeting or a write is valid stays the engine's word: the grid draws a meeting of another zone in this machine's time
// (`zones.localized`, the calendar hands it so) and a drag writes the time back in the meeting's own zone.

import { addDays, parseDate } from './calendar';
import type { MeetingEntry } from './contract';
import { drawnEnd, MIN_DRAWN } from './timeEntries';
import { wallMinutes, zoneWall } from 'appkit-ui/zones';

/** The minutes of a day the grid shows without scrolling: 07:00 to 20:00 (it scrolls over the whole day). */
export const VISIBLE_FROM = 7 * 60;
export const VISIBLE_TO = 20 * 60;
/** A row of the grid is half an hour; a drag snaps to a quarter. */
export const SLOT_MIN = 30;
export const SNAP_MIN = 15;
export const DAY_MIN = 24 * 60;
/** The shortest meeting a drag makes. */
export const MIN_LENGTH = 15;
/** A meeting without an end is drawn this long. */
export const DEFAULT_LENGTH = 30;

/** One meeting as a block of a day: minutes of that day, and its place beside the overlapping ones. */
export interface Block {
  meeting: MeetingEntry;
  day: string;
  /** Minutes of the day (0..1440) of the part of the meeting on this day. */
  start: number;
  end: number;
  /**
   * The meeting leaves this day (over midnight): `start`/`end` are cut to the day, not its own beginning and length.
   * Such a block is not moved in the grid: a move would write the cut time (`movePatch`) and lose the real one.
   */
  clipped: boolean;
  /** The column among the overlapping blocks, and how many columns that cluster has. */
  col: number;
  cols: number;
  /** Overlaps another meeting that is not cancelled. */
  conflict: boolean;
}

const dayOf = (at: string): string => at.slice(0, 10);

/** The days an all-day meeting covers (`date` to the day of `ends_at`), at most 31. */
export function allDayDays(m: Pick<MeetingEntry, 'date' | 'ends_at' | 'starts_at'>): string[] {
  const first = dayOf(m.starts_at ?? String(m.date ?? ''));
  if (!parseDate(first)) return [];
  const last = m.ends_at ? dayOf(m.ends_at) : first;
  const out: string[] = [];
  for (let d = first; d <= last && out.length < 31; d = addDays(d, 1)) out.push(d);
  return out.length > 0 ? out : [first];
}

/**
 * The part of a timed meeting on `day` in minutes of that day, or null when it is all day or not on the day. `clipped`
 * says the meeting begins before the day or ends after it.
 */
export function spanOn(m: Pick<MeetingEntry, 'starts_at' | 'ends_at' | 'all_day'>, day: string): { start: number; end: number; clipped: boolean } | null {
  if (m.all_day || !m.starts_at || m.starts_at.length < 16) return null;
  const begin = wallMinutes(m.starts_at);
  const dayStart = wallMinutes(day);
  if (Number.isNaN(begin) || Number.isNaN(dayStart)) return null;
  const finish = m.ends_at && m.ends_at.length >= 16 ? wallMinutes(m.ends_at) : Number.NaN;
  const endAt = !Number.isNaN(finish) && finish > begin ? finish : begin + DEFAULT_LENGTH;
  const start = Math.max(begin - dayStart, 0);
  const end = Math.min(endAt - dayStart, DAY_MIN);
  const clipped = begin - dayStart < 0 || endAt - dayStart > DAY_MIN;
  return end > start ? { start, end, clipped } : null;
}

/** Put overlapping blocks side by side (as drawn, see `MIN_DRAWN`): the column of each and the number of columns of its cluster. */
export function layoutColumns(blocks: Block[], least = MIN_DRAWN): Block[] {
  const sorted = blocks.toSorted((a, b) => a.start - b.start || b.end - a.end || a.meeting.id.localeCompare(b.meeting.id));
  let cluster: Block[] = [];
  let clusterEnd = -1;
  let columnEnds: number[] = [];
  const close = (): void => {
    for (const b of cluster) b.cols = columnEnds.length;
    cluster = [];
    columnEnds = [];
    clusterEnd = -1;
  };
  // by the span drawn, not the time: a short block is drawn longer than it lasts (`MIN_DRAWN`)
  for (const block of sorted) {
    const end = drawnEnd(block.start, block.end, least);
    if (cluster.length > 0 && block.start >= clusterEnd) close();
    let col = columnEnds.findIndex((e) => e <= block.start);
    if (col < 0) {
      col = columnEnds.length;
      columnEnds.push(end);
    } else columnEnds[col] = end;
    block.col = col;
    cluster.push(block);
    clusterEnd = Math.max(clusterEnd, end);
  }
  close();
  // A conflict: two meetings that are not cancelled share some time, and neither says `overlap: ok`.
  const live = sorted.filter((b) => countsForConflict(b.meeting));
  for (const block of sorted) {
    block.conflict = countsForConflict(block.meeting) && live.some((o) => o !== block && o.start < block.end && block.start < o.end);
  }
  return sorted;
}

/** Whether a meeting takes part in conflicts: not cancelled, and not `overlap: ok` (it may share its time). */
export function countsForConflict(m: Pick<MeetingEntry, 'status' | 'overlap'>): boolean {
  return m.status !== 'cancelled' && m.overlap !== 'ok';
}

/** `45m`, `2h`, `1h30m` in minutes (the words `durationText` writes and the engine takes), or NaN. */
export function durationMinutes(text: string): number {
  const m = /^\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*$/.exec(text);
  if (!m || (m[1] === undefined && m[2] === undefined)) return Number.NaN;
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}

/**
 * The meetings a new one would share its time with (concept 7.3, `meeting-overlap`): `meetings` as this machine sees
 * them (`localized`), the new one from `start` to `end` (wall times of this machine, `YYYY-MM-DDTHH:MM`). A cancelled
 * or done meeting, one with `overlap: ok`, a series template and an all-day one are no conflict. The engine says the same in
 * `check` once the file is written; this only shows it before.
 */
export function conflictsWith(meetings: readonly MeetingEntry[], start: string, end: string): MeetingEntry[] {
  const a = wallMinutes(start);
  const b = wallMinutes(end);
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return [];
  return meetings.filter((m) => {
    // as `meeting-overlap` of the engine: only a planned meeting, not one that is done
    if (!countsForConflict(m) || m.status === 'done' || m.all_day || m.repeat || !m.starts_at || m.starts_at.length < 16) return false;
    const s = wallMinutes(m.starts_at);
    const e = m.ends_at && m.ends_at.length >= 16 ? wallMinutes(m.ends_at) : s + DEFAULT_LENGTH;
    return s < b && a < e;
  });
}

/** The timed blocks of `days`, by day, each day laid out. */
export function blocksByDay(meetings: readonly MeetingEntry[], days: readonly string[], least = MIN_DRAWN): Map<string, Block[]> {
  const out = new Map<string, Block[]>();
  for (const day of days) {
    const here: Block[] = [];
    for (const meeting of meetings) {
      const span = spanOn(meeting, day);
      if (span) here.push({ meeting, day, ...span, col: 0, cols: 1, conflict: false });
    }
    out.set(day, layoutColumns(here, least));
  }
  return out;
}

/** The all-day meetings on each of `days`. */
export function allDayByDay(meetings: readonly MeetingEntry[], days: readonly string[]): Map<string, MeetingEntry[]> {
  const out = new Map<string, MeetingEntry[]>(days.map((d) => [d, []]));
  for (const m of meetings) {
    if (!m.all_day) continue;
    for (const day of allDayDays(m)) out.get(day)?.push(m);
  }
  for (const list of out.values()) list.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return out;
}

/** The meetings that touch each of `days` (all day first, then by beginning): the chips of the month. */
export function meetingsByDay(meetings: readonly MeetingEntry[], days: readonly string[]): Map<string, MeetingEntry[]> {
  const out = new Map<string, MeetingEntry[]>(days.map((d) => [d, []]));
  for (const m of meetings) {
    if (m.all_day) {
      for (const day of allDayDays(m)) out.get(day)?.push(m);
    } else {
      for (const day of days) if (spanOn(m, day)) out.get(day)?.push(m);
    }
  }
  const key = (m: MeetingEntry): string => (m.all_day ? '' : (m.time ?? m.starts_at?.slice(11, 16) ?? ''));
  for (const list of out.values()) list.sort((a, b) => key(a).localeCompare(key(b)) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return out;
}

/** The sign before a chip: the service or place of a meeting. `⧉` online, `⌖` a place, '' neither. */
export function placeSign(m: Pick<MeetingEntry, 'online' | 'online_service' | 'location'>): string {
  if (m.online || m.online_service) return '⧉';
  return m.location ? '⌖' : '';
}

/** What the filter keeps: a place (online, in person, or one service) and whether participants are named. */
export interface MeetingFilter {
  place: 'all' | 'online' | 'in_person' | string;
  /** `any`, `with` (at least one participant) or `without`. */
  people: 'any' | 'with' | 'without';
}
export const NO_FILTER: MeetingFilter = { place: 'all', people: 'any' };

/** The meetings the filter keeps. A service is the engine's word (`online_service`). */
export function filterMeetings(meetings: readonly MeetingEntry[], filter: MeetingFilter): MeetingEntry[] {
  return meetings.filter((m) => {
    if (filter.place === 'online' && !m.online) return false;
    if (filter.place === 'in_person' && (m.online || !m.location)) return false;
    if (filter.place !== 'all' && filter.place !== 'online' && filter.place !== 'in_person' && m.online_service !== filter.place) return false;
    const n = m.participants?.total ?? 0;
    if (filter.people === 'with' && n === 0) return false;
    if (filter.people === 'without' && n > 0) return false;
    return true;
  });
}

/** `45m`, `2h`, `1h30m`: the duration the engine takes. */
export function durationText(minutes: number): string {
  const n = Math.max(1, Math.round(minutes));
  const h = Math.floor(n / 60);
  const m = n % 60;
  return `${h > 0 ? `${h}h` : ''}${m > 0 || h === 0 ? `${m}m` : ''}`;
}

/** `HH:MM` on a 24-hour clock: the form field of a meeting takes and the grid axis shows exactly this, in every language. */
export const hhmm = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** The minute snapped to the step of the grid (`gridStep.stepOf`; a quarter hour by default). */
export const snap = (minutes: number, step = SNAP_MIN): number => Math.round(minutes / step) * step;

/** The shortest length a drag or a key leaves a block: a quarter hour, or the step of a finer grid. */
export const leastLength = (step = SNAP_MIN): number => Math.min(MIN_LENGTH, step);

/** A drag of a block: the whole block moves, or one of its edges. */
export type DragKind = 'move' | 'resize';

/**
 * Where a block stands after a drag of `delta` minutes: moved (both edges), or its end changed. A move stays in its day
 * (the drag to another column changes `day` by whole days, see `shiftedDay`), snapped to `step`, a length is at least
 * `leastLength`.
 */
export function dragged(block: Pick<Block, 'start' | 'end'>, kind: DragKind, delta: number, step = SNAP_MIN): { start: number; end: number } {
  if (kind === 'resize') return { start: block.start, end: Math.min(DAY_MIN, Math.max(block.start + leastLength(step), snap(block.end + delta, step))) };
  const length = block.end - block.start;
  const start = Math.min(DAY_MIN - length, Math.max(0, snap(block.start + delta, step)));
  return { start, end: start + length };
}

/**
 * The `meeting_set` patch that puts a meeting on `day` from `start` for `length` minutes: the date, the beginning and
 * the length as `duration` (a patch keeps one of `end` and `duration`, so `end` goes: the engine refuses both). `day`
 * and `start` are this machine's time (the grid draws in it); a meeting of a zone `tz` gets them back in its own zone,
 * so its file keeps its zone (`local`: this machine's zone, for the tests).
 */
export function movePatch(day: string, start: number, length: number, tz?: string, local?: string): Record<string, unknown> {
  const at = zoneWall(`${day}T${hhmm(start)}`, tz, local);
  return { date: at.slice(0, 10), time: at.slice(11, 16), duration: durationText(length), end: null };
}

/** The range a drag over empty time makes: both ends snapped to `step`, at least a half hour (or a step), in one day. */
export function createRange(from: number, to: number, step = SNAP_MIN): { start: number; length: number } {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  const least = Math.max(SLOT_MIN, step);
  const start = Math.min(DAY_MIN - least, Math.max(0, Math.floor(a / step) * step));
  const end = Math.min(DAY_MIN, Math.max(start + least, Math.ceil(b / step) * step));
  return { start, length: end - start };
}

/**
 * The steps of the grid a click or a drag over empty time of the day plan makes (Worktime): both ends snapped outwards to
 * `step` (a quarter hour by default), at least one step, in one day. A click (`from` = `to`) is the step it falls in;
 * with the grid of a minute, a quarter hour from that minute (a minute is no entry one means).
 */
export function quarterRange(from: number, to: number, step = SNAP_MIN): { start: number; end: number } {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  const least = Math.max(step, a === b ? MIN_LENGTH : step);
  const start = Math.min(DAY_MIN - least, Math.max(0, Math.floor(a / step) * step));
  const end = Math.min(DAY_MIN, Math.max(start + least, Math.ceil(b / step) * step));
  return { start, end };
}

/** The minutes of the day of the wall time `at` (`YYYY-MM-DDTHH:MM`) and its day. */
export function nowOnGrid(at: string): { day: string; minutes: number } {
  return { day: at.slice(0, 10), minutes: Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16)) };
}

/** How many blocks of a day overlap another one. */
export function conflictCount(blocks: readonly Block[]): number {
  return blocks.filter((b) => b.conflict).length;
}

/** The least width of a button of the page (24 px, app.css) and the gap between two entries side by side. */
const ENTRY_PITCH = 26;

/**
 * The part of a day's column that is the lane of the calendar entries, `cols` of them side by side: a third of it, and
 * in a narrow column (the week beside the rail) as much as they need so that none covers the next, up to a half.
 */
export const laneWidth = (cols: number): string => (cols < 2 ? '30%' : `min(50%, max(30%, ${cols * ENTRY_PITCH}px))`);
