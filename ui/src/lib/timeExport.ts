// The calendars of a vault as `.ics` files on the machine of the hub (`GET/POST /api/tasks/time_export?calendar=`): where
// one goes, which days, whether titles are shown, and what the last writing did. The hub judges every field again and
// writes the file; the page only sets the target and says "write".

/** The calendars the hub can give to another program, each a file and an address of its own; the first is the work time. */
export const CALENDARS = ['work', 'tasks', 'meetings', 'study'] as const;
export type TimeCalendar = (typeof CALENDARS)[number];

/** The query that names a calendar; the work time has none (a hub from before the others knows no such parameter). */
export const calendarQuery = (calendar: TimeCalendar): string => (calendar === 'work' ? '' : `?calendar=${calendar}`);

/** The calendars a document of the hub names as chosen (a file is set, an address is on). */
export const chosenOf = (value: unknown): TimeCalendar[] => (Array.isArray(value) ? CALENDARS.filter((c) => value.includes(c)) : []);

/** Where the file goes. */
export interface TimeExportTarget {
  folder: string;
  file: string;
  /** Days before and after today. */
  back: number;
  ahead: number;
  titles: 'busy' | 'full';
  /** Write again when an entry changed. */
  auto: boolean;
}

/** The last writing since the hub started. */
export interface TimeExportLast {
  /** An instant (RFC 3339). */
  at: string;
  /** Why it failed; null: it did not. */
  error: string | null;
  count: number;
  /** Entries without an end, left out. */
  open: number;
  truncated: boolean;
}

export interface TimeExportState {
  target: TimeExportTarget | null;
  last: TimeExportLast | null;
  /** All calendars of the vault a file is set for. */
  chosen: TimeCalendar[];
}

/** What the hub is told: keep a target, write its file now, or forget it. */
export type TimeExportOrder = { target: TimeExportTarget } | { write: true } | { remove: true };

/** The longest window of the engine, in days, today among them. */
const MAX_DAYS = 400;

/** What a new target starts from: busy titles, 30 days back and 90 ahead (the hub's defaults). */
export const NEW_TARGET: TimeExportTarget = { folder: '', file: 'worktime.ics', back: 30, ahead: 90, titles: 'busy', auto: false };

const FILES: Record<TimeCalendar, string> = { work: NEW_TARGET.file, tasks: 'tasks.ics', meetings: 'meetings.ics', study: 'study.ics' };

/** The same for one calendar: two never go into one file. */
export const newTarget = (calendar: TimeCalendar): TimeExportTarget => ({ ...NEW_TARGET, file: FILES[calendar] });

const record = (doc: unknown): Record<string, unknown> | null => (typeof doc === 'object' && doc !== null ? (doc as Record<string, unknown>) : null);

function targetOf(doc: unknown): TimeExportTarget | null {
  const d = record(doc);
  if (d === null) return null;
  const { folder, file, back, ahead, titles, auto } = d;
  if (typeof folder !== 'string' || typeof file !== 'string' || typeof back !== 'number' || typeof ahead !== 'number') return null;
  // a word this page does not know shows no title either
  return { folder, file, back, ahead, titles: titles === 'full' ? 'full' : 'busy', auto: auto === true };
}

function lastOf(doc: unknown): TimeExportLast | null {
  const d = record(doc);
  if (d === null || typeof d['at'] !== 'string') return null;
  const written = record(d['written']);
  const number = (value: unknown): number => (typeof value === 'number' ? value : 0);
  return {
    at: d['at'],
    error: typeof d['error'] === 'string' ? d['error'] : null,
    count: number(written?.['count']),
    open: number(written?.['open']),
    truncated: written?.['truncated'] === true,
  };
}

/** What the hub answers, or null for anything else. */
export function parseTimeExport(doc: unknown): TimeExportState | null {
  const d = record(doc);
  if (d === null || d['kind'] !== 'hub.time_export') return null;
  return { target: targetOf(d['target']), last: lastOf(d['last']), chosen: chosenOf(d['chosen']) };
}

/** What is wrong with the days before and after today, or null. */
export function windowProblem(back: number, ahead: number): 'back' | 'ahead' | null {
  const days = (n: number): boolean => Number.isInteger(n) && n >= 0 && n < MAX_DAYS;
  if (!days(back)) return 'back';
  return !days(ahead) || back + ahead + 1 > MAX_DAYS ? 'ahead' : null;
}

/** The first field the page knows to be wrong (the hub checks again), or null. */
export function targetProblem(t: TimeExportTarget): 'folder' | 'file' | 'back' | 'ahead' | null {
  if (!/^(?:[A-Za-z]:[\\/]|[\\/])/.test(t.folder)) return 'folder';
  if (!/^[^.\s\\/:*?"<>|][^\\/:*?"<>|]*\.ics$/i.test(t.file) || t.file.length > 100) return 'file';
  return windowProblem(t.back, t.ahead);
}
