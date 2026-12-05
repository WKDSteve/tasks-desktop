// The finished tasks of a window for a view that draws each of them (the task calendar, the timeline "actual"): read
// page by page from the engine (`tasks.finished`, 100 a page), up to a limit, and narrowed by the filter of the list as
// far as a finished entry carries its fields (`finishedFilter`). The engine counts and dates; this only collects.

import type { FinishedQuery } from './api';
import type { Finished, FinishedItem } from './contract';
import { finishedFilter, narrowFinished, type IgnoredPart } from './daily';
import { narrows, type Filter } from './filter';

/** Pages read at most (100 each); beyond that the view says that it read only the newest. */
export const MAX_PAGES = 30;

export interface FinishedRead {
  /** Every entry read, newest first. */
  items: FinishedItem[];
  /** How many match the window in all (the engine's count): more than `items` when the pages ran out. */
  total: number;
}

/** Read the finished tasks of `query`, page by page; null when the reader failed before the first page or was aborted. */
export async function readFinished(
  read: (query: FinishedQuery, signal?: AbortSignal) => Promise<Finished>,
  query: Omit<FinishedQuery, 'offset' | 'limit'>,
  signal: AbortSignal,
  maxPages = MAX_PAGES,
): Promise<FinishedRead | null> {
  const items: FinishedItem[] = [];
  let total: number | null = null;
  let offset: number | undefined = 0;
  for (let page = 0; page < maxPages && offset !== undefined; page += 1) {
    let doc: Finished;
    try {
      doc = await read({ ...query, limit: 100, offset }, signal);
    } catch {
      break;
    }
    if (signal.aborted) return null;
    items.push(...doc.items);
    total = doc.total;
    offset = doc.next_offset;
  }
  if (signal.aborted || total === null) return null;
  return { items, total };
}

/**
 * The entries read, narrowed by the list's filter as it holds for finished tasks, and the parts it could not take;
 * `dated` is the capability `finished_dates` (who it is for, category, severity and the dates hold then too).
 */
export function filterFinished(
  items: readonly FinishedItem[],
  filter: Filter,
  dated = false,
): { items: FinishedItem[]; ignored: IgnoredPart[] } {
  const forFinished = finishedFilter(filter, dated);
  if (!narrows(forFinished.filter)) return { items: [...items], ignored: forFinished.ignored };
  const doc = {
    kind: 'tasks.finished',
    items: [...items],
    total: items.length,
    stats: { effort_days: 0, without_effort: 0, by_area: [], by_kind: [], by_prio: [], by_month: [], by_week: [] },
  } as unknown as Finished;
  return { items: narrowFinished(doc, forFinished.filter).doc.items, ignored: forFinished.ignored };
}
