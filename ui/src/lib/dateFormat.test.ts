import { describe, expect, it } from 'vitest';
import { parseDateFormat, showDate } from './dateFormat';

const TODAY = '2026-12-04';

describe('showDate', () => {
  it('keeps the date as written in ISO, and anything that is no date in every format', () => {
    expect(showDate('2026-12-04', 'iso', 'en', TODAY)).toBe('2026-12-04');
    for (const format of ['iso', 'dmy', 'relative'] as const) {
      expect(showDate('someday', format, 'en', TODAY)).toBe('someday');
      expect(showDate('2026-02-31', format, 'de', TODAY)).toBe('2026-02-31');
    }
  });

  it('writes day, month and year with dots, and keeps a time after the date', () => {
    expect(showDate('2026-12-03', 'dmy', 'en', TODAY)).toBe('03.12.2026');
    expect(showDate('2026-12-03 09:30', 'dmy', 'de', TODAY)).toBe('03.12.2026 09:30');
  });

  it('says a date relative to today, in the language of the page', () => {
    expect(showDate('2026-12-04', 'relative', 'en', TODAY)).toBe('today');
    expect(showDate('2026-12-05', 'relative', 'en', TODAY)).toBe('tomorrow');
    expect(showDate('2026-12-02', 'relative', 'en', TODAY)).toBe('2 days ago');
    expect(showDate('2026-12-02', 'relative', 'de', TODAY)).toBe('vorgestern');
    expect(showDate('2026-12-14', 'relative', 'de', TODAY)).toBe('in 10 Tagen');
    // across a month and a year the days are counted by the calendar
    expect(showDate('2027-01-03', 'relative', 'en', TODAY)).toBe('in 30 days');
    expect(showDate('2027-04-04', 'relative', 'en', TODAY)).toBe('in 4 months');
    expect(showDate('2024-12-04', 'relative', 'en', TODAY)).toBe('2 years ago');
    // close to a year is a year, not 11 or 12 months
    expect(showDate('2027-11-04', 'relative', 'en', TODAY)).toBe('next year');
    expect(showDate('2027-10-01', 'relative', 'en', TODAY)).toBe('in 10 months');
  });

  it('reads a kept choice, and anything else is ISO', () => {
    expect(parseDateFormat('relative')).toBe('relative');
    expect(parseDateFormat('long')).toBe('iso');
    expect(parseDateFormat(null)).toBe('iso');
  });
});
