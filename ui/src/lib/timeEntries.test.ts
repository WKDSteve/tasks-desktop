import { describe, expect, it } from 'vitest';
import type { TimeEntryItem } from './contract';
import { coverWords } from './coverWords';
import {
  coverOf,
  emptyForm,
  emptyStudyForm,
  endFollowingStart,
  entryOf,
  formOf,
  holdsOpen,
  hoursText,
  layoutEntries,
  minutesOf,
  nextStart,
  patchOf,
  previousEnd,
  readBlocksFile,
  sumsOf,
  tagsOf,
} from './timeEntries';

function item(id: string, date: string, start: string | null, end: string | null, extra: Partial<TimeEntryItem> = {}): TimeEntryItem {
  return {
    id,
    day: id.replace(/#\d+$/, ''),
    area: 'Zeit',
    date,
    all_day: start === null,
    ...(start !== null ? { start, end: end ?? undefined } : {}),
    minutes: 0,
    type: 'work',
    title: '',
    tags: [],
    edited: false,
    etag: 'sha256:0000000000000000',
    ...extra,
  } as TimeEntryItem;
}

describe('minutes and hours', () => {
  it('reads HH:MM and 24:00, nothing else', () => {
    expect(minutesOf('09:30')).toBe(570);
    expect(minutesOf('24:00')).toBe(1440);
    expect(minutesOf('9:30')).toBeNull();
    expect(minutesOf('24:01')).toBeNull();
    expect(minutesOf(undefined)).toBeNull();
    expect(hoursText(450)).toBe('7:30');
    expect(hoursText(5)).toBe('0:05');
  });
});

describe('endFollowingStart', () => {
  it('moves the end along with the beginning, the length kept', () => {
    expect(endFollowingStart('09:00', '10:30', '10:00', '00:00')).toBe('11:30');
    expect(endFollowingStart('09:00', '08:15', '10:00', '00:00')).toBe('09:15');
  });
  it('stops at the end of the day, written as the form writes it', () => {
    expect(endFollowingStart('09:00', '23:30', '10:00', '00:00')).toBe('00:00');
    expect(endFollowingStart('09:00', '23:30', '10:00', '23:59')).toBe('23:59');
    // a calendar entry that ends at midnight keeps its length
    expect(endFollowingStart('22:00', '21:00', '00:00', '00:00')).toBe('23:00');
  });
  it('puts an end that was not after the beginning after the new one', () => {
    expect(endFollowingStart('11:00', '12:00', '10:00', '00:00')).toBe('13:00');
    expect(endFollowingStart('', '08:00', '10:00', '00:00')).toBe('10:00');
    expect(endFollowingStart('', '11:00', '10:00', '23:59', 30)).toBe('11:30');
  });
  it('changes nothing while the beginning is no time or the end is empty', () => {
    expect(endFollowingStart('09:00', '', '10:00', '00:00')).toBe('10:00');
    expect(endFollowingStart('09:00', '10:00', '', '23:59')).toBe('');
  });
});

describe('layoutEntries', () => {
  const D = '2026-12-01';
  it('puts day-long entries above and timed ones in columns where they overlap', () => {
    const lay = layoutEntries(
      [
        item('Zeit/2026-12-01#1', D, null, null, { type: 'absence', reason: 'vacation' }),
        item('Zeit/2026-12-01#2', D, '09:00', '10:00'),
        item('Zeit/2026-12-01#3', D, '09:30', '11:00'),
        item('Zeit/2026-12-01#4', D, '10:00', '10:30'),
        item('Zeit/2026-12-01#5', D, '12:00', '13:00'),
        item('Zeit/2026-12-09#1', '2026-12-09', '09:00', '10:00'),
      ],
      [D],
    );
    expect(lay.allDay.get(D)?.map((e) => e.id)).toEqual(['Zeit/2026-12-01#1']);
    const placed = lay.timed.get(D) ?? [];
    expect(placed.map((p) => [p.entry.id, p.col, p.cols])).toEqual([
      ['Zeit/2026-12-01#2', 0, 2],
      ['Zeit/2026-12-01#3', 1, 2],
      ['Zeit/2026-12-01#4', 0, 2],
      ['Zeit/2026-12-01#5', 0, 1],
    ]);
    expect(lay.timed.has('2026-12-09')).toBe(false);
  });

  it('sets short entries close to one another side by side, as they are drawn one line high', () => {
    const lay = layoutEntries([item('a#1', D, '08:00', '08:10'), item('a#2', D, '08:10', '08:20'), item('a#3', D, '09:00', '09:10')], [D]);
    expect((lay.timed.get(D) ?? []).map((p) => [p.entry.id, p.col, p.cols])).toEqual([
      ['a#1', 0, 2],
      ['a#2', 1, 2],
      ['a#3', 0, 1],
    ]);
  });

  it('leaves out the types the filter does not show, and an entry without a valid time', () => {
    const lay = layoutEntries(
      [item('a#1', D, '09:00', '10:00'), item('a#2', D, '11:00', '12:00', { type: 'away' }), item('a#3', D, '13:00', '12:00')],
      [D],
      new Set(['away']),
    );
    expect(lay.timed.get(D)?.map((p) => p.entry.id)).toEqual(['a#2']);
  });
});

describe('the sums of a day', () => {
  it('in the order of the types', () => {
    const sums = sumsOf(
      [
        { date: '2026-12-01', type: 'away', minutes: 30, days: 0, count: 1 },
        { date: '2026-12-01', type: 'work', minutes: 300, days: 0, count: 4 },
        { date: '2026-12-02', type: 'work', minutes: 60, days: 0, count: 1 },
      ],
      '2026-12-01',
    );
    expect(sums.map((s) => s.type)).toEqual(['work', 'away']);
  });

  it('with those of the vault in the order of the lists of the engine', () => {
    const row = (type: string) => ({ date: '2026-12-01', type, minutes: 30, days: 0, count: 1 });
    const info = (name: string) => ({ name, label: { de: name, en: name } });
    const book = { types: [info('zumba'), info('club'), info('work')], categories: [] };
    expect(sumsOf([row('gone'), row('work'), row('club'), row('zumba')], '2026-12-01', book).map((s) => s.type)).toEqual(['zumba', 'club', 'work', 'gone']);
  });
});

describe('the form of an entry', () => {
  it('makes the entry of time_add: a reason only for an absence, tags without #', () => {
    const form = { ...emptyForm('Zeit', '2026-12-01'), title: ' Case 1 ', tags: '#sap-1, sap-1 x', reason: 'sick' };
    expect(entryOf(form)).toEqual({ type: 'work', start: '09:00', end: '10:00', title: 'Case 1', tags: ['sap-1', 'x'] });
    expect(entryOf({ ...form, type: 'absence', allDay: true })).toEqual({
      type: 'absence',
      all_day: true,
      reason: 'sick',
      title: 'Case 1',
      tags: ['sap-1', 'x'],
    });
    expect(tagsOf('  ')).toEqual([]);
  });

  it('makes the patch of time_set: only what changed, null takes a field away', () => {
    const e = item('Zeit/2026-12-01#2', '2026-12-01', '09:00', '10:00', { title: 'Case 1', tags: ['sap-1'], note: 'n' });
    const form = formOf(e);
    expect(patchOf(e, form)).toBeNull();
    expect(patchOf(e, { ...form, end: '10:30' })).toEqual({ start: '09:00', end: '10:30' });
    expect(patchOf(e, { ...form, title: '', tags: '', note: '' })).toEqual({ title: null, tags: null, note: null });
    expect(patchOf(e, { ...form, allDay: true })).toEqual({ all_day: true });
    expect(patchOf(e, { ...form, type: 'absence', reason: 'vacation' })).toEqual({ type: 'absence', reason: 'vacation' });
  });

  it('an open entry (way B): a beginning and open, no end; an end closes it, open opens a closed one', () => {
    expect(entryOf({ ...emptyForm('Zeit', '2026-12-16', '08:00', '08:15'), open: true })).toEqual({ type: 'work', start: '08:00', open: true });
    const open = item('Zeit/2026-12-16#1', '2026-12-16', '08:00', null, { all_day: false, open: true, minutes: 90 });
    const form = formOf(open);
    expect(form.open).toBe(true);
    expect(form.end).toBe('');
    expect(patchOf(open, form)).toBeNull();
    expect(patchOf(open, { ...form, end: '09:30', open: false })).toEqual({ start: '08:00', end: '09:30' });
    expect(patchOf(open, { ...form, start: '07:45' })).toEqual({ start: '07:45', open: true });
    expect(patchOf(open, { ...form, allDay: true })).toEqual({ all_day: true });
    const closed = item('Zeit/2026-12-16#2', '2026-12-16', '09:00', '10:00');
    expect(patchOf(closed, { ...formOf(closed), open: true })).toEqual({ start: '09:00', open: true });
    expect(patchOf(closed, { ...formOf(closed), end: '10:30' })).toEqual({ start: '09:00', end: '10:30' });
  });

  it('an entry with an open beginning stays open, moves by its end, and gets no beginning that nobody typed', () => {
    const e = item('Zeit/2026-12-16#1', '2026-12-16', null, '11:00', { all_day: false, open_start: true, end: '11:00' });
    const form = formOf(e);
    expect([form.allDay, form.start, form.end]).toEqual([false, '', '11:00']);
    expect(form.openStart).toBe(true);
    expect(patchOf(e, form)).toBeNull();
    // another title is written without a word about the time
    expect(patchOf(e, { ...form, title: 'Review' })).toEqual({ title: 'Review' });
    expect(patchOf(e, { ...form, end: '11:15' })).toEqual({ end: '11:15', open_start: true });
    expect(patchOf(e, { ...form, openStart: false, start: '09:00' })).toEqual({ start: '09:00', end: '11:00' });
    expect(patchOf(e, { ...form, openStart: false, start: '09:00', open: true })).toEqual({ start: '09:00', open: true });
    const closed = item('Zeit/2026-12-16#2', '2026-12-16', '09:00', '10:00');
    expect(patchOf(closed, { ...formOf(closed), openStart: true })).toEqual({ end: '10:00', open_start: true });
    // the end of the day is 24:00 for the engine
    expect(entryOf({ ...form, end: '00:00' })).toMatchObject({ end: '24:00', open_start: true });
  });

  it('lays an entry with an open beginning at its end, in the columns of the open ones by the line drawn', () => {
    const day = '2026-12-16';
    const from = (n: number, end: string) => item(`Zeit/${day}#${n}`, day, null, end, { all_day: false, open_start: true, end, minutes: 0 });
    const open = item(`Zeit/${day}#2`, day, '09:30', null, { all_day: false, open: true, minutes: 300 });
    // a line of 60 minutes: 09:00 to 10:00 for the one that ended at 10:00, beside the open one from 09:30
    const lay = layoutEntries([from(1, '10:00'), open, item(`Zeit/${day}#3`, day, '08:30', '09:15'), item(`Zeit/${day}#4`, day, '08:00', '08:50'), from(5, '00:10')], [day], undefined, 25, 60);
    expect(lay.timed.get(day)?.map((p) => [p.entry.id.slice(-1), p.start, p.end, p.col, p.cols, p.beside ?? false])).toEqual([
      ['5', 10, 10, 0, 1, false],
      ['4', 480, 530, 0, 2, true],
      ['3', 510, 555, 1, 2, true],
      ['2', 570, 870, 1, 2, false],
      ['1', 600, 600, 0, 2, false],
    ]);
  });

  it('lays an open entry out as far as the engine counted it, one line on a day it counts nothing', () => {
    const today = item('Zeit/2026-12-16#1', '2026-12-16', '08:00', null, { all_day: false, open: true, minutes: 90 });
    const gone = item('Zeit/2026-12-15#1', '2026-12-15', '16:00', null, { all_day: false, open: true, minutes: 0 });
    const lay = layoutEntries([today, gone], ['2026-12-15', '2026-12-16']);
    expect(lay.timed.get('2026-12-16')?.map((p) => [p.start, p.end])).toEqual([[480, 570]]);
    expect(lay.timed.get('2026-12-15')?.map((p) => [p.start, p.end])).toEqual([[960, 961]]);
  });

  it('puts an open entry in columns of its own, one line high, and says which ended ones stand beside it', () => {
    const day = '2026-12-16';
    const open = (n: number, start: string) => item(`Zeit/${day}#${n}`, day, start, null, { all_day: false, open: true, minutes: 300 });
    const lay = layoutEntries(
      // 08:00 runs over all the others, but is one line (60 minutes) only: 09:30 is not beside it
      [open(1, '08:00'), item(`Zeit/${day}#2`, day, '08:30', '09:15'), item(`Zeit/${day}#3`, day, '09:00', '09:20'), item(`Zeit/${day}#4`, day, '09:30', '10:00'), open(5, '08:15')],
      [day],
      undefined,
      25,
      60,
    );
    expect(lay.timed.get(day)?.map((p) => [p.entry.id.slice(-1), p.col, p.cols, p.beside ?? false])).toEqual([
      ['1', 0, 2, false],
      ['5', 1, 2, false],
      // the whole group of an entry beside it, so that its columns stay equally wide
      ['2', 0, 2, true],
      ['3', 1, 2, true],
      ['4', 0, 1, false],
    ]);
  });

  it('tells figures that grow with the clock', () => {
    expect(holdsOpen(null)).toBe(false);
    expect(holdsOpen({ totals: [{}, {}] })).toBe(false);
    expect(holdsOpen({ totals: [{}, { open: true }] })).toBe(true);
    expect(holdsOpen({ open: true })).toBe(true);
  });

  it('sends an end of 00:00 as 24:00, the end of the day the engine takes, and shows 24:00 as 00:00', () => {
    expect(entryOf({ ...emptyForm('Zeit', '2026-12-01', '23:00', '00:00') })).toMatchObject({ start: '23:00', end: '24:00' });
    const late = item('Zeit/2026-12-01#3', '2026-12-01', '23:00', '24:00');
    const form = formOf(late);
    expect(form.end).toBe('00:00');
    expect(patchOf(late, form)).toBeNull();
  });
});

describe('the form of private study time and of a learning path', () => {
  const D = '2026-12-01';
  const study = item(`Zeit/STUDY/${D}#1`, D, '18:00', '19:00', { type: 'training', path: 'pub/os#fork' });

  it('starts as further training in the study time', () => {
    expect(emptyStudyForm('Zeit', D)).toEqual({ ...emptyForm('Zeit', D), type: 'training', study: true });
  });

  it('reads the calendar from the id and keeps the path, also for an entry added anew on another day', () => {
    expect(formOf(study)).toMatchObject({ study: true, path: 'pub/os#fork' });
    expect(entryOf(formOf(study))).toMatchObject({ path: 'pub/os#fork' });
    const work = formOf(item(`Zeit/${D}#1`, D, '09:00', '10:00'));
    expect(work).not.toHaveProperty('study');
    expect(work).not.toHaveProperty('path');
    expect(entryOf({ ...work, path: '' })).not.toHaveProperty('path');
  });

  it('patches the path only when it changed, null takes it away', () => {
    const form = formOf(study);
    expect(patchOf(study, form)).toBeNull();
    expect(patchOf(study, { ...form, path: 'pub/os' })).toEqual({ path: 'pub/os' });
    expect(patchOf(study, { ...form, path: '' })).toEqual({ path: null });
  });
});

describe('readBlocksFile', () => {
  it('takes a time-blocks/1 document and counts its days and entries', () => {
    const text = JSON.stringify({
      schema: 'time-blocks/1',
      source: 'casedesk',
      days: ['2026-12-01', '2026-12-02'],
      entries: [{ date: '2026-12-01', start: '09:00', end: '10:00', type: 'work', key: 'k' }],
    });
    const read = readBlocksFile(text);
    expect(read.ok && [read.days, read.entries]).toEqual([2, 1]);
  });

  it('says why a file is none', () => {
    expect(readBlocksFile('{')).toEqual({ ok: false, why: 'not_json' });
    expect(readBlocksFile('[]')).toEqual({ ok: false, why: 'not_blocks' });
    expect(readBlocksFile(JSON.stringify({ schema: 'tasks-ops/1', entries: [] }))).toEqual({ ok: false, why: 'not_blocks' });
    expect(readBlocksFile('x'.repeat(240_001))).toEqual({ ok: false, why: 'too_large' });
  });
});

describe('the neighbours of a beginning', () => {
  const day = [
    item('Zeit/2026-11-20#1', '2026-11-20', '10:00', '10:30'),
    item('Zeit/2026-11-20#2', '2026-11-20', '12:00', '12:30'),
    item('Zeit/2026-11-20#3', '2026-11-20', '14:00', '15:00', { open: true } as Partial<TimeEntryItem>),
  ];
  const placed = layoutEntries(day, ['2026-11-20']).timed.get('2026-11-20')!;
  it('joins a minute after the entry before and ends a minute before the entry after', () => {
    expect(previousEnd(placed, null, 11 * 60)).toEqual({ at: 10 * 60 + 31 });
    expect(nextStart(placed, null, 11 * 60)).toEqual({ at: 11 * 60 + 59 });
  });
  it('has none before the first and none after the last', () => {
    expect(previousEnd(placed, null, 9 * 60)).toEqual({ why: 'none' });
    expect(nextStart(placed, null, 14 * 60 + 30)).toEqual({ why: 'none' });
    expect(nextStart(placed, null, 13 * 60)).toEqual({ at: 13 * 60 + 59 });
  });
  it('leaves the entry being edited out', () => {
    expect(previousEnd(placed, 'Zeit/2026-11-20#1', 11 * 60)).toEqual({ why: 'none' });
    // without #2 the next one after 11:00 is the third, at 14:00
    expect(nextStart(placed, 'Zeit/2026-11-20#2', 11 * 60)).toEqual({ at: 13 * 60 + 59 });
  });
  it('joins from inside an entry and from its beginning', () => {
    expect(previousEnd(placed, null, 10 * 60 + 15)).toEqual({ at: 10 * 60 + 31 });
    expect(previousEnd(placed, null, 10 * 60 + 30)).toEqual({ at: 10 * 60 + 31 });
    expect(previousEnd(placed, null, 12 * 60)).toEqual({ at: 10 * 60 + 31 });
    expect(nextStart(placed, null, 10 * 60 + 15)).toEqual({ at: 11 * 60 + 59 });
    expect(nextStart(placed, null, 12 * 60)).toEqual({ at: 13 * 60 + 59 });
  });
  it('cannot join an open entry that is the last one before the beginning', () => {
    expect(previousEnd(placed, null, 16 * 60)).toEqual({ why: 'open' });
  });
  it('joins past an open entry that began before the last known end', () => {
    const past = layoutEntries(
      [item('Zeit/2026-11-20#1', '2026-11-20', '09:00', null, { open: true } as Partial<TimeEntryItem>), item('Zeit/2026-11-20#2', '2026-11-20', '10:00', '11:00')],
      ['2026-11-20'],
    ).timed.get('2026-11-20')!;
    expect(previousEnd(past, null, 12 * 60)).toEqual({ at: 11 * 60 + 1 });
  });
  it('has nothing to run up to when the next entry begins the next minute, and no beginning at 24:00', () => {
    expect(nextStart(placed, null, 11 * 60 + 59)).toEqual({ why: 'none' });
    const late = layoutEntries([item('Zeit/2026-11-20#1', '2026-11-20', '23:00', '24:00')], ['2026-11-20']).timed.get('2026-11-20')!;
    expect(previousEnd(late, null, 23 * 60 + 30)).toEqual({ why: 'none' });
  });
  it('has no neighbour for a beginning that is not a time yet', () => {
    expect(previousEnd(placed, null, null)).toEqual({ why: 'start' });
    expect(nextStart(placed, null, null)).toEqual({ why: 'start' });
  });

  it('joins the end of an entry with an open beginning, and runs up to nothing across one', () => {
    const day = '2026-12-16';
    const known = item(`Zeit/${day}#1`, day, null, '10:00', { all_day: false, open_start: true, end: '10:00', minutes: 0 });
    const next = item(`Zeit/${day}#2`, day, '11:00', '12:00');
    const placed = layoutEntries([known, next], [day]).timed.get(day)!;
    expect(previousEnd(placed, null, 630)).toEqual({ at: 601 });
    // from 09:00: the one that ended at 10:00 began nobody knows when
    expect(nextStart(placed, null, 540)).toEqual({ why: 'open_start' });
    expect(nextStart(placed, null, 630)).toEqual({ at: 659 });
  });
});

describe('what of an entry does not count (coverOf)', () => {
  const D = '2026-12-01';
  const hand = item('Zeit/2026-12-01#1', D, '09:00', '12:00', { minutes: 180, counted: 180, title: 'Review' });
  const imp = (extra: Partial<TimeEntryItem>): TimeEntryItem =>
    item('Zeit/2026-12-01#2', D, '10:00', '11:00', { minutes: 60, source: 'casedesk', key: 'k1', ...extra });

  it('is null when every minute counts, for a day-long entry and without the engine saying', () => {
    expect(coverOf(hand, [hand])).toBeNull();
    expect(coverOf(item('Zeit/2026-12-01#3', D, null, null, { type: 'absence' }), [hand])).toBeNull();
    expect(coverOf(imp({}), [hand])).toBeNull();
  });

  it('names the hand-made entry over a covered import, as the engine marked it', () => {
    const e = imp({ counted: 0, covered: true });
    expect(coverOf(e, [hand, e])).toEqual({ covered: true, counted: 0, by: [hand] });
  });

  it('takes the word of the engine, not the overlap: an import over a hand entry it does not cover is not covered', () => {
    expect(coverOf(imp({ counted: 60 }), [hand])).toBeNull();
  });

  it('never names an entry of the other calendar: study time takes nothing from work time', () => {
    const date = '2026-12-01';
    const e = item(`Zeit/${date}#1`, date, '10:00', '11:00', { minutes: 60, counted: 30, source: 'x' });
    const hand = { minutes: 60, counted: 60 };
    expect(coverOf(e, [e, item(`Zeit/${date}#2`, date, '10:30', '11:30', hand)])?.by).toHaveLength(1);
    expect(coverOf(e, [e, item(`Zeit/STUDY/${date}#1`, date, '10:30', '11:30', hand)])?.by).toHaveLength(0);
  });

  it('says how much of a partly covered entry counts', () => {
    const e = item('Zeit/2026-12-01#2', D, '11:00', '13:00', { minutes: 120, counted: 60, source: 'casedesk' });
    expect(coverOf(e, [hand, e])).toEqual({ covered: false, counted: 60, by: [hand] });
  });

  it('names hand-made ones first, leaves out covered ones, notes, other days and entries apart from it', () => {
    const e = imp({ counted: 0, covered: true });
    const other = item('Zeit/2026-12-01#4', D, '09:30', '10:30', { minutes: 60, counted: 30, source: 'outlook' });
    const alsoCovered = item('Zeit/2026-12-01#5', D, '10:00', '11:00', { minutes: 60, counted: 0, covered: true, source: 'x' });
    const note = item('Zeit/2026-12-01#6', D, '10:00', '11:00', { minutes: 60, counted: 60, type: 'note' });
    const later = item('Zeit/2026-12-01#7', D, '11:00', '12:00', { minutes: 60, counted: 60 });
    const elsewhere = item('Zeit/2026-12-02#1', '2026-12-02', '10:00', '11:00', { minutes: 60, counted: 60 });
    expect(coverOf(e, [other, alsoCovered, note, later, elsewhere, e, hand])?.by).toEqual([hand, other]);
  });

  it('names only what can take minutes from it', () => {
    // a hand-made entry: an import over it takes nothing, nor does another type, nor one of its kind that comes after it
    const e = item('Zeit/2026-12-01#2', D, '10:00', '12:00', { minutes: 120, counted: 60 });
    const imported = imp({ id: 'Zeit/2026-12-01#3', counted: 60 });
    const away = item('Zeit/2026-12-01#4', D, '10:00', '11:00', { minutes: 60, counted: 60, type: 'away' });
    const after = item('Zeit/2026-12-01#5', D, '10:00', '11:00', { minutes: 60, counted: 60 });
    // work time is one group: a customer call before it takes minutes from it
    const call = item('Zeit/2026-12-01#1', D, '10:00', '11:00', { minutes: 60, counted: 60, type: 'customer_call' });
    expect(coverOf(e, [imported, away, after, call, e])?.by).toEqual([call]);
  });

  it('names a short break, which counts as work time, and no lunch break', () => {
    const e = item('Zeit/2026-12-01#3', D, '10:00', '12:00', { minutes: 120, counted: 60 });
    const pause = item('Zeit/2026-12-01#1', D, '10:00', '10:30', { minutes: 30, counted: 30, type: 'break' });
    const lunch = item('Zeit/2026-12-01#2', D, '10:00', '10:30', { minutes: 30, counted: 30, type: 'lunch_break' });
    expect(coverOf(e, [pause, lunch, e])?.by).toEqual([pause]);
  });

  it('names a hand-made call over an import, whatever its type', () => {
    const e = imp({ counted: 0, covered: true, type: 'travel' });
    const call = item('Zeit/2026-12-01#1', D, '10:00', '11:00', { minutes: 60, counted: 60, type: 'online_meeting' });
    expect(coverOf(e, [call, e])?.by).toEqual([call]);
  });

  it('finds the open entry still running over it', () => {
    const open = item('Zeit/2026-12-01#1', D, '09:30', undefined as unknown as null, { minutes: 120, counted: 120, open: true });
    const e = imp({ counted: 0, covered: true });
    expect(coverOf(e, [open, e])?.by).toEqual([open]);
  });
});

describe('the words of what does not count (coverWords)', () => {
  const D = '2026-12-01';
  const hand = item('Zeit/2026-12-01#1', D, '09:00', '12:00', { minutes: 180, counted: 180, title: 'Review' });
  const say = (key: string, params: Record<string, string> = {}): string => `${key}${JSON.stringify(params)}`;
  const nameOf = (x: TimeEntryItem): string => `<${x.type}>`;

  it('is empty when all of it counts', () => {
    expect(coverWords(hand, [hand], say, nameOf)).toBe('');
  });

  it('names what covers it, by its times and title or the name of its type', () => {
    const e = item('Zeit/2026-12-01#2', D, '10:00', '11:00', { minutes: 60, counted: 0, covered: true, source: 'x' });
    expect(coverWords(e, [hand, e], say, nameOf)).toBe('time.covered.by{"by":"09:00–12:00 Review"}');
    const untitled = { ...hand, title: '' };
    expect(coverWords(e, [untitled, e], say, nameOf)).toBe('time.covered.by{"by":"09:00–12:00 <work>"}');
    expect(coverWords(e, [e], say, nameOf)).toBe('time.covered{}');
  });

  it('says how much of a partly covered one counts', () => {
    const e = item('Zeit/2026-12-01#2', D, '11:00', '13:00', { minutes: 120, counted: 60, source: 'x' });
    expect(coverWords(e, [hand, e], say, nameOf)).toBe('time.counted.part_by{"counted":"1:00","minutes":"2:00","by":"09:00–12:00 Review"}');
    expect(coverWords(e, [e], say, nameOf)).toBe('time.counted.part{"counted":"1:00","minutes":"2:00"}');
  });
});

describe('the worklog fields project and case', () => {
  const item = (over: Partial<TimeEntryItem> = {}): TimeEntryItem =>
    ({ id: 'Zeit/2026-12-30#1', area: 'Zeit', date: '2026-12-30', all_day: false, start: '09:00', end: '10:00', minutes: 60, type: 'work', title: '', tags: [], edited: false, etag: 'sha256:x', ...over }) as TimeEntryItem;

  it('sends project (trimmed) and the case fields, case_flow only with a case_kind', () => {
    const base = emptyForm('Zeit', '2026-12-30');
    expect(entryOf({ ...base, project: ' XDU ', caseKind: 'sap', caseFlow: 'handover' })).toMatchObject({ project: 'XDU', case_kind: 'sap', case_flow: 'handover' });
    expect(entryOf({ ...base, caseFlow: 'fts' }).case_flow).toBeUndefined();
    expect(entryOf(base).project).toBeUndefined();
  });

  it('reads the fields back into the form, absent ones as undefined', () => {
    const f = formOf(item({ project: 'XDU', case_kind: 'cs', case_flow: 'fts' }));
    expect([f.project, f.caseKind, f.caseFlow]).toEqual(['XDU', 'cs', 'fts']);
    const g = formOf(item());
    expect([g.project, g.caseKind, g.caseFlow]).toEqual([undefined, undefined, undefined]);
  });

  it('patches a changed field and clears one taken away', () => {
    const e = item({ project: 'XDU', case_kind: 'sap' });
    expect(patchOf(e, formOf(e))).toBeNull();
    expect(patchOf(e, { ...formOf(e), project: 'ABC' })).toEqual({ project: 'ABC' });
    expect(patchOf(e, { ...formOf(e), project: undefined })).toEqual({ project: null });
    expect(patchOf(e, { ...formOf(e), caseKind: undefined })).toEqual({ case_kind: null });
  });
});
