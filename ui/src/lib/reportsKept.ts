// What the tab Documents had when it was left, for as long as the page is open: the list of each kind (shown at once
// when the tab is opened again, while the engine is asked anew) and the month the person chose. In memory only, by the
// app it belongs to: another vault is another page.

import type { ReportEntry } from './contract';

export interface KeptReports {
  items: ReportEntry[] | null;
  /** The month the person chose ('' for all); null while the view chooses. */
  month: string | null;
}

const kept = new WeakMap<object, Map<string, KeptReports>>();

/** What is kept of `kind` for `app`; what is written into it stays. */
export function keptReports(app: object, kind: string): KeptReports {
  let kinds = kept.get(app);
  if (!kinds) kept.set(app, (kinds = new Map()));
  let entry = kinds.get(kind);
  if (!entry) kinds.set(kind, (entry = { items: null, month: null }));
  return entry;
}
