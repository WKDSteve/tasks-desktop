// The side bar of an area: which sections stand in it, in which order, and which of them are open at first. As data,
// like the table of the areas (shellAreas.ts); what is in a section is drawn by views/SideTasks.svelte (Tasks, Learning),
// views/SidePlan.svelte (Plan), views/SideReview.svelte (Review), views/SideOffice.svelte (Office) and
// views/SideLists.svelte (Lists). What stands
// here does not stand in the view as well: the filter bar leaves out what the side bar of its area has (`inSide`).

import type { AreaId } from './shellAreas';

export type SideId = 'views' | 'filters' | 'areas' | 'tags' | 'plans' | 'projects' | 'warnings' | 'period' | 'cut' | 'month' | 'show' | 'people' | 'narrow' | 'lists';

export interface SideEntry {
  id: SideId;
  /** Folded at first: a long list that a glance does not need. */
  folded?: true;
}

const SIDES: Partial<Record<AreaId, readonly SideEntry[]>> = {
  tasks: [{ id: 'views' }, { id: 'filters' }, { id: 'areas', folded: true }, { id: 'tags', folded: true }],
  plan: [{ id: 'plans' }, { id: 'projects' }, { id: 'warnings', folded: true }],
  // which of them a view of the area has is said by the page (`sideHas` in App.svelte)
  review: [{ id: 'period' }, { id: 'cut' }, { id: 'areas' }],
  lists: [{ id: 'lists' }],
  // the lists of paths, evidence and notes are in the views (ListContent); every one of them follows the areas
  learning: [{ id: 'areas' }],
  office: [{ id: 'month' }, { id: 'show' }, { id: 'people' }, { id: 'narrow' }],
};

/** The sections of `area` that have something to show (`has`); none for an area without a side bar. */
export function sideOf(area: AreaId | null, has: (id: SideId) => boolean): SideEntry[] {
  return (area === null ? [] : (SIDES[area] ?? [])).filter(({ id }) => has(id));
}

/** Whether the side bar of `area` holds `id`, so that the view itself does not show it. */
export function inSide(area: AreaId | null, id: SideId): boolean {
  return area !== null && (SIDES[area]?.some((s) => s.id === id) ?? false);
}
