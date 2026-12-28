import { describe, expect, it } from 'vitest';
import type { TimeEntryItem } from './contract';
import { dayTimes, sumTimes } from './netTime';
import { FALLBACK_BOOK } from './timeTypes';

const hm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const entry = (type: string, from: number, to: number, over: Partial<TimeEntryItem> = {}, date = '2026-12-28'): TimeEntryItem =>
  ({ id: `${date}-${type}-${from}`, date, type, all_day: false, start: hm(from), end: hm(to), minutes: to - from, ...over }) as TimeEntryItem;
const one = (items: TimeEntryItem[]) => dayTimes(items, FALLBACK_BOOK).get('2026-12-28');

describe('the whole and the net time of a day', () => {
  it('takes a lunch break within the work off: 8:25 less 0:40 is 7:45', () => {
    expect(one([entry('work', 540, 1045), entry('lunch_break', 720, 760)])).toEqual({ whole: 505, net: 465 });
  });

  it('takes nothing off work entered around the lunch, and counts the lunch as entered', () => {
    expect(one([entry('work', 540, 720), entry('lunch_break', 720, 750), entry('work', 750, 1020)])).toEqual({ whole: 480, net: 450 });
  });

  it('counts short breaks and paid absences as paid, unpaid time not', () => {
    expect(one([entry('work', 540, 600), entry('break', 600, 615), entry('paid_absence', 615, 735), entry('unpaid', 735, 795)])).toEqual({
      whole: 255,
      net: 195,
    });
  });

  it('counts what lies over each other once, several breaks each', () => {
    expect(
      one([entry('work', 540, 1020), entry('internal_call', 600, 660), entry('lunch_break', 720, 750), entry('lunch_break', 735, 765), entry('lunch_break', 900, 915)]),
    ).toEqual({ whole: 480, net: 420 });
  });

  it('leaves out day-long, covered and end-only entries, notes and time away', () => {
    expect(
      one([
        entry('pto', 0, 0, { all_day: true, start: undefined, end: undefined }),
        entry('work', 540, 600, { covered: true }),
        entry('work', 0, 700, { start: undefined, open_start: true, minutes: 0 }),
        entry('note', 600, 660),
        entry('away', 600, 660),
      ]),
    ).toBeUndefined();
  });

  it('counts an open entry as far as the engine gave its minutes', () => {
    expect(one([entry('work', 540, 600, { open: true, end: undefined })])).toEqual({ whole: 60, net: 60 });
  });

  it('adds the days of a week up', () => {
    const days = dayTimes(
      [entry('work', 540, 1020), entry('lunch_break', 720, 750), entry('work', 540, 780, {}, '2026-12-29')],
      FALLBACK_BOOK,
    );
    expect(sumTimes(days.values())).toEqual({ whole: 720, net: 690 });
  });
});
