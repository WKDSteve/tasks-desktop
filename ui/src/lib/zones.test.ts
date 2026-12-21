// What the page reads onto a meeting of the engine: a meeting of another zone in this machine's time, with its own time
// beside it. The reckoning itself (summer time, skipped and repeated times) is tested in the kit (`appkit-ui/zones`).
// The machine's zone is given (`local`), so the tests do not depend on where they run.

import { describe, expect, it, vi } from 'vitest';
import type { MeetingEntry } from './contract';
import { localized, originalTime } from './zones';

const NY = 'America/New_York';
const VIE = 'Europe/Vienna';

const meeting = (fields: Partial<MeetingEntry>): MeetingEntry =>
  ({ id: 'a/m', area: 'a', slug: 'm', title: 'M', tasks: [], tags: [], file: '', valid: true, problems: [], ...fields }) as MeetingEntry;

describe('a meeting as this machine sees it', () => {
  it('moves a meeting of another zone and keeps its own time beside it', () => {
    const m = localized(meeting({ date: '2026-03-16', time: '08:00', starts_at: '2026-03-16T08:00', ends_at: '2026-03-16T09:00', tz: NY }), VIE);
    expect(m.starts_at).toBe('2026-03-16T13:00');
    expect(m.ends_at).toBe('2026-03-16T14:00');
    expect(m.date).toBe('2026-03-16');
    expect(m.time).toBe('13:00');
    expect(originalTime(m)).toBe('08:00 New York');
    // once is enough: a second pass changes nothing
    expect(localized(m, VIE)).toBe(m);
  });
  it('leaves the own zone, an all-day meeting and one without a zone alone', () => {
    const own = meeting({ date: '2026-03-16', time: '08:00', starts_at: '2026-03-16T08:00', tz: VIE });
    expect(localized(own, VIE)).toBe(own);
    const allDay = meeting({ date: '2026-03-16', all_day: true, starts_at: '2026-03-16', tz: NY });
    expect(localized(allDay, VIE)).toBe(allDay);
    const plain = meeting({ date: '2026-03-16', time: '08:00', starts_at: '2026-03-16T08:00' });
    expect(localized(plain, VIE)).toBe(plain);
    expect(originalTime(plain)).toBe('');
  });
});

describe('the cost of the reckoning', () => {
  it('makes one formatter per zone, not one per meeting', () => {
    const made = vi.spyOn(Intl, 'DateTimeFormat');
    try {
      for (let i = 0; i < 200; i += 1) {
        localized(meeting({ id: `a/m${i}`, date: '2026-03-16', time: '08:00', starts_at: '2026-03-16T08:00', ends_at: '2026-03-16T09:00', tz: 'Asia/Kathmandu' }), 'Pacific/Auckland');
      }
      expect(made.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      made.mockRestore();
    }
  });
});
