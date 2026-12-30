// The finished tasks of a window for a view that draws each of them (the task calendar, the timeline "actual"): read
// page by page from the engine (`tasks.finished`, 100 a page), up to a limit, and narrowed by the filter of the list as
// far as a finished entry carries its fields (`finishedFilter`). The engine counts and dates; this only collects.

import type { FinishedQuery } from './api';
import type { Finished, FinishedItem, TaskDocument } from './contract';
import { finishedFilter, narrowFinished, type IgnoredPart } from './daily';
import { narrows, type Filter } from './filter';

/** Pages read at most (100 each), a stop for a list without an end; beyond that the view says that some are missing. */
export const MAX_PAGES = 500;

/** The parts shown while pages are read: after the first page, then each time this many times as many are there. */
const PART_GROWTH = 4;

export interface FinishedRead {
  /** Every entry read, newest first. */
  items: FinishedItem[];
  /** How many match the window in all (the engine's count). */
  total: number;
  /** Every page was read; false for a part, when the pages ran out and when a later page failed. */
  complete: boolean;
}

/**
 * The entries once each. A task finished while the pages are read moves the list on, so the entry at the edge of a page
 * comes on the next one again; what is read twice is the same file of the same task and day. First come, first kept.
 */
export function uniqueFinished<T extends { id: string; done?: string; file?: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    // the same task finished twice is two files, also on one day: those stay
    const key = `${item.id}:${item.done}:${item.file}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Read the finished tasks of `query`, page by page; null when the reader failed before the first page or was aborted.
 * `onPart` gets the newest ones while more are read: at once after the first page, then in a few growing steps (each
 * part is drawn anew, so not after every page).
 */
export async function readFinished(
  read: (query: FinishedQuery, signal?: AbortSignal) => Promise<Finished>,
  query: Omit<FinishedQuery, 'offset' | 'limit'>,
  signal: AbortSignal,
  maxPages = MAX_PAGES,
  onPart?: (part: FinishedRead) => void,
): Promise<FinishedRead | null> {
  const items: FinishedItem[] = [];
  let total: number | null = null;
  let offset: number | undefined = 0;
  let part = 1;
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
    if (onPart && offset !== undefined && page + 1 === part) {
      part *= PART_GROWTH;
      onPart({ items: uniqueFinished(items), total, complete: false });
    }
  }
  if (signal.aborted || total === null) return null;
  return { items: uniqueFinished(items), total, complete: offset === undefined };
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

/** `YYYY-MM-DD_` at the start of a name of the Backlog: the day the task was finished. */
const DONE_PREFIX = /^(\d{4}-\d{2}-\d{2})_/;

/**
 * The entry of the float of a finished task (`FinishedDialog`) from the engine's document of it (`task` with
 * `finished`, capability `task_finished`). The document names no day it was finished: that is the day in front of the
 * name of its file in the Backlog (or of its folder, a folder task), where the engine reads it from too.
 */
export function finishedItemOf(doc: TaskDocument): FinishedItem {
  const t = doc.task;
  const parts = t.file.split('/');
  const name = parts.at(-1) ?? '';
  const folder = parts.at(-2) ?? '';
  const done = DONE_PREFIX.exec(name)?.[1] ?? DONE_PREFIX.exec(folder)?.[1];
  const item: FinishedItem = { id: t.id, area: t.area, slug: t.slug, title: t.title, tags: t.tags, file: t.file };
  if (done !== undefined) item.done = done;
  if (t.created !== undefined) item.created = t.created;
  if (t.updated !== undefined) item.updated = t.updated;
  if (t.start !== undefined) item.start = t.start;
  if (t.started !== undefined) item.started = t.started;
  if (t.due !== undefined) item.due = t.due;
  if (t.remind !== undefined) item.remind = t.remind;
  if (t.actor !== undefined) item.actor = t.actor;
  if (t.category.length > 0) item.category = [t.category[0]!, ...t.category.slice(1)];
  if (t.severity !== undefined) item.severity = t.severity;
  if (t.kind !== undefined) item.kind = t.kind;
  if (t.prio !== undefined) item.prio = t.prio;
  if (t.effort !== undefined) item.effort = t.effort;
  if (t.effort_days !== undefined) item.effort_days = t.effort_days;
  if (t.value !== undefined) item.value = t.value;
  if (t.plan !== undefined) item.plan = t.plan;
  if (t.phase !== undefined) item.phase = t.phase;
  if (t.done_in !== undefined) item.done_in = t.done_in;
  if (t.commits !== undefined) item.commits = t.commits;
  if (t.ci !== undefined) item.ci = t.ci;
  if (t.outcome !== undefined) item.outcome = t.outcome;
  if (t.outcome_reason !== undefined) item.outcome_reason = t.outcome_reason;
  if (t.point !== undefined) item.point = t.point;
  if (t.xp !== undefined) item.xp = t.xp;
  return item;
}
