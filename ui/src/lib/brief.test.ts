import { describe, expect, it } from 'vitest';
import { parseRange, readBrief, readReports, serializeRange, span, spanOk, stretchesIn, summariesIn, textFigures } from './brief';

const HOUR = 3_600_000;
const at = (text: string) => Date.parse(text);

const DAY = {
  name: '2026-12-27.md',
  text: `# Reports\r\n\r\ntz: +01:00\r\n\r\n## 03:00 bis 04:00\r\n\r\nZahlen: commits=3 ci_red=1 chats_sonnet=12 surprise=9 nonsense\r\n\r\n**Three** commits.\r\n\r\n## 23:00 bis 00:00\r\nLate.\r\n\r\n## 02:00 bis 03:00 +02:00\r\nZahlen: ci_red=2 chats_sonnet=4\r\nShifted.\r\n\r\n## Tag\r\nThe day.\r\n\r\n## Notes\r\nnot a stretch`,
};

describe('the range', () => {
  it('keeps a preset and a from and to, and falls back for anything else', () => {
    expect(parseRange('24h')).toEqual({ preset: '24h' });
    expect(parseRange(serializeRange({ from: 1000, to: 5000 }))).toEqual({ from: 1000, to: 5000 });
    for (const bad of [null, '', '3h', '5000-1000', `0-${40 * 24 * HOUR}`, 'a-b']) expect(parseRange(bad)).toEqual({ preset: '8h' });
  });

  it('ends a preset now', () => {
    expect(span({ preset: '2h' }, 10 * HOUR)).toEqual({ from: 8 * HOUR, to: 10 * HOUR });
    expect(span({ preset: 'week' }, 1000 * HOUR).from).toBe((1000 - 7 * 24) * HOUR);
    expect(spanOk(0, 32 * 24 * HOUR)).toBe(true);
    expect(spanOk(0, 32 * 24 * HOUR + 1000)).toBe(false);
    expect(spanOk(Number.NaN, 1)).toBe(false);
  });
});

describe('the report files', () => {
  const read = readReports([DAY]);

  it('reads hours in the offset of the file or their own, over midnight too', () => {
    expect(read.stretches.map((s) => [s.from, s.to])).toEqual([
      [at('2026-12-27T02:00:00Z'), at('2026-12-27T03:00:00Z')],
      [at('2026-12-27T22:00:00Z'), at('2026-12-27T23:00:00Z')],
      [at('2026-12-27T00:00:00Z'), at('2026-12-27T01:00:00Z')],
    ]);
  });

  it('keeps the figures apart from the text and passes over what it does not know', () => {
    expect({ ...read.stretches[0]?.figures }).toEqual({ commits: 3, ci_red: 1, chats_sonnet: 12, surprise: 9 });
    expect(read.stretches[0]?.text).toBe('**Three** commits.');
    expect(read.stretches[1]?.text).toBe('Late.');
  });

  it('says which hour is only partly in the span, newest first', () => {
    const inRange = stretchesIn(read.stretches, at('2026-12-27T00:30:00Z'), at('2026-12-27T03:00:00Z'));
    expect(inRange.map((s) => [s.text, s.partial])).toEqual([
      ['**Three** commits.', false],
      ['Shifted.', true],
    ]);
  });

  it('adds events and takes the newest state', () => {
    const inRange = stretchesIn(read.stretches, at('2026-12-27T00:00:00Z'), at('2026-12-28T00:00:00Z'));
    expect(textFigures(inRange)).toEqual([
      ['ci_red', 3],
      ['chats_sonnet', 12],
    ]);
  });

  it('puts the day on top of a day, the week on a week, and nothing on hours', () => {
    const all = readReports([DAY, { name: 'Woche-2026-W52.md', text: '# Week\ntz: +01:00\n\nThe week.' }, { name: 'Monat-2026-12.md', text: 'The month.' }]);
    const from = at('2026-12-27T00:00:00Z');
    const kinds = (length: number) => summariesIn(all.summaries, from, from + length).map((s) => [s.kind, s.text]);
    expect(kinds(8 * HOUR)).toEqual([]);
    expect(kinds(24 * HOUR)).toEqual([['day', 'The day.']]);
    expect(kinds(7 * 24 * HOUR)).toEqual([['week', 'The week.']]);
    expect(kinds(30 * 24 * HOUR)).toEqual([['month', 'The month.']]);
  });

  it('leaves out a file of another name', () => {
    expect(readReports([{ name: 'notes.md', text: '## 01:00 bis 02:00\nx' }]).stretches).toEqual([]);
  });
});

describe('the hub answer', () => {
  it('is read, and anything else is none', () => {
    expect(readBrief({ kind: 'hub.commits' })).toBeNull();
    expect(readBrief(null)).toBeNull();
    const brief = readBrief({ kind: 'hub.brief', repos: [{ id: 'a', name: 'lib', counts: { feat: 2 }, titles: [{ at: 5, kind: 'feat', text: 't' }, { kind: 'x', text: 'no' }] }], failed: 1, tasks: null, files: [{ name: 'a.md', text: 'x' }, 3] });
    expect(brief?.repos[0]?.counts).toEqual({ feat: 2, fix: 0, perf: 0, docs: 0, other: 0 });
    expect(brief?.repos[0]?.titles).toEqual([{ at: 5000, kind: 'feat', text: 't' }]);
    expect(brief?.tasks).toBeNull();
    expect(brief?.files).toHaveLength(1);
  });
});
