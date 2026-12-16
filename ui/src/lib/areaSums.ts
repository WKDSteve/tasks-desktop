// The sums of the open tasks by area as the engine reckons them (`list` with `group_by` `area`, capability
// `list_query`): how many tasks, how many days of effort and how many of them have one. The page reckons no sum of
// days itself (WEB-13); it only says the filter in the words the engine's `list` takes, and what of the filter those
// words cannot carry, so the sums are never taken for those of the list.

import { activeFilters, NONE, type Filter } from './filter';

/** The words of the engine's `list` the hub passes (`GET /api/tasks/list_groups`). */
export interface SumsQuery {
  /** Areas and groups, a comma list. */
  area?: string;
  /** Statuses, a comma list. */
  status?: string;
  /** In the words of `tasks list --effort`: `S,M`, `<=M`, `>=XL`, `>=5d`. */
  effort?: string;
  /** `prio`, `effort`, `value`: a comma list, any one lacking. */
  missing?: string;
}

/** One row of the engine's sums. */
export interface AreaSum {
  area: string;
  count: number;
  days: number;
  with_effort: number;
}

/** What the engine is asked, and the kinds of chips of the filter it cannot be told (the sums then count more). */
export interface Sums {
  query: SumsQuery;
  /** The chips the words leave out (an empty list: the sums are those of the filter); the search words are `query`. */
  left: string[];
}

/**
 * The filter in the words of the engine's `list`: the chosen areas and groups, the statuses, the effort (a choice of
 * sizes, or a bound: at least or at most, not both) and the fields that are missing. Everything else the filter holds
 * is named in `left`: its kind of chip, or `query` for search words.
 */
export function sumsOf(filter: Filter): Sums {
  const query: SumsQuery = {};
  const left = new Set<string>();
  if (filter.areas.length > 0) query.area = filter.areas.join(',');
  // A task without a status has no word the engine takes.
  const statuses = filter.statuses.filter((s) => s !== '');
  if (statuses.length > 0) query.status = statuses.join(',');
  if (statuses.length !== filter.statuses.length) left.add('status');
  const sizes = filter.fields.effort ?? [];
  const range = filter.ranges.effort;
  if (sizes.length > 0 && (range?.min || range?.max)) left.add('effort');
  if (sizes.length > 0) {
    // "Not written" alone is the engine's `missing=effort`; beside sizes, or beside other missing fields, it would be
    // an "or" with them, which no word says: the sizes are asked, and the choice is named.
    const written = sizes.filter((s) => s !== NONE);
    if (written.length > 0) query.effort = written.join(',');
    if (sizes.includes(NONE)) {
      if (written.length === 0 && filter.missing.length === 0) query.missing = 'effort';
      else left.add('effort');
    }
  } else if (range?.min && range.max) {
    // One word says one bound: the lower one is kept, and the upper one named.
    query.effort = `>=${range.min.label}`;
    left.add('range:effort');
  } else if (range?.min) {
    query.effort = `>=${range.min.label}`;
  } else if (range?.max) {
    query.effort = `<=${range.max.label}`;
  }
  if (filter.missing.length > 0) query.missing = filter.missing.join(',');
  for (const item of activeFilters(filter)) {
    if (item.kind === 'area' || item.kind === 'status' || item.kind === 'missing') continue;
    if (item.kind === 'effort') continue;
    if (item.kind === 'range' && item.value === 'effort') continue;
    left.add(item.kind === 'range' ? `range:${item.value}` : item.kind);
  }
  if (filter.query.trim() !== '') left.add('query');
  return { query, left: [...left] };
}

/** The sums over all rows: tasks, days and the tasks with an effort. */
export function sumsTotal(rows: readonly AreaSum[]): AreaSum {
  const total = { area: '', count: 0, days: 0, with_effort: 0 };
  for (const row of rows) {
    total.count += row.count;
    total.days += row.days;
    total.with_effort += row.with_effort;
  }
  // The days are sums of halves and quarters: no float noise in the figure.
  total.days = Math.round(total.days * 100) / 100;
  return total;
}
