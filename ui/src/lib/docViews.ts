// The tab "Documents" of the menu bar (decision E1 of the reports view, 2026-11-27): the reports of the vault
// (`<area>/ROADMAP/reports/`, written once for an occasion) and the reference works (`<area>/ROADMAP/nachschlagewerke/`,
// kept up to date), both read with the same reader. The views are data, like `officeViews.ts`; the tab is there only
// when the engine lists and reads them (capability `reports`).

export interface DocView {
  /** The name of the view in `#view=<id>` and in `View`. */
  id: 'reports' | 'references';
  /** The `kind` of the engine's `tasks.reports` the view lists. */
  kind: 'report' | 'reference';
}

/** The views of the tab in the order of the menu. */
export const DOC_VIEWS: readonly DocView[] = [
  { id: 'reports', kind: 'report' },
  { id: 'references', kind: 'reference' },
];

/** The capabilities of the engine the tab needs: the list and one document. */
export const DOC_NEEDS: readonly string[] = ['reports', 'report'];

/** Whether `view` is a view of the tab. */
export function isDocView(view: string): view is DocView['id'] {
  return DOC_VIEWS.some((v) => v.id === view);
}

/** The views of the tab the engine serves now: both or none. */
export function docMenu(can: (capability: string) => boolean): DocView['id'][] {
  return DOC_NEEDS.every((c) => can(c)) ? DOC_VIEWS.map((v) => v.id) : [];
}

/** The view a document of `kind` is read in. */
export function viewOfKind(kind: string): DocView['id'] {
  return kind === 'reference' ? 'references' : 'reports';
}
