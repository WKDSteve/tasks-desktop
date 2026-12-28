// The two figures of a day of work: the whole time entered and the paid net time. Both are unions of the spans of the
// day's timed entries, so entries over each other count once, and an unpaid break counts against the net only where it
// lies within paid time (a day entered around lunch has no break to take off).
//
// - paid: the types that count as work time (`counts_as_work`, the short break among them) and the paid absences (the
//   types that lower the target: PTO, vacation, paid absence);
// - unpaid: a type of the breaks that counts as no work time (the lunch break) and `unpaid`;
// - whole = paid and unpaid together, net = paid without unpaid.
//
// A day-long entry has no span and adds nothing; an entry of which only the end is known counts nothing (as the engine
// counts it); an entry none of whose minutes count (`covered`) is left out; an open entry reaches as far as the engine
// gave its minutes (up to now).

import type { TimeEntryItem } from './contract';
import { minutesOf } from './timeEntries';
import { countsAsWork, infoOf, reducesTarget, type TimeBook } from './timeTypes';

export interface DayTimes {
  /** Minutes of the day that are entered, paid or not. */
  whole: number;
  /** The paid minutes of them. */
  net: number;
}

type Span = readonly [number, number];

/** The type takes its minutes off the net time: a break that is no work time, or `unpaid`. */
export function isUnpaid(book: TimeBook, type: string): boolean {
  return type === 'unpaid' || (infoOf(book, type)?.category === 'break' && !countsAsWork(book, type));
}

/** Sorted, without overlap. */
function union(spans: readonly Span[]): Span[] {
  const out: [number, number][] = [];
  for (const [from, to] of spans.toSorted((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

const length = (spans: readonly Span[]): number => spans.reduce((n, [from, to]) => n + to - from, 0);

/** The figures of each day that has a timed entry of a paid or unpaid type. */
export function dayTimes(items: readonly TimeEntryItem[], book: TimeBook): Map<string, DayTimes> {
  const days = new Map<string, { paid: Span[]; unpaid: Span[] }>();
  for (const e of items) {
    const from = e.all_day || e.covered ? null : minutesOf(e.start);
    if (from === null || e.minutes <= 0) continue;
    const unpaid = isUnpaid(book, e.type);
    if (!unpaid && !countsAsWork(book, e.type) && !reducesTarget(book, e.type)) continue;
    const day = days.get(e.date) ?? { paid: [], unpaid: [] };
    days.set(e.date, day);
    (unpaid ? day.unpaid : day.paid).push([from, from + e.minutes]);
  }
  const out = new Map<string, DayTimes>();
  for (const [date, { paid, unpaid }] of days) {
    const whole = length(union([...paid, ...unpaid]));
    // what is not unpaid of the whole is paid: the whole without the union of the unpaid spans
    out.set(date, { whole, net: whole - length(union(unpaid)) });
  }
  return out;
}

/** The days added up. */
export function sumTimes(times: Iterable<DayTimes>): DayTimes {
  let whole = 0;
  let net = 0;
  for (const t of times) {
    whole += t.whole;
    net += t.net;
  }
  return { whole, net };
}
