// A system notice on this PC for a reminder that has come due, while the page is open (the Notification API: the
// system plays its own sound and shows its popup). It is the page's own channel and does not replace the hub's Web
// Push to a phone: nothing leaves the PC, so the class of an area does not matter here (the hub holds that for what
// goes to a device). The page decides nothing about the rules of a task: it reads the day and time of the reminder
// the engine stored (`remind`, `remind_at`) and says each one once.

import type { ReminderRow } from './reminders';

/** What the browser says about the permission to show notices. */
export type NoticePermission = 'granted' | 'denied' | 'default' | 'unsupported';

/** The way to the system: left out of the environment where there is none (the page is then silent about it). */
export interface Notifier {
  permission(): NoticePermission;
  /** Ask for the permission; only inside a click of the person (the browser refuses otherwise). */
  request(): Promise<NoticePermission>;
  /** Show one notice. `tag` replaces an earlier notice of the same tag; `onclick` is called when it is clicked. */
  show(title: string, body: string, tag: string, onclick: () => void): void;
}

/** One notice to show: what, and the keys of the reminders it tells (kept so none is told twice). */
export interface Notice {
  tag: string;
  kind: 'at' | 'day';
  /** The titles it tells, in the order of the list (at most [`TITLES`] are named in the text). */
  titles: string[];
  keys: string[];
}

/** From this time on the reminders of a day without a time are told, in one notice (the hub's collective notice too). */
export const DAY_FROM = '08:00';
/** The most titles the text of a notice names (the rest is counted). */
export const TITLES = 3;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** `HH:MM` of a moment in the local time of the reader. */
export function localTime(now: Date): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

/** The key under which a reminder is remembered as told: the day it is told on, its id and its time. */
export function noticeKey(today: string, row: Pick<ReminderRow, 'id' | 'at'>): string {
  return `${today}|${row.id}|${row.at ?? ''}`;
}

/**
 * What is to be told now. A reminder with a time that is today and has come (late is still told, until the end of
 * the day) is told on its own. Every other reminder that is due (a day without a time, or a day that has passed) is
 * told in one notice from [`DAY_FROM`] on; a day later the ones still due are told again, as the hub does. What `told`
 * holds is left out. A `told` of another day is of no use: the key carries the day.
 */
export function noticesDue(rows: readonly ReminderRow[], now: Date, today: string, told: ReadonlySet<string>): Notice[] {
  const time = localTime(now);
  const own: Notice[] = [];
  const day: ReminderRow[] = [];
  for (const row of rows) {
    if (!row.due || told.has(noticeKey(today, row))) continue;
    if (row.day === today && row.at !== undefined && TIME.test(row.at)) {
      if (row.at <= time) own.push({ tag: `at|${row.id}`, kind: 'at', titles: [row.title], keys: [noticeKey(today, row)] });
    } else if (time >= DAY_FROM) {
      day.push(row);
    }
  }
  if (day.length === 0) return own;
  return [...own, { tag: `day|${today}`, kind: 'day', titles: day.map((r) => r.title), keys: day.map((r) => noticeKey(today, r)) }];
}

/** The titles that are named in a notice, and how many more are only counted. */
export function namedTitles(notice: Notice): { named: string[]; more: number } {
  return { named: notice.titles.slice(0, TITLES), more: Math.max(0, notice.titles.length - TITLES) };
}

/** What has been told today, as the prefs keep it. A text that is no such record is nothing told. */
export function parseTold(text: string | null, today: string): Set<string> {
  if (!text) return new Set();
  try {
    const doc: unknown = JSON.parse(text);
    if (typeof doc !== 'object' || doc === null) return new Set();
    const { day, keys } = doc as { day?: unknown; keys?: unknown };
    if (day !== today || !Array.isArray(keys)) return new Set();
    return new Set(keys.filter((k): k is string => typeof k === 'string'));
  } catch {
    return new Set();
  }
}

/** The record of what has been told today (older days are dropped: the key carries the day). */
export function stringifyTold(today: string, told: ReadonlySet<string>): string {
  return JSON.stringify({ day: today, keys: [...told].sort() });
}

/** The notifier of a browser, or none where there is no Notification API. */
export function browserNotifier(win: Pick<Window, 'focus'> & { Notification?: typeof Notification }): Notifier | undefined {
  const N = win.Notification;
  if (!N) return undefined;
  const permission = (): NoticePermission => (N.permission === 'granted' || N.permission === 'denied' ? N.permission : 'default');
  return {
    permission,
    async request() {
      try {
        const answer = await N.requestPermission();
        return answer === 'granted' || answer === 'denied' ? answer : 'default';
      } catch {
        return permission();
      }
    },
    show(title, body, tag, onclick) {
      try {
        const notice = new N(title, { body, tag });
        notice.onclick = () => {
          win.focus();
          onclick();
          notice.close();
        };
      } catch {
        // A browser that refuses a notice (a phone browser wants a service worker): nothing to show, nothing to break.
      }
    },
  };
}
