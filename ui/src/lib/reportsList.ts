// The list of the tab Documents: the filter by words, area and month over the engine's `tasks.reports` (newest first,
// as the engine orders them). Pure, so the view only draws.

import type { ReportEntry } from './contract';

export interface ReportFilter {
  /** Words that the title or the id must hold, any case. */
  text: string;
  /** An area, or '' for all. */
  area: string;
  /** A month `YYYY-MM`, or '' for all. A document without a day is in no month. */
  month: string;
}

export const NO_REPORT_FILTER: ReportFilter = { text: '', area: '', month: '' };

/** The documents the filter lets through, in the order of the engine. */
export function filterReports(items: readonly ReportEntry[], filter: ReportFilter): ReportEntry[] {
  const words = filter.text.toLowerCase().split(/\s+/).filter((w) => w !== '');
  return items.filter((r) => {
    if (filter.area !== '' && r.area !== filter.area) return false;
    if (filter.month !== '' && (r.date ?? '').slice(0, 7) !== filter.month) return false;
    const hay = `${r.title}\n${r.id}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The title as a line of the list shows it: without the backticks of code, which only the reader draws. */
export const plainTitle = (title: string): string => title.replace(/`([^`]+)`/g, '$1');

/** The areas and the months the documents have, for the choices of the filter: areas by name, months newest first. */
export function reportChoices(items: readonly ReportEntry[]): { areas: string[]; months: string[] } {
  const areas = new Set<string>();
  const months = new Set<string>();
  for (const r of items) {
    areas.add(r.area);
    if (r.date) months.add(r.date.slice(0, 7));
  }
  return { areas: [...areas].toSorted(), months: [...months].toSorted().toReversed() };
}
