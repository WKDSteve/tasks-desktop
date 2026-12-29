// The calendars of other programs as the page reads them: what the hub answers is checked field by field (a calendar
// comes from outside), only an https link is one, and what a new source has to look like. Every name is invented.
import { describe, expect, it } from 'vitest';
import type { TimeEntryItem } from './contract';
import { daysOld, foreignByDay, formOfEvent, meetingOfEvent, originOf, parseCalendarEvents, parseCalendars, parseHidden, safeLink, serializeHidden, sourceProblem, takenKeys, takeProblem } from './foreignCalendars';
import { foreignLabel } from './foreignTexts';

const entry = (more: Record<string, unknown> = {}) => ({ key: 'h-1:2026-03-02', date: '2026-03-02', start: '09:00', end: '10:30', type: 'work', title: 'Planning', ...more });
const answer = (entries: unknown[], more: Record<string, unknown> = {}) => ({
  kind: 'hub.calendar_events',
  from: '2026-03-02',
  to: '2026-03-08',
  sources: [{ id: 'a1', name: 'Outlook', kind: 'link', ok: true, error: null, read_at: '2026-03-02T08:00:00Z', blocks: { entries }, report: { messages: ['event 3: left out'] }, ...more }],
});
const eventsOf = (entries: unknown[]) => parseCalendarEvents(answer(entries))?.sources[0]?.events ?? [];

describe('the events of a window', () => {
  it('reads an event with its source, its minutes and what the engine left out', () => {
    const source = parseCalendarEvents(answer([entry({ link: 'https://teams.example.com/l/1' })]))?.sources[0];
    expect(source).toMatchObject({ id: 'a1', name: 'Outlook', error: null, readAt: '2026-03-02T08:00:00Z', messages: ['event 3: left out'] });
    expect(source?.events).toEqual([
      { id: 'a1/h-1:2026-03-02', source: 'a1', sourceName: 'Outlook', key: 'h-1:2026-03-02', date: '2026-03-02', all_day: false, start: '09:00', end: '10:30', minutes: 90, type: 'work', title: 'Planning', tags: [], link: 'https://teams.example.com/l/1' },
    ]);
  });

  it('leaves out what is no event, and keeps the others', () => {
    const good = entry({ key: 'h-2:2026-03-03', date: '2026-03-03', start: undefined, end: undefined, all_day: true, title: undefined });
    const found = eventsOf([null, 'x', [], entry({ key: 7 }), entry({ date: 'tomorrow' }), entry({ start: undefined }), good]);
    expect(found.map((e) => [e.key, e.all_day, e.title])).toEqual([['h-2:2026-03-03', true, '']]);
  });

  it('keeps a source that could not be read, without events', () => {
    expect(parseCalendarEvents(answer([], { error: 'the file is not there', blocks: null, report: null, read_at: null }))?.sources[0]).toMatchObject({ error: 'the file is not there', readAt: null, messages: [], events: [] });
  });

  it('says how old a chosen file is, and that the browser wants to be asked for it', () => {
    const [source] = parseCalendarEvents(answer([], { file_at: '2026-02-01T08:00:00Z', read_at: null, access: true }))?.sources ?? [];
    expect(source).toMatchObject({ fileAt: '2026-02-01T08:00:00Z', access: true });
    expect(daysOld('2026-02-01T08:00:00Z', Date.parse('2026-02-08T07:59:00Z'))).toBe(6);
    expect(daysOld('2026-02-01T08:00:00Z', Date.parse('2026-02-08T08:00:00Z'))).toBe(7);
    // a file dated ahead is new; no time is no age
    expect(daysOld('2026-02-09T08:00:00Z', Date.parse('2026-02-08T08:00:00Z'))).toBe(0);
    expect(daysOld('soon', 0)).toBeNull();
    expect(daysOld(null, 0)).toBeNull();
  });

  it('is null for another document', () => {
    for (const doc of [null, [], {}, { kind: 'hub.calendars' }, { kind: 'hub.calendar_events' }]) expect(parseCalendarEvents(doc)).toBeNull();
  });
});

describe('a link of an event', () => {
  it('is an https address without a user, else none', () => {
    expect(safeLink('https://zoom.example.com/j/1?pwd=a')).toBe('https://zoom.example.com/j/1?pwd=a');
    for (const bad of ['http://example.com/', 'javascript:alert(1)', ' https://example.com', 'https://', 'https://u:p@example.com/', 'https://u@example.com/', 'outlook:1', '', null, 3]) {
      expect(safeLink(bad), String(bad)).toBeNull();
    }
  });
});

describe('the sources', () => {
  it('are read as the hub names them', () => {
    const doc = { kind: 'hub.calendars', keyring: true, reader: true, sources: [{ id: 'a1', name: 'Team', kind: 'link', path: null, hint: 'calendar.example.org …abc123', read_at: null, error: 'no answer', icon: 'zoom', class: 'devices' }, { id: 'b2', name: 'Own', kind: 'file', path: '/a.ics', icon: 'https://example.com/logo.png', class: 'everyone' }, { id: 4 }] };
    expect(parseCalendars(doc)).toEqual({ keyring: true, reader: true, sources: [{ id: 'a1', name: 'Team', kind: 'link', path: null, hint: 'calendar.example.org …abc123', readAt: null, error: 'no answer', icon: 'zoom', released: true }, { id: 'b2', name: 'Own', kind: 'file', path: '/a.ics', hint: null, readAt: null, error: null, icon: 'general', released: false }] });
    expect(parseCalendars({ kind: 'hub.calendars', pick: true, reader: true, sources: [] })).toEqual({ keyring: false, reader: true, pick: true, sources: [] });
    expect(parseCalendars({ kind: 'hub.calendars' })).toBeNull();
  });

  it('need a name and the whole path of an .ics file, or an https or webcal link', () => {
    expect(sourceProblem('file', 'Outlook', 'C:\\Users\\me\\cal.ics')).toBeNull();
    expect(sourceProblem('file', 'Outlook', '"C:\\Users\\me\\my cal.ICS"')).toBeNull();
    expect(sourceProblem('file', 'Outlook', '/home/me/cal.ics')).toBeNull();
    expect(sourceProblem('file', ' ', 'C:\\cal.ics')).toBe('name');
    expect(sourceProblem('file', 'x'.repeat(61), 'C:\\cal.ics')).toBe('name');
    expect(sourceProblem('file', 'Outlook', 'cal.ics')).toBe('path');
    expect(sourceProblem('file', 'Outlook', 'C:\\cal.txt')).toBe('path');
    expect(sourceProblem('link', 'Outlook', ' webcal://calendar.example.org/a.ics ')).toBeNull();
    expect(sourceProblem('link', 'Outlook', 'https://calendar.example.org/a.ics')).toBeNull();
    expect(sourceProblem('link', 'Outlook', 'http://calendar.example.org/a.ics')).toBe('link');
  });
});

it('puts whole days first, then the events by their beginning', () => {
  const days = foreignByDay(eventsOf([entry({ key: 'b', start: '14:00', end: '15:00' }), entry({ key: 'a' }), entry({ key: 'c', all_day: true, start: undefined, end: undefined })]));
  expect(days.get('2026-03-02')?.map((e) => e.key)).toEqual(['c', 'a', 'b']);
});

it('says an event with its time and its calendar, and shows a hidden character in a title', () => {
  const [plain, turned] = eventsOf([entry(), entry({ key: 'x', title: `a${String.fromCharCode(0x202e)}b` })]);
  expect(foreignLabel('en', plain!)).toBe('Planning, 09:00 to 10:30, source: Outlook');
  expect(foreignLabel('en', turned!)).not.toContain(String.fromCharCode(0x202e));
});

it('remembers the hidden sources, and starts anew from damaged text', () => {
  expect(parseHidden(serializeHidden(new Set(['a1', 'b2'])))).toEqual(['a1', 'b2']);
  for (const bad of [null, '', '{', '{"a":1}', '[1,null]']) expect(parseHidden(bad)).toEqual([]);
});

describe('an entry made from an event', () => {
  it('has the title and the time of the event, and leaves its tags behind', () => {
    const [e] = eventsOf([entry({ tags: ['contoso'], type: 'online_meeting' })]);
    expect(formOfEvent('Zeit', e!)).toEqual({ area: 'Zeit', date: '2026-03-02', allDay: false, start: '09:00', end: '10:30', type: 'online_meeting', reason: '', title: 'Planning', tags: '', note: '' });
    // no category that is a type: work, not a note, which counts for nothing
    expect(formOfEvent('Zeit', eventsOf([entry({ type: 'note' })])[0]!).type).toBe('work');
    // the field of a time has no 24:00
    expect(formOfEvent('Zeit', eventsOf([entry({ end: '24:00' })])[0]!).end).toBe('00:00');
  });

  it('names its calendar in the letters and the length the engine takes', () => {
    const [e] = eventsOf([entry()]);
    const from = (sourceName: string): string => originOf({ ...e!, sourceName }).source;
    expect(originOf(e!)).toEqual({ source: 'ics.outlook', key: 'h-1:2026-03-02', date: '2026-03-02' });
    expect(from('Büro: Contoso (Team)')).toBe('ics.buro-contoso-team');
    expect(from('日本')).toBe('ics.calendar');
    for (const name of ['x'.repeat(60), `${'x'.repeat(35)} y`, '__proto__', '-']) expect(from(name), name).toMatch(/^ics\.[a-z0-9](?:[a-z0-9-]{0,34}[a-z0-9])?$/);
  });

  it('is known again by its key, but only when it came from a calendar', () => {
    const item = (more: object) => ({ id: 'Zeit/2026-03-02#1', ...more }) as TimeEntryItem;
    expect([...takenKeys([item({ source: 'ics.outlook', key: 'a' }), item({ source: 'casedesk', key: 'b' }), item({ key: 'c' }), item({})])]).toEqual(['a']);
  });

  it('needs a time with an end', () => {
    const [day, open, plain] = eventsOf([entry({ key: 'd', all_day: true }), entry({ key: 'o', end: undefined }), entry({ key: 'p' })]);
    expect([takeProblem(day!), takeProblem(open!), takeProblem(plain!)]).toEqual(['all_day', 'no_end', null]);
  });
});

describe('the meeting made from an event', () => {
  it('takes the title, the time, the length, the link and the key it is found by', () => {
    const [e] = eventsOf([entry({ link: 'https://teams.example.com/l/1' })]);
    expect(meetingOfEvent(e!)).toEqual({ title: 'Planning', date: '2026-03-02', allDay: false, time: '09:00', duration: '90m', online: 'https://teams.example.com/l/1', source: 'h-1:2026-03-02' });
  });

  it('is a whole day for one, up to midnight, and keeps the length of the form for one without an end', () => {
    const [day, late, open] = eventsOf([entry({ all_day: true, start: undefined, end: undefined }), entry({ start: '22:30', end: '24:00' }), entry({ end: undefined })]);
    expect(meetingOfEvent(day!)).toEqual({ title: 'Planning', date: '2026-03-02', allDay: true, online: '', source: 'h-1:2026-03-02' });
    expect(meetingOfEvent(late!)).toMatchObject({ time: '22:30', duration: '90m' });
    expect(meetingOfEvent(open!)).not.toHaveProperty('duration');
  });
});
