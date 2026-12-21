// The words that say what of a calendar entry does not count (engine `counted`, `covered`), for the hour grid and the
// month of Worktime. A module of its own, imported only by those views (they are loaded later): the keys it names belong
// to the words of the views, and the start must not name them (i18n-views.test.ts). Pure.

import type { TimeEntryItem } from './contract';
import { coverOf, hoursText } from './timeEntries';
import type { TimeBook } from './timeTypes';

/** The keys of the words that say what of an entry counts (`i18n-views-*`). */
export type CoverKey = 'time.covered' | 'time.covered.by' | 'time.counted.part' | 'time.counted.part_by' | 'time.open';

/**
 * The words that say what of a timed entry does not count (`coverOf`), with the entries over it named by their times
 * and titles (`nameOf` names one without a title); empty when all of it counts. The hour grid and the month of Worktime
 * say the same.
 */
export function coverWords(
  e: TimeEntryItem,
  items: readonly TimeEntryItem[],
  say: (key: CoverKey, params?: Record<string, string>) => string,
  nameOf: (x: TimeEntryItem) => string,
  book?: TimeBook,
): string {
  const c = coverOf(e, items, book);
  if (c === null) return '';
  const by = c.by.map((x) => `${x.start ?? ''}–${x.open === true ? say('time.open') : (x.end ?? '')} ${x.title || nameOf(x)}`).join(', ');
  if (c.covered) return by === '' ? say('time.covered') : say('time.covered.by', { by });
  const part = { counted: hoursText(c.counted), minutes: hoursText(e.minutes) };
  return by === '' ? say('time.counted.part', part) : say('time.counted.part_by', { ...part, by });
}
