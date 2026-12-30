import { describe, expect, it } from 'vitest';
import { endNow, liveEnd, lunchBreak, lunchMinutesOf, openEnd, openParts, runningAt, runningForm, spanParts } from './timeEnd';
import { emptyForm } from './timeEntries';
import { parseLunchMemory } from './lunchLength.svelte';

describe('end open, end now and a running entry (way A)', () => {
  it('end open: the beginning and a step, a quarter hour without one, at most midnight', () => {
    expect(openEnd('09:10', 15)).toBe('09:25');
    expect(openEnd('09:10', 1)).toBe('09:11');
    expect(openEnd('09:10', null)).toBe('09:25');
    expect(openEnd('23:30', 60)).toBe('00:00');
    expect(openEnd('', 15)).toBeNull();
  });

  it('a new entry runs: its end is open today, from a place of the hour grid once that time has begun', () => {
    const today = '2026-11-24';
    const form = emptyForm('Zeit', today, '10:30', '10:45');
    expect(runningForm(form, today)).toEqual({ ...form, open: true });
    expect(runningForm(form, today, `${today}T10:30`).open).toBe(true);
    expect(runningForm(form, today, `${today}T10:29`)).toEqual(form);
    for (const other of ['2026-11-23', '2026-11-25']) expect(runningForm({ ...form, date: other }, today).open).toBeUndefined();
    expect(runningForm({ ...form, allDay: true }, today).open).toBeUndefined();
  });

  it('end now: the minute of now, on the day and after the beginning only', () => {
    expect(endNow('2026-11-24', '09:10', '2026-11-24T10:37')).toBe('10:37');
    expect(endNow('2026-11-23', '09:10', '2026-11-24T10:37')).toBeNull();
    expect(endNow('2026-11-24', '10:37', '2026-11-24T10:37')).toBeNull();
    expect(endNow('2026-11-24', 'x', '2026-11-24T10:37')).toBeNull();
  });

  it('a running entry: today, begun and not ended; midnight is the end of the day', () => {
    const e = { date: '2026-11-24', all_day: false, start: '09:00', end: '09:15' };
    expect(runningAt(e, '2026-11-24T09:00')).toBe(true);
    expect(runningAt(e, '2026-11-24T09:14')).toBe(true);
    expect(runningAt(e, '2026-11-24T09:15')).toBe(false);
    expect(runningAt(e, '2026-11-25T09:05')).toBe(false);
    expect(runningAt({ ...e, end: '00:00' }, '2026-11-24T23:59')).toBe(true);
    expect(runningAt({ ...e, all_day: true }, '2026-11-24T09:05')).toBe(false);
  });

  it('an open entry (way B) runs on its day from its beginning, up to now', () => {
    const e = { date: '2026-12-16', all_day: false, start: '08:00', open: true as const };
    expect(runningAt(e, '2026-12-16T07:59')).toBe(false);
    expect(runningAt(e, '2026-12-16T08:00')).toBe(true);
    expect(runningAt(e, '2026-12-16T23:59')).toBe(true);
    expect(runningAt(e, '2026-12-17T09:00')).toBe(false);
    expect(liveEnd(e, 480, 570, '2026-12-16T09:45')).toBe(585);
    expect(liveEnd(e, 480, 570, '2026-12-16T07:30'), 'not begun: as laid out').toBe(570);
    expect(liveEnd(e, 480, 481, '2026-12-17T09:45'), 'another day: as laid out').toBe(481);
    expect(liveEnd({ date: '2026-12-16' }, 480, 540, '2026-12-16T09:45'), 'a closed entry keeps its end').toBe(540);
  });

  it('the block of an open entry says its beginning and how long it runs, no length where nothing runs', () => {
    expect(openParts(570, 607, true)).toEqual({ at: '09:30→…', length: '0:37' });
    expect(openParts(570, 607, false)).toEqual({ at: '09:30', length: '0:37' });
    expect(openParts(570, 660, false, { counted: 60, minutes: 90 })).toEqual({ at: '09:30', length: '1:00/1:30' });
    expect(openParts(570, null, true)).toEqual({ at: '09:30→…', length: '' });
  });
});

describe('the span of a block in the hour grid', () => {
  it('beginning, end and length; the end of the day is 00:00', () => {
    expect(spanParts(9 * 60, 10 * 60 + 30, true)).toEqual({ at: '09:00→10:30', length: '1:30' });
    expect(spanParts(13 * 60, 13 * 60 + 5, true)).toEqual({ at: '13:00→13:05', length: '0:05' });
    expect(spanParts(23 * 60, 24 * 60, true)).toEqual({ at: '23:00→00:00', length: '1:00' });
    // the week: the beginning and the length only
    expect(spanParts(9 * 60 + 30, 10 * 60 + 15, false)).toEqual({ at: '09:30', length: '0:45' });
  });
  it('an entry of which only a part counts: what counts and the whole, as given', () => {
    expect(spanParts(690, 780, true, { counted: 60, minutes: 90 })).toEqual({ at: '11:30→13:00', length: '1:00/1:30' });
    expect(spanParts(690, 780, false, { counted: 5, minutes: 90 })).toEqual({ at: '11:30', length: '0:05/1:30' });
  });
});

describe('a lunch break from now', () => {
  it('lasts half an hour from the minute of now, today', () => {
    expect(lunchBreak('2026-12-14T12:07')).toEqual({ date: '2026-12-14', start: '12:07', end: '12:37' });
    expect(lunchBreak('2026-12-14T00:00')).toEqual({ date: '2026-12-14', start: '00:00', end: '00:30' });
  });
  it('may end at midnight, and is not offered when it would run past it', () => {
    expect(lunchBreak('2026-12-14T23:30')).toEqual({ date: '2026-12-14', start: '23:30', end: '00:00' });
    expect(lunchBreak('2026-12-14T23:31')).toBeNull();
    expect(lunchBreak('2026-12-14T23:59')).toBeNull();
  });
});

describe('the length of a lunch break', () => {
  it('follows the length chosen, midnight too', () => {
    expect(lunchBreak('2026-12-14T12:07', 45)).toEqual({ date: '2026-12-14', start: '12:07', end: '12:52' });
    expect(lunchBreak('2026-12-14T20:00', 240)).toEqual({ date: '2026-12-14', start: '20:00', end: '00:00' });
    expect(lunchBreak('2026-12-14T20:01', 240)).toBeNull();
  });
  it('takes whole minutes from 1 to 240 only', () => {
    expect(lunchMinutesOf('1')).toBe(1);
    expect(lunchMinutesOf(' 240 ')).toBe(240);
    for (const bad of ['0', '241', '12.5', '-5', '', 'abc', '1e2']) expect(lunchMinutesOf(bad)).toBeNull();
  });
  it('reads the lengths kept per vault back, dropping damaged pairs', () => {
    expect([...parseLunchMemory(JSON.stringify([['main', 45], ['x', 0], ['y', 'a'], ['z', 12.5], 'bad']))]).toEqual([['main', 45]]);
    expect(parseLunchMemory('{')).toEqual(new Map());
    expect(parseLunchMemory(null)).toEqual(new Map());
  });
});
