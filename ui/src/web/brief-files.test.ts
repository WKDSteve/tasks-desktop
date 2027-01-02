import { describe, expect, it } from 'vitest';
import { readReports, stretchesIn, textCounts } from '../lib/brief';
import { BRIEF_DIR, briefDocument, briefNames, briefSpan, MAX_BRIEF_FILE, type ReadAsset } from './brief-files';

const at = (iso: string) => Date.parse(iso) / 1000;

describe('the names a span can have', () => {
  // The same cases as `only_the_three_names_and_their_days` in crates/tasks-hub/src/brief.rs.
  it('asks for the days with one more on each side, their week and their month, newest first', () => {
    expect(briefNames(at('2026-12-27T08:00:00Z'), at('2026-12-27T16:00:00Z'))).toEqual([
      'Woche-2026-W53.md',
      'Woche-2026-W52.md',
      'Monat-2026-12.md',
      '2026-12-28.md',
      '2026-12-27.md',
      '2026-12-26.md',
    ]);
  });

  it('gives the week of a new year to the year of its Thursday', () => {
    const names = briefNames(at('2027-01-01T08:00:00Z'), at('2027-01-01T09:00:00Z'));
    expect(names).toContain('Woche-2026-W53.md');
    expect(names).not.toContain('Woche-2027-W53.md');
  });

  it('refuses what the hub refuses', () => {
    expect(briefSpan('1', '2')).toEqual({ since: 1, until: 2 });
    for (const [a, b] of [['2', '1'], ['1', '1'], [undefined, '2'], ['1.5', '2'], ['0', String(32 * 86_400 + 1)]]) {
      expect(typeof briefSpan(a, b), `${a} ${b}`).toBe('string');
    }
  });
});

describe('the document of the web variant', () => {
  const text = '# 2026-12-27\ntz: +00:00\n\n## 14:00 bis 15:00\nZahlen: commits=3 feat=1 done=2 ci_red=1\n\nText one.\n\n## 15:00 bis 16:00\nZahlen: commits=2\n\nText two.\n';
  const files: Record<string, Uint8Array> = {
    [`${BRIEF_DIR}/2026-12-27.md`]: new TextEncoder().encode(text),
    [`${BRIEF_DIR}/2026-12-26.md`]: new Uint8Array([0xff, 0xfe, 0x00]),
  };
  const read: ReadAsset = async (path, max) => {
    expect(max).toBe(MAX_BRIEF_FILE);
    if (path.endsWith('Monat-2026-12.md')) return 'too_large';
    const bytes = files[path];
    return bytes ? { bytes } : 'missing';
  };

  it('carries the texts of the folder and no commits; a file that is no UTF-8 is left out', async () => {
    const doc = (await briefDocument(at('2026-12-27T00:00:00Z'), at('2026-12-28T00:00:00Z'), read)) as Record<string, unknown>;
    expect(doc).toMatchObject({ kind: 'hub.brief', repos: [], tasks: null, releases: null });
    expect(doc.files).toEqual([{ name: '2026-12-27.md', text }]);
  });

  it('counts what the texts say, and only keys somebody wrote', () => {
    const inRange = stretchesIn(readReports([{ name: '2026-12-27.md', text }]).stretches, at('2026-12-27T00:00:00Z') * 1000, at('2026-12-28T00:00:00Z') * 1000);
    expect(textCounts(inRange)).toEqual([
      ['commits', 5],
      ['feat', 1],
      ['done', 2],
    ]);
  });

  it('is empty without a folder to read', async () => {
    const doc = (await briefDocument(0, 60, undefined)) as { files: unknown[] };
    expect(doc.files).toEqual([]);
  });
});
