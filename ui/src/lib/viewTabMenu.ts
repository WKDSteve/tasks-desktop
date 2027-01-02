// The tab "View" of the menu bar: the views of the page in groups, as the concept of the menu orders them (tasks-vault,
// ALL/Menue-Struktur-tasks-desktop-Konzept-2026-11-23.md). The groups are data: a group changes from a section to a
// submenu (or back) by one word here. A view that is not offered (the engine does not serve it, the variant has not
// got it) is left out, not greyed; a submenu is shown from two views on, with one it becomes a plain entry, with none
// it is missing. The rule that turns the groups into entries is the kit's (appkit-ui/viewTabMenu); what is here is this
// app's: the groups as data, and what a view needs. The learning plans (learnViews.ts) and the appointments
// (officeViews.ts: meetings, calendar, timeline, reminders) have a tab of their own.

import { groupsOfTab, isViewOfGroups, type ViewFacts, type ViewGroup, type ViewTab } from 'appkit-ui/viewTabMenu';

export type ViewGroupId = 'daily' | 'plan' | 'check' | 'stats' | 'past' | 'more';

/** The three tabs the views are spread over: View (the daily ones and More), Plan and Check. */
export type ViewTabId = 'view' | 'plan' | 'check';

/**
 * What a view needs: a capability of the engine (`views`, `projects`, `history`, `finished`; `reorder` as `usable`), or
 * `machine-actions`, the hub can run machine actions (git, gh: not in the web variant).
 */
export type ViewNeed = string;

/** The need that stands for "the hub can run machine actions". */
export const MACHINE = 'machine-actions';
/** The need that stands for "the person switched the short report on, and this page can say something" (`briefOffered`). */
export const BRIEF = 'brief';

type Group = ViewGroup<string, ViewNeed, ViewGroupId>;

/**
 * The tabs and their groups, in the order of the menu. View keeps the daily views and, in a submenu More, what fits no
 * other tab (the saved views and the repos). Plan holds the views that look ahead, Check those that look back and
 * judge. A view that fits no tab yet belongs in More.
 */
export const VIEW_TABS: readonly ViewTab<string, ViewNeed, ViewGroupId, ViewTabId>[] = [
  {
    id: 'view',
    groups: [
      { id: 'daily', form: 'section', views: [{ id: 'today' }, { id: 'list' }, { id: 'board', usable: 'reorder' }, { id: 'inbox' }] },
      {
        id: 'more',
        form: 'submenu',
        views: [{ id: 'views', needs: ['views'] }, { id: 'repos' }, { id: 'repostatus', needs: [MACHINE] }],
      },
    ],
  },
  { id: 'plan', groups: [{ id: 'plan', form: 'bare', views: [{ id: 'plan' }, { id: 'workorder', needs: ['work_order'] }, { id: 'tree', needs: ['projects'] }, { id: 'cross' }] }] },
  {
    id: 'check',
    groups: [
      { id: 'check', form: 'bare', views: [{ id: 'abnahme' }, { id: 'decisions', needs: ['decisions'] }] },
      // The statistics cut into views of their own (statsViews.ts): the overview draws every card, the others a part. The
      // menu shows them as one entry (viewFamilies.ts), so the group needs no heading.
      {
        id: 'stats',
        form: 'bare',
        views: [{ id: 'stats' }, { id: 'statsareas' }, { id: 'statshistory', needs: ['history'] }, { id: 'statsfigures' }, { id: 'machines', needs: ['machines'] }],
      },
      { id: 'past', form: 'section', views: [{ id: 'brief', needs: [BRIEF] }, { id: 'done', needs: ['finished'] }] },
    ],
  },
];

/** Every group of every tab. */
export const VIEW_GROUPS: readonly Group[] = VIEW_TABS.flatMap((t) => t.groups);

/** The groups of tab `id`. */
export const groupsOf = (id: ViewTabId): readonly Group[] => groupsOfTab(VIEW_TABS, id);

/** What decides which views are offered: the capabilities of the engine and whether the hub runs machine actions. */
export const viewFacts = (can: (capability: string) => boolean, machine: boolean, brief = false): ViewFacts<ViewNeed> => ({
  can: (need) => (need === MACHINE ? machine : need === BRIEF ? brief : can(need)),
});

/** Whether `view` is a view of this tab (and not of the learning plans or one the page keeps to itself). */
export const isMenuView = (view: string, groups: readonly Group[] = VIEW_GROUPS): boolean => isViewOfGroups(view, groups);
