// The chapters of a recording as the player shows them, from the document of the engine (`tasks.chapters`): the engine
// reads the file and says what holds, the page only turns milliseconds into the seconds of the player. Nothing of the
// kit is taken here, so the tests of the views need no player.
import type { Chapter, ChaptersDocument } from './contract';
import { markHidden } from './text';

/** A chapter in seconds from the start; `end` is where the next begins, or the end of the recording. */
export interface ShownChapter {
  start: number;
  end: number;
  title: string;
}

/** What the engine says of one recording. */
export interface RecordingChapters {
  chapters: ShownChapter[];
  /** The same chapters as the file has them: what a change starts from. */
  written: Chapter[];
  /** The version of the chapters file; absent: there is no file yet. */
  etag: string | undefined;
  /** How many places of the file the chapters do not say as written (a write would lose them). */
  problems: number;
}

/**
 * The chapters of the recording `file` (`assets/...`, as the item names it) in `doc`, or null when the document does
 * not know that recording. A chapter without an end runs to the next one, the last one to the end of the recording. A
 * title is untrusted text: a hidden or a direction sign in it is shown as its code point.
 */
export function chaptersFor(doc: ChaptersDocument, file: string): RecordingChapters | null {
  const found = doc.recordings.find((r) => r.asset === file);
  if (!found) return null;
  const list = found.chapters;
  const chapters = list.map((c, i) => {
    const next = list[i + 1];
    const end = c.end_ms ?? next?.start_ms;
    return { start: c.start_ms / 1000, end: end === undefined ? Number.POSITIVE_INFINITY : end / 1000, title: markHidden(c.title) };
  });
  return { chapters, written: list, etag: found.etag, problems: found.problems.length };
}
