import { describe, expect, it } from 'vitest';
import { ROUTED_VIEWS } from './route';
import { AREAS, areaOf, railOf, startOf, tabsOf } from './shellAreas';
import { VIEW_FAMILIES } from './viewFamilies';

const all = new Set<string>(ROUTED_VIEWS);
const without = (...ids: string[]): Set<string> => new Set([...all].filter((id) => !ids.includes(id)));
const ids = (tabs: { id: string }[]): string[] => tabs.map((t) => t.id);

describe('the areas of the rail', () => {
  it('hold every view of the page exactly once', () => {
    const inTabs = AREAS.flatMap((a) => a.views.flatMap((v) => VIEW_FAMILIES.find((f) => f.views.includes(v.id))?.views ?? [v.id]));
    expect(inTabs.toSorted()).toEqual([...ROUTED_VIEWS].toSorted());
  });

  it('name a family by its first view, so that the tab keeps its id', () => {
    for (const { views } of VIEW_FAMILIES) expect(AREAS.flatMap((a) => ids([...a.views])).filter((id) => views.includes(id))).toEqual([views[0]]);
  });

  it('know the area of a view, also of one inside a family, and of none', () => {
    expect(areaOf('list')).toBe('tasks');
    expect(areaOf('timeline')).toBe('office');
    expect(areaOf('rewards')).toBe('learning');
    expect(areaOf('lookup')).toBe('documents');
    expect(areaOf('nowhere')).toBeNull();
  });

  it('are left out without a view, and lead to the first one or the one left last', () => {
    expect(ids(railOf(all))).toEqual(['tasks', 'plan', 'review', 'office', 'lists', 'documents', 'learning']);
    expect(railOf(new Set(['list', 'lookup']))).toEqual([
      { id: 'tasks', view: 'list' },
      { id: 'documents', view: 'lookup' },
    ]);
    const kept = { tasks: 'repos', office: 'timeline', plan: 'list' } as const;
    const views = Object.fromEntries(railOf(all, kept).map((r) => [r.id, r.view]));
    // a view left under "More" or inside a family counts; one of another area does not
    expect(views).toMatchObject({ tasks: 'repos', office: 'timeline', plan: 'plan' });
    expect(railOf(without('repos'), kept)[0]).toEqual({ id: 'tasks', view: 'today' });
  });
});

describe('the tabs of an area', () => {
  it('keep the rare views under More until one of them is shown', () => {
    const calm = tabsOf('tasks', all, 'list');
    expect(ids(calm.fixed)).toEqual(['today', 'list', 'board', 'inbox']);
    expect(ids(calm.more)).toEqual(['views', 'repos', 'repostatus']);
    const shown = tabsOf('tasks', all, 'repos');
    expect(ids(shown.fixed)).toEqual(['today', 'list', 'board', 'inbox', 'repos']);
    expect(ids(shown.more)).toEqual(['views', 'repostatus']);
  });

  it('are one for a family, with the first view of it that is offered', () => {
    expect(tabsOf('office', all, 'timeline').fixed[1]).toEqual({ id: 'calendar', view: 'calendar' });
    expect(tabsOf('learning', without('evidence'), 'learn').fixed).toContainEqual({ id: 'evidence', view: 'learnnotes' });
    expect(ids(tabsOf('learning', without('badges', 'rewards'), 'learn').fixed)).not.toContain('badges');
  });
});

it('a view opens with the bars it needs, one of a family as its tab', () => {
  expect(startOf('inbox')).toEqual({ side: true, inspector: true });
  expect(startOf('board')).toEqual({ side: false, inspector: false });
  expect(startOf('statshistory')).toEqual({ side: true, inspector: false });
  expect(startOf('nowhere')).toEqual({ side: false, inspector: false });
});
