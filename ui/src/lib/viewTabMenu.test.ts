// The tab View: the groups of views in the order of the concept, a submenu from two offered views on, one view plain,
// none missing, the capabilities that leave a view out (or grey it), and the web variant without the repo status.
import { describe, expect, it } from 'vitest';
import { viewMenu, type ViewFacts, type ViewGroup } from 'appkit-ui/viewTabMenu';
import { groupsOf, isMenuView, viewFacts, VIEW_GROUPS, VIEW_TABS, type ViewNeed, type ViewTabId } from './viewTabMenu';

const facts = (caps: string[], machine = true): ViewFacts<ViewNeed> => viewFacts((c) => caps.includes(c), machine);
const shape = (f: ViewFacts<ViewNeed>, groups: readonly ViewGroup[] = VIEW_GROUPS) =>
  viewMenu(f, groups).map((e) =>
    e.kind === 'section' ? `§${e.group}` : e.kind === 'view' ? e.id : `${e.group}▸${e.views.map((v) => v.id).join(',')}`,
  );

const tab = (id: ViewTabId, f: ViewFacts<ViewNeed>) => shape(f, groupsOf(id));

describe('viewTabMenu', () => {
  it('spreads the views over View, Plan and Check as Stefan asked', () => {
    const f = facts(['finished', 'views', 'reorder', 'projects', 'history', 'decisions', 'work_order']);
    expect(tab('view', f)).toEqual(['§daily', 'today', 'list', 'board', 'inbox', 'more▸views,repos,repostatus']);
    expect(tab('plan', f)).toEqual(['plan', 'workorder', 'tree', 'cross']);
    // Check: the acceptance, the decisions of the sessions (only with an engine that keeps them), the views of the statistics (statsViews.ts; the menu shows them as one entry, viewFamilies.ts), then the finished tasks.
    expect(tab('check', f)).toEqual(['abnahme', 'decisions', 'stats', 'statsareas', 'statshistory', 'statsfigures', '§past', 'done']);
    expect(VIEW_TABS.map((t) => t.id)).toEqual(['view', 'plan', 'check']);
  });

  it('offers the project tree only with projects, the history of the statistics only with history, the finished view only with finished', () => {
    expect(tab('plan', facts([]))).toEqual(['plan', 'cross']);
    expect(tab('check', facts([]))).toEqual(['abnahme', 'stats', 'statsareas', 'statsfigures']);
  });

  it('turns More into a plain entry with one view and leaves it out with none', () => {
    // No saved views, no machine actions (web): More holds the repos only.
    expect(tab('view', facts([], false))).toEqual(['§daily', 'today', 'list', 'board', 'inbox', 'repos']);
    const none: ViewGroup[] = [{ id: 'more', form: 'submenu', views: [{ id: 'x', needs: ['nope'] }] }];
    expect(shape(facts([]), none)).toEqual([]);
  });

  it('keeps the board in the menu greyed without reorder, as it was', () => {
    const board = viewMenu(facts([]), groupsOf('view'))
      .flatMap((e) => (e.kind === 'view' ? [e] : []))
      .find((e) => e.id === 'board');
    expect(board?.disabled).toBe(true);
    expect(viewMenu(facts(['reorder']), groupsOf('view')).find((e) => e.kind === 'view' && e.id === 'board')).toMatchObject({ disabled: false });
  });

  it('offers the short report only when the page says so, with or without machine actions', () => {
    const has = (machine: boolean, brief: boolean) => viewMenu(viewFacts(() => true, machine, brief), groupsOf('check')).some((e) => e.kind === 'view' && e.id === 'brief');
    expect([has(true, true), has(true, false), has(false, true)]).toEqual([true, false, true]);
  });

  it('knows which views belong to which tab', () => {
    expect(isMenuView('stats')).toBe(true);
    expect(isMenuView('stats', groupsOf('check'))).toBe(true);
    expect(isMenuView('stats', groupsOf('plan'))).toBe(false);
    expect(isMenuView('calendar')).toBe(false);
    expect(isMenuView('learn')).toBe(false);
    expect(VIEW_GROUPS.flatMap((g) => g.views.map((v) => v.id))).toHaveLength(20);
  });
});
