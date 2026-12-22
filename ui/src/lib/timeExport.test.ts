import { describe, expect, it } from 'vitest';
import { CALENDARS, NEW_TARGET, calendarQuery, newTarget, parseTimeExport, targetProblem } from './timeExport';

const GOOD = { ...NEW_TARGET, folder: 'C:\\Export' };

describe('the state of the calendar file', () => {
  it('is read from the answer of the hub, and nothing else is one', () => {
    const doc = {
      kind: 'hub.time_export',
      target: { folder: '/home/me/out', file: 'w.ics', back: 1, ahead: 2, titles: 'full', auto: true },
      last: { at: '2026-03-02T08:00:00Z', error: null, written: { count: 3, open: 1, truncated: false, unchanged: true } },
    };
    expect(parseTimeExport(doc)).toEqual({
      target: doc.target,
      last: { at: '2026-03-02T08:00:00Z', error: null, count: 3, open: 1, truncated: false },
      chosen: [],
    });
    expect(parseTimeExport({ kind: 'hub.time_export', target: null, last: null })).toEqual({ target: null, last: null, chosen: [] });
    // a word this page does not know is no calendar
    const more = { kind: 'hub.time_export', target: null, last: null, chosen: ['study', 'work', 'later'] };
    expect(parseTimeExport(more)?.chosen).toEqual(['work', 'study']);
    for (const other of [null, 'x', {}, { kind: 'hub.calendars' }]) expect(parseTimeExport(other)).toBeNull();
  });

  it('shows no titles when the word of the hub is unknown', () => {
    const doc = { kind: 'hub.time_export', target: { ...GOOD, titles: 'later' }, last: null };
    expect(parseTimeExport(doc)?.target?.titles).toBe('busy');
  });
});

describe('a target', () => {
  it('starts with busy titles and does not follow the entries', () => {
    expect(NEW_TARGET).toMatchObject({ titles: 'busy', auto: false, back: 30, ahead: 90 });
  });

  it('has a file name of its own for every calendar, that of the work time as before', () => {
    expect(newTarget('work')).toEqual(NEW_TARGET);
    expect(new Set(CALENDARS.map((c) => newTarget(c).file)).size).toBe(CALENDARS.length);
    for (const c of CALENDARS) expect(newTarget(c)).toMatchObject({ titles: 'busy', auto: false });
    expect(CALENDARS.map(calendarQuery)).toEqual(['', '?calendar=tasks', '?calendar=meetings', '?calendar=study']);
  });

  it('names the first field that is wrong', () => {
    expect(targetProblem(GOOD)).toBeNull();
    expect(targetProblem({ ...GOOD, folder: '\\\\nas\\share' })).toBeNull();
    for (const folder of ['', 'Export', 'C:Export', '../out']) expect(targetProblem({ ...GOOD, folder })).toBe('folder');
    for (const file of ['', '.ics', 'a.txt', 'a/b.ics', 'a:b.ics', ' a.ics']) expect(targetProblem({ ...GOOD, file })).toBe('file');
    for (const back of [-1, 1.5, Number.NaN, 400]) expect(targetProblem({ ...GOOD, back })).toBe('back');
    expect(targetProblem({ ...GOOD, back: 199, ahead: 200 })).toBeNull();
    expect(targetProblem({ ...GOOD, back: 200, ahead: 200 })).toBe('ahead');
  });
});
