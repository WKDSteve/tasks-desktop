import { describe, expect, it } from 'vitest';
import { ChapterDraft, chaptersOf } from './chapterDraft.svelte';

const written = [
  { start_ms: 0, end_ms: 60000, title: 'Intro' },
  { start_ms: 65500, end_ms: 90000, title: 'Budget' },
  { start_ms: 120000, title: 'Questions' },
];

describe('the chapters while they are changed', () => {
  it('come back as they were read when nothing was changed, to the millisecond and with their ends', () => {
    expect(chaptersOf(new ChapterDraft(written, 'e').rows)).toEqual({ list: written });
  });

  it('take a new one at its place, and an end the new one cuts goes', () => {
    const draft = new ChapterDraft(written, 'e');
    const key = draft.add(80.9);
    expect(draft.rows.map((r) => r.at)).toEqual(['00:00', '01:05', '01:20', '02:00']);
    draft.rows.find((r) => r.key === key)!.title = '  Vote ';
    expect(chaptersOf(draft.rows)).toEqual({
      list: [written[0], { start_ms: 65500, title: 'Budget' }, { start_ms: 80000, title: 'Vote' }, written[2]],
    });
  });

  it('say whether something in them is not in the file, also after a write that was typed on', () => {
    const draft = new ChapterDraft(written, 'e');
    expect(draft.changed).toBe(false);
    draft.rows[0]!.title = 'First';
    const sent = draft.typed;
    draft.rows[0]!.title = 'Intro';
    draft.filed(sent, 'e2');
    // what stands there now is what the file had before the write, not what it has
    expect(draft.changed).toBe(true);
    draft.rows[0]!.title = 'First';
    expect(draft.changed).toBe(false);
    draft.remove(draft.rows[2]!.key);
    expect(draft.changed).toBe(true);
  });

  it('are sorted by the time typed, and one taken out is gone', () => {
    const draft = new ChapterDraft(written, 'e');
    draft.rows[0]!.at = '3:00.5';
    draft.remove(draft.rows[1]!.key);
    expect(chaptersOf(draft.rows)).toEqual({ list: [written[2], { start_ms: 180500, title: 'Intro' }] });
  });

  it('name the first row that does not hold', () => {
    const draft = new ChapterDraft(written, 'e');
    const [a, b, c] = draft.rows.map((r) => r.key);
    draft.rows[1]!.at = 'soon';
    expect(chaptersOf(draft.rows)).toEqual({ key: b, problem: 'bad_time' });
    draft.rows[1]!.at = '2:00';
    expect(chaptersOf(draft.rows)).toEqual({ key: c, problem: 'same_time' });
    draft.rows[0]!.title = '  ';
    expect(chaptersOf(draft.rows)).toEqual({ key: a, problem: 'no_title' });
  });
});
