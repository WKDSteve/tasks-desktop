import { describe, expect, it } from 'vitest';
import { placeholders } from './chunkTexts';
import { historyGaps, historyGapsText, historyGapsTexts } from './historyGaps';

describe('what of the history could not be read', () => {
  it('tells a file from a line of a file', () => {
    expect(
      historyGaps([
        '_Telemetry/history/2026-12.jsonl:7: no JSON object',
        '_Telemetry/history/2026-11.jsonl: cannot be read',
        '_Telemetry/history/learn-2026-11.jsonl: too large to be read',
        '_Telemetry/history: cannot be read',
        '... and 4 more',
      ]),
    ).toEqual({ files: ['2026-11.jsonl', 'learn-2026-11.jsonl', 'history'], lines: 2 });
    expect(historyGaps([])).toEqual({ files: [], lines: 0 });
  });

  it('names five files and counts the rest', () => {
    const files = Array.from({ length: 7 }, (_, i) => `2026-0${i + 1}.jsonl`);
    expect(historyGapsText('de', files)).toBe(
      'Fehlt im Verlauf, weil zu groß oder nicht lesbar: 2026-01.jsonl, 2026-02.jsonl, 2026-03.jsonl, 2026-04.jsonl, 2026-05.jsonl und 2 weitere.',
    );
    expect(historyGapsText('en', files.slice(0, 5))).not.toContain('more');
  });

  it('has the same placeholders in both languages', () => {
    for (const key of historyGapsTexts.keys()) {
      expect(placeholders(historyGapsTexts.text('de', key))).toEqual(placeholders(historyGapsTexts.text('en', key)));
    }
  });
});
