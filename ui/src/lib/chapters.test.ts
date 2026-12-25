import { describe, expect, it } from 'vitest';
import { chaptersFor } from './chapters';
import type { ChaptersDocument } from './contract';

const doc = (recordings: object[]): ChaptersDocument =>
  ({ kind: 'tasks.chapters', rev: 'r', digest: 'd', id: 'pub/a', recordings, valid: true, problems: [] }) as unknown as ChaptersDocument;

describe('the chapters of a recording', () => {
  it('are in seconds, each to its end, to the next one, or to the end of the recording', () => {
    const d = doc([
      { asset: 'assets/a.webm', file: 'assets/a.chapters.vtt', chapters: [], problems: [] },
      {
        asset: 'assets/videos/b.webm',
        file: 'assets/videos/b.chapters.vtt',
        etag: 'sha256:0000000000000001',
        chapters: [
          { start_ms: 0, title: 'Intro' },
          { start_ms: 65500, end_ms: 90000, title: 'Budget' },
          { start_ms: 120000, title: 'Questions' },
        ],
        problems: [{ code: 'bad-cue', line: 9 }],
      },
    ]);
    expect(chaptersFor(d, 'assets/videos/b.webm')).toEqual({
      chapters: [
        { start: 0, end: 65.5, title: 'Intro' },
        { start: 65.5, end: 90, title: 'Budget' },
        { start: 120, end: Number.POSITIVE_INFINITY, title: 'Questions' },
      ],
      written: d.recordings[1]!.chapters,
      etag: 'sha256:0000000000000001',
      problems: 1,
    });
    // a recording without a chapters file: no chapters, and no version to write on
    expect(chaptersFor(d, 'assets/a.webm')).toEqual({ chapters: [], written: [], etag: undefined, problems: 0 });
  });

  it('are null for a recording the document does not name (never those of another one)', () => {
    const d = doc([{ asset: 'assets/a.webm', file: 'assets/a.chapters.vtt', chapters: [{ start_ms: 0, title: 'A' }], problems: [] }]);
    expect(chaptersFor(d, 'assets/b.webm')).toBeNull();
    expect(chaptersFor(d, 'assets/A.webm')).toBeNull();
    expect(chaptersFor(d, 'a.webm')).toBeNull();
  });

  it('show a hidden sign of a title as its code point', () => {
    const d = doc([{ asset: 'assets/a.webm', file: 'f', chapters: [{ start_ms: 0, title: 'In' + String.fromCodePoint(0x202e) + 'tro' }], problems: [] }]);
    expect(chaptersFor(d, 'assets/a.webm')?.chapters[0]?.title).toBe('In\u27E6U+202E\u27E7tro');
  });
});
