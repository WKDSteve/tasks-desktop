// What a calendar entry carries beside its text: a note, attachments. The hour grid, the month of Worktime and the calendar
// mark it the same way, for the eye and in words. A file of its own: it loads with those views, and so do its words.

import type { TimeEntryItem } from './contract';

/** The mark of an entry that has a note, before its text; a screen reader hears words instead. */
export const NOTE_MARK = '≡';
export const hasNote = (e: Pick<TimeEntryItem, 'note'>): boolean => (e.note ?? '').trim() !== '';

/** The mark of an entry that has attachments (capability `time_assets`), as the checklists write it. */
export const FILES_MARK = '📎';

type Carried = Pick<TimeEntryItem, 'note' | 'assets'>;

/** The marks of what an entry carries, before its text: a note, attachments. For the eye only (`carriedWords`). */
export const carriedMarks = (e: Carried): string[] => [...(hasNote(e) ? [NOTE_MARK] : []), ...((e.assets?.length ?? 0) > 0 ? [FILES_MARK] : [])];

/** The same in words, for the name a screen reader says: a note, and how many attachments. */
export function carriedWords(e: Carried, say: (key: 'time.has_note' | 'time.has_file' | 'time.has_files', params?: { n: number }) => string): string[] {
  const files = e.assets?.length ?? 0;
  return [...(hasNote(e) ? [say('time.has_note')] : []), ...(files === 0 ? [] : [files === 1 ? say('time.has_file') : say('time.has_files', { n: files })])];
}
