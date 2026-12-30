import { describe, expect, it } from 'vitest';
import type { ReportEntry } from './contract';
import { filterReports, NO_REPORT_FILTER, plainTitle, reportChoices, searchWords, startMonth } from './reportsList';

const entry = (id: string, title: string, date?: string): ReportEntry =>
  ({ id, area: id.split('/')[0]!, kind: 'report', title, file: `${id}.md`, files: [], ...(date ? { date } : {}) }) as ReportEntry;

const ITEMS = [
  entry('ALL/2026-11-27_katalog', 'Katalog Reports-Ansicht', '2026-11-27'),
  entry('ALL/2026-10-30_analyse', 'Analyse', '2026-10-30'),
  entry('takt/2026-11-17_spike', 'Spike: Zero-Copy', '2026-11-17'),
  entry('takt/no-form', 'no-form'),
];

describe('the list of the documents', () => {
  it('keeps the order of the engine and lets everything through without a filter', () => {
    expect(filterReports(ITEMS, NO_REPORT_FILTER).map((r) => r.id)).toEqual(ITEMS.map((r) => r.id));
  });

  it('filters by area, by month and by words of the title or the id, any case', () => {
    expect(filterReports(ITEMS, { ...NO_REPORT_FILTER, area: 'takt' }).map((r) => r.id)).toEqual([
      'takt/2026-11-17_spike',
      'takt/no-form',
    ]);
    expect(filterReports(ITEMS, { ...NO_REPORT_FILTER, month: '2026-11' }).map((r) => r.id)).toEqual([
      'ALL/2026-11-27_katalog',
      'takt/2026-11-17_spike',
    ]);
    expect(filterReports(ITEMS, { ...NO_REPORT_FILTER, text: 'ZERO spike' }).map((r) => r.id)).toEqual(['takt/2026-11-17_spike']);
    expect(filterReports(ITEMS, { ...NO_REPORT_FILTER, text: 'katalog', area: 'takt' })).toEqual([]);
  });

  it('shows a title without the backticks of code; a single one is text', () => {
    expect(plainTitle('Is `lib.lua.config` worth it in `a` and `b`?')).toBe('Is lib.lua.config worth it in a and b?');
    expect(plainTitle('a ` alone')).toBe('a ` alone');
  });

  it('offers the areas by name and the months newest first; a document without a day is in none', () => {
    expect(reportChoices(ITEMS)).toEqual({ areas: ['ALL', 'takt'], months: ['2026-11', '2026-10'], tags: [] });
  });

  it('offers the tags by name, filters by one and finds a word of a tag', () => {
    const tagged = [
      { ...ITEMS[0]!, tags: ['video', 'notes'] as [string, ...string[]] },
      { ...ITEMS[1]!, tags: ['audio'] as [string] },
      ITEMS[2]!,
    ];
    expect(reportChoices(tagged).tags).toEqual(['audio', 'notes', 'video']);
    expect(filterReports(tagged, { ...NO_REPORT_FILTER, tag: 'video' }).map((r) => r.id)).toEqual(['ALL/2026-11-27_katalog']);
    expect(filterReports(tagged, { ...NO_REPORT_FILTER, text: 'audio' }).map((r) => r.id)).toEqual(['ALL/2026-10-30_analyse']);
  });

  it('lets a document through the words when the engine found them in its text, the other filters still apply', () => {
    const found = new Set(['takt/2026-11-17_spike']);
    expect(filterReports(ITEMS, { ...NO_REPORT_FILTER, text: 'nowhere' }, found).map((r) => r.id)).toEqual([
      'takt/2026-11-17_spike',
    ]);
    expect(filterReports(ITEMS, { ...NO_REPORT_FILTER, text: 'nowhere', area: 'ALL' }, found)).toEqual([]);
  });

  it('starts with the current month, a month just begun with the newest one, a document that is read with its own', () => {
    expect(startMonth(ITEMS, '2026-10-31')).toBe('2026-10');
    expect(startMonth(ITEMS, '2026-11-30')).toBe('2026-11');
    expect(startMonth(ITEMS, '2027-01-01')).toBe('2026-11');
    expect(startMonth(ITEMS, '2026-11-30', 'ALL/2026-10-30_analyse')).toBe('2026-10');
    expect(startMonth(ITEMS, '2026-11-30', 'takt/no-form')).toBe('2026-11');
    expect(startMonth([entry('takt/no-form', 'no-form')], '2026-11-30')).toBe('');
    expect(startMonth([], '2026-11-30')).toBe('');
  });

  it('asks the engine for one line of at most 200 characters, or nothing', () => {
    expect(searchWords('  two\twords\n')).toBe('two words');
    expect(searchWords('   ')).toBe('');
    expect([...searchWords('ü'.repeat(300))]).toHaveLength(200);
  });
});
