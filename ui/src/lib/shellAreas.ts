// The areas of the app in the rail, and of each area its tabs: which view stands fixed, which under "More", and what of
// the side bar and the inspector is open when a view is opened for the first time. As data, like the tables of the menu
// (viewTabMenu.ts, officeViews.ts, learnViews.ts, docViews.ts); those still say what a view needs, so what the engine
// does not serve is missing here too. The table follows tasks-vault,
// tasks-desktop/ROADMAP/nachschlagewerke/tasks-desktop-im-geruest-ansichten-reiter-rechter-bereich.md, section 2.
//
// Views of one family (viewFamilies.ts) are one tab: the table names its first view only, and the tab stands as long as
// one view of the family is offered.

import { familyOf } from './viewFamilies';

export type AreaId = 'tasks' | 'plan' | 'review' | 'office' | 'lists' | 'documents' | 'learning';

export interface AreaView {
  /** The name of the view in `#view=<id>`; of a family its first view. */
  id: string;
  /** Rarely needed: under "More", and the last tab of the row while it is the view shown. */
  more?: true;
  /** Open at first: the side bar, the inspector. After that what the person chose last holds. */
  side?: true;
  inspector?: true;
}

export interface Area {
  id: AreaId;
  views: readonly AreaView[];
}

export const AREAS: readonly Area[] = [
  {
    id: 'tasks',
    views: [
      { id: 'today' },
      { id: 'list', side: true },
      { id: 'board' },
      // without the inspector nothing can be sorted
      { id: 'inbox', side: true, inspector: true },
      { id: 'views', more: true, side: true },
      { id: 'repos', more: true },
      { id: 'repostatus', more: true },
    ],
  },
  { id: 'plan', views: [{ id: 'plan', side: true }, { id: 'workorder', side: true }, { id: 'tree', side: true }, { id: 'cross' }] },
  {
    id: 'review',
    views: [{ id: 'abnahme', side: true }, { id: 'decisions' }, { id: 'stats', side: true }, { id: 'machines' }, { id: 'done', side: true }, { id: 'brief', more: true }],
  },
  {
    id: 'office',
    views: [{ id: 'calendar', side: true }, { id: 'meetings', side: true }, { id: 'worktime', side: true }, { id: 'reminders' }, { id: 'contacts', side: true }],
  },
  { id: 'lists', views: [{ id: 'lists', side: true }] },
  {
    id: 'documents',
    views: [
      { id: 'reports', side: true, inspector: true },
      { id: 'references', side: true, inspector: true },
      { id: 'lookup', side: true },
    ],
  },
  {
    id: 'learning',
    views: [
      { id: 'learn' },
      { id: 'learnnext' },
      { id: 'learncards' },
      { id: 'paths', side: true },
      { id: 'pathmap' },
      { id: 'evidence', side: true },
      { id: 'badges' },
      { id: 'competences', more: true },
      { id: 'learnstats', more: true, side: true },
      { id: 'learntime', more: true, side: true },
    ],
  },
];

/** The views the tab of `id` stands for: its family, or the view alone. */
const membersOf = (id: string): readonly string[] => familyOf(id)?.views ?? [id];

const tabOf = (area: Area, view: string): AreaView | undefined => area.views.find((v) => membersOf(v.id).includes(view));

/** The area `view` belongs to, or null for a view no area has. */
export function areaOf(view: string): AreaId | null {
  return AREAS.find((a) => tabOf(a, view))?.id ?? null;
}

export interface Tab {
  /** The id of the tab in the table; the same whichever view of its family is shown. */
  id: string;
  /** The view it leads to: the first of its family that is offered. */
  view: string;
}

/**
 * The tabs of `area` with what is offered now: the fixed ones and those under "More". A view under "More" that is shown
 * stands as the last tab of the row and not under "More" as well.
 */
export function tabsOf(area: AreaId, offered: ReadonlySet<string>, shown: string): { fixed: Tab[]; more: Tab[] } {
  const fixed: Tab[] = [];
  const more: Tab[] = [];
  let last: Tab | null = null;
  for (const entry of AREAS.find((a) => a.id === area)!.views) {
    const members = membersOf(entry.id);
    const view = members.find((id) => offered.has(id));
    if (view === undefined) continue;
    const tab = { id: entry.id, view };
    if (!entry.more) fixed.push(tab);
    else if (members.includes(shown)) last = tab;
    else more.push(tab);
  }
  return { fixed: last === null ? fixed : [...fixed, last], more };
}

export interface RailEntry {
  id: AreaId;
  /** Where the area leads: the view left there last while it is offered, else its first tab. */
  view: string;
}

/** The areas of the rail: those with at least one view offered now. `left` is the view last shown in each area. */
export function railOf(offered: ReadonlySet<string>, left: Partial<Record<AreaId, string>> = {}): RailEntry[] {
  return AREAS.flatMap((area) => {
    const { fixed, more } = tabsOf(area.id, offered, '');
    const first = fixed[0] ?? more[0];
    if (!first) return [];
    const kept = left[area.id];
    return [{ id: area.id, view: kept !== undefined && offered.has(kept) && tabOf(area, kept) ? kept : first.view }];
  });
}

/** What is open when `view` is opened for the first time. */
export function startOf(view: string): { side: boolean; inspector: boolean } {
  const entry = AREAS.map((a) => tabOf(a, view)).find((v) => v !== undefined);
  return { side: entry?.side === true, inspector: entry?.inspector === true };
}
