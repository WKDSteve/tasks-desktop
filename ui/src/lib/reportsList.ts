// The list of the tab Documents: the filter by words, tag, area and month over the engine's `tasks.reports` (newest first,
// as the engine orders them). Pure, so the view only draws.

import type { ReportEntry } from './contract';

export interface ReportFilter {
  /** Words that the title, the id or a tag must hold, any case (or the text, see `filterReports`). */
  text: string;
  /** An area, or '' for all. */
  area: string;
  /** A month `YYYY-MM`, or '' for all. A document without a day is in no month. */
  month: string;
  /** A tag of the documents, or '' for all. */
  tag: string;
}

export const NO_REPORT_FILTER: ReportFilter = { text: '', area: '', month: '', tag: '' };

/** The words as the engine takes them (`search`): one line, at most 200 characters; '' when there is nothing to ask. */
export function searchWords(text: string): string {
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, 200).join('').trim();
}

/** The documents the filter lets through, in the order of the engine. `inText` holds the ids the engine found the words
 * in (title, tags or text); they pass the words whatever the line of the list says. */
export function filterReports(
  items: readonly ReportEntry[],
  filter: ReportFilter,
  inText: ReadonlySet<string> = new Set(),
): ReportEntry[] {
  const words = filter.text.toLowerCase().split(/\s+/).filter((w) => w !== '');
  return items.filter((r) => {
    if (filter.area !== '' && r.area !== filter.area) return false;
    if (filter.month !== '' && (r.date ?? '').slice(0, 7) !== filter.month) return false;
    if (filter.tag !== '' && !r.tags?.includes(filter.tag)) return false;
    if (inText.has(r.id)) return true;
    const hay = `${r.title}\n${r.id}\n${(r.tags ?? []).join('\n')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * The month the list starts with: the one of the document `chosen` that is read already, else the current one, else (a
 * month just begun) the newest that has a document. '' when no document has a day.
 */
export function startMonth(items: readonly ReportEntry[], today: string, chosen = ''): string {
  const of = (r: ReportEntry | undefined): string => (r?.date ?? '').slice(0, 7);
  const read = of(items.find((r) => r.id === chosen));
  if (read !== '') return read;
  const now = today.slice(0, 7);
  let newest = '';
  for (const r of items) {
    const month = of(r);
    if (month === now) return now;
    if (month > newest) newest = month;
  }
  return newest;
}

/** The title as a line of the list shows it: without the backticks of code, which only the reader draws. */
export const plainTitle = (title: string): string => title.replace(/`([^`]+)`/g, '$1');

/** The areas, months and tags the documents have, for the choices of the filter: areas and tags by name, months newest
 * first. */
export function reportChoices(items: readonly ReportEntry[]): { areas: string[]; months: string[]; tags: string[] } {
  const tags = new Set<string>();
  const areas = new Set<string>();
  const months = new Set<string>();
  for (const r of items) {
    areas.add(r.area);
    for (const tag of r.tags ?? []) tags.add(tag);
    if (r.date) months.add(r.date.slice(0, 7));
  }
  return {
    areas: [...areas].toSorted(),
    months: [...months].toSorted().toReversed(),
    tags: [...tags].toSorted(),
  };
}
