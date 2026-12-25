// The chapters of a recording while somebody changes them: rows of a time and a title, made from the chapters read, and
// turned back into the list the engine writes. The draft is of the version it was made from (`base`): the engine
// refuses it when the file is another one by then, and what was typed stays here.
import { stampSeconds, stampText } from 'appkit-ui/video-time';
import type { Chapter } from './contract';

export interface ChapterRow {
  /** Which row it is, for as long as the draft lives. */
  key: number;
  /** The time as typed. */
  at: string;
  title: string;
  /** The chapter the row was made from, with the time as it was shown: an untouched time keeps its milliseconds. */
  was?: { chapter: Chapter; at: string };
}

export type RowProblem = 'bad_time' | 'no_title' | 'same_time';

/** The start of a row in whole milliseconds; null: what is typed is no time. */
function startOf(row: ChapterRow): number | null {
  if (row.was && row.was.at === row.at) return row.was.chapter.start_ms;
  const seconds = stampSeconds(row.at);
  return seconds === null ? null : Math.round(seconds * 1000);
}

/**
 * The rows as the engine takes them, by their start, or the first row that does not hold and why. An end that was
 * written stays while it lies between the start and the next chapter; else the chapter runs up to the next one.
 */
export function chaptersOf(rows: readonly ChapterRow[]): { list: Chapter[] } | { key: number; problem: RowProblem } {
  const found: { start: number; row: ChapterRow }[] = [];
  for (const row of rows) {
    const start = startOf(row);
    if (start === null) return { key: row.key, problem: 'bad_time' };
    if (row.title.trim() === '') return { key: row.key, problem: 'no_title' };
    if (found.some((f) => f.start === start)) return { key: row.key, problem: 'same_time' };
    found.push({ start, row });
  }
  const sorted = found.toSorted((a, b) => a.start - b.start);
  const list = sorted.map(({ start, row }, i): Chapter => {
    const end = row.was?.chapter.end_ms;
    const next = sorted[i + 1]?.start ?? Number.POSITIVE_INFINITY;
    const title = row.title.trim();
    return end !== undefined && end > start && end <= next ? { start_ms: start, end_ms: end, title } : { start_ms: start, title };
  });
  return { list };
}

export class ChapterDraft {
  rows = $state<ChapterRow[]>([]);
  /** The version of the chapters file the draft is made from; undefined: there was none. */
  base: string | undefined = $state();
  /** The file was another one when the draft was to be written. */
  overtaken = $state(false);
  /** It is on its way to the file: what is read meanwhile says nothing about it. */
  sending = false;
  /** A form shows it; without one the page names its recording (`ChapterDraftsLeft`). */
  shown = $state(false);
  #keys = 0;
  /** The rows as the file has them, as text. */
  #filed = $state('');

  constructor(written: readonly Chapter[], base: string | undefined) {
    this.#begin(written, base);
  }

  #begin(written: readonly Chapter[], base: string | undefined): void {
    this.base = base;
    this.overtaken = false;
    this.rows = written.map((chapter) => {
      const at = stampText(chapter.start_ms / 1000);
      return { key: ++this.#keys, at, title: chapter.title, was: { chapter, at } };
    });
    this.#filed = this.typed;
  }

  /** What stands in the rows, as text: to tell whether something was typed meanwhile. */
  get typed(): string {
    return JSON.stringify(this.rows.map((r) => [r.key, r.at, r.title]));
  }

  /** Something in it is not in the file: the page asks before it is left. */
  get changed(): boolean {
    return this.typed !== this.#filed;
  }

  /**
   * The file was read again. A draft in which nothing was typed begins on what is there now; a refused one is of the
   * version read from then on, so that saving it again replaces that one, as it says. A draft somebody typed in keeps
   * its version otherwise: its write is refused, and the person hears of the other change, instead of losing it. Whether
   * its rows are new ones.
   */
  seen(written: readonly Chapter[], etag: string | undefined): boolean {
    if (this.sending) return false;
    if (!this.changed) {
      if (this.base === etag) return false;
      this.#begin(written, etag);
      return true;
    }
    if (this.overtaken) this.base = etag;
    return false;
  }

  /** `typed` was written, and the file has the version `base` now. */
  filed(typed: string, base: string | undefined): void {
    this.#filed = typed;
    this.base = base;
    this.overtaken = false;
  }

  /** A new row at a second, among the others by its time; its key. */
  add(seconds: number): number {
    const key = ++this.#keys;
    const at = stampText(seconds);
    const start = Math.floor(seconds) * 1000;
    const behind = this.rows.findIndex((r) => (startOf(r) ?? -1) > start);
    this.rows.splice(behind < 0 ? this.rows.length : behind, 0, { key, at, title: '' });
    return key;
  }

  remove(key: number): void {
    this.rows = this.rows.filter((r) => r.key !== key);
  }
}
