// Views that show the same thing from another side stand as one view: one entry in the menu and, in the page, a strip of
// inner tabs (FamilyTabs.svelte). Every view keeps its id, so an address or a key from before opens the page on the tab
// of that view. The tables of the menu (viewTabMenu.ts, officeViews.ts, learnViews.ts) still name every view with what
// it needs; `oneEntryEach` folds what they offer. The palette names the inner tabs one by one.

export type FamilyId = 'stats' | 'time' | 'badges' | 'knowledge';

export interface ViewFamily {
  id: FamilyId;
  /** The views of the family in the order of the inner tabs; the first one offered is where the menu leads. */
  views: readonly string[];
  /** The views are sections of one page: no strip, and the page names itself alone. */
  onePage?: true;
}

export const VIEW_FAMILIES: readonly ViewFamily[] = [
  { id: 'stats', views: ['stats', 'statsareas', 'statshistory', 'statsfigures'] },
  { id: 'time', views: ['calendar', 'taskcalendar', 'timeline'] },
  // two short lists about one thing: the rewards are a section below the badges (BadgesPage.svelte)
  { id: 'badges', views: ['badges', 'rewards'], onePage: true },
  { id: 'knowledge', views: ['evidence', 'learnnotes'] },
];

/** The family `view` belongs to, or null for a view that stands alone. */
export function familyOf(view: string): ViewFamily | null {
  return VIEW_FAMILIES.find((f) => f.views.includes(view)) ?? null;
}

/** Of the entries a menu offers, the first of each family and every view that stands alone, in their order. */
export function oneEntryEach<T>(entries: readonly T[], viewOf: (entry: T) => string | null): T[] {
  const seen = new Set<FamilyId>();
  return entries.filter((entry) => {
    const view = viewOf(entry);
    const family = view === null ? null : familyOf(view);
    if (family === null) return true;
    if (seen.has(family.id)) return false;
    seen.add(family.id);
    return true;
  });
}
