// The views of the statistics: each draws its cards, and all of them stand in the tab Check, between the acceptance and
// the finished tasks; a view the engine cannot serve is left out (not greyed).
import { describe, expect, it } from 'vitest';
import { cardsOf, isStatsView, STATS_VIEWS } from './statsViews';
import { STATS_CARDS } from './statsCards';
import { viewMenu } from 'appkit-ui/viewTabMenu';
import { groupsOf, isMenuView, viewFacts } from './viewTabMenu';
import { ROUTED_VIEWS } from './route';
import { START_VIEWS } from './defaults';

const facts = (caps: string[]) => viewFacts((c) => caps.includes(c), true);

describe('statsViews', () => {
  it('draws every card in the overview and some in the other views', () => {
    expect(cardsOf('stats')).toEqual(STATS_CARDS);
    expect(cardsOf('statsareas')).toEqual(['chart', 'table', 'sums']);
    expect(cardsOf('statshistory')).toEqual(['history', 'activity']);
    expect(cardsOf('statsfigures')).toEqual(['figures']);
    expect(cardsOf('list')).toEqual([]);
    // every card is drawn by a view of its own besides the overview
    const elsewhere = STATS_VIEWS.filter((v) => v !== 'stats').flatMap((v) => cardsOf(v));
    expect([...elsewhere].sort()).toEqual([...STATS_CARDS].sort());
  });

  it('stands in the tab Check as a section between the acceptance and the finished tasks', () => {
    expect(viewMenu(facts(['history', 'finished']), groupsOf('check'))).toEqual([
      { kind: 'view', id: 'abnahme', disabled: false },
      { kind: 'section', group: 'stats' },
      { kind: 'view', id: 'stats', disabled: false },
      { kind: 'view', id: 'statsareas', disabled: false },
      { kind: 'view', id: 'statshistory', disabled: false },
      { kind: 'view', id: 'statsfigures', disabled: false },
      { kind: 'section', group: 'past' },
      { kind: 'view', id: 'done', disabled: false },
    ]);
  });

  it('leaves the history and the finished tasks out, not greyed, when the engine cannot serve them', () => {
    expect(viewMenu(facts([]), groupsOf('check'))).toEqual([
      { kind: 'view', id: 'abnahme', disabled: false },
      { kind: 'section', group: 'stats' },
      { kind: 'view', id: 'stats', disabled: false },
      { kind: 'view', id: 'statsareas', disabled: false },
      { kind: 'view', id: 'statsfigures', disabled: false },
    ]);
  });

  it('is a menu view that can be routed and started on', () => {
    for (const id of STATS_VIEWS) {
      expect(isMenuView(id)).toBe(true);
      expect(ROUTED_VIEWS).toContain(id);
      expect(START_VIEWS).toContain(id);
    }
    expect(isStatsView('done')).toBe(false);
    expect(isStatsView('toString')).toBe(false);
  });
});
