// How a date of a task is shown (Options > Appearance > Dates): as the vault writes it (2026-12-04), as day, month and
// year (04.12.2026) or relative to today (in 2 days). Only the text shown: the fields, the files, the exports and the
// hints keep the date as it is written, and the engine decides what is due or late (WEB-13).
import type { Lang } from './i18n';

export const DATE_FORMATS = ['iso', 'dmy', 'relative'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

/** The kept choice: one of `DATE_FORMATS`, else ISO (as the page comes). */
export function parseDateFormat(text: string | null): DateFormat {
  return (DATE_FORMATS as readonly (string | null)[]).includes(text) ? (text as DateFormat) : 'iso';
}

/** A date at the start of a text (`2026-12-04`, also `2026-12-04 09:00`), and the rest after it. */
const DAY = /^(\d{4})-(\d{2})-(\d{2})(.*)$/s;
const MS_PER_DAY = 86_400_000;

function dayNumber(year: string, month: string, day: string): number {
  return Date.UTC(Number(year), Number(month) - 1, Number(day)) / MS_PER_DAY;
}

/**
 * `text` with its date as `format` says; the rest of the text (a time) stays. A text that does not start with a date is
 * returned as it is, and so is a date that is none (2026-02-31).
 */
export function showDate(text: string, format: DateFormat, lang: Lang, today: string): string {
  const m = DAY.exec(text);
  if (!m || format === 'iso') return text;
  const [, year, month, day, rest] = m as unknown as [string, string, string, string, string];
  const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (at.getUTCMonth() !== Number(month) - 1 || at.getUTCDate() !== Number(day)) return text;
  if (format === 'dmy') return `${day}.${month}.${year}${rest}`;
  const now = DAY.exec(today);
  if (!now) return text;
  const days = dayNumber(year, month, day) - dayNumber(now[1]!, now[2]!, now[3]!);
  const words = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const size = Math.abs(days);
  const months = Math.round(days / 30);
  // From 11 months on a date is said in years: 335 days are "next year", not "in 11 months".
  const relative =
    size < 45
      ? words.format(days, 'day')
      : Math.abs(months) < 11
        ? words.format(months, 'month')
        : words.format(Math.round(days / 365) || Math.sign(days), 'year');
  return relative + rest;
}
