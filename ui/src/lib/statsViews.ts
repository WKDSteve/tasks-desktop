// The statistics cut into views of their own, shown in a section of the tab Check (viewTabMenu.ts): the overview (every
// card, as before), the areas (the bars and their table), the history and the figures. The views of the statistics are
// one view drawn with fewer cards: they share the filter, the field the bars are cut up by and the layout (`stats` of
// `LAYOUT_VIEWS`).

import type { StatsCard } from './statsCards';

/** The views of the statistics and the cards each of them draws, in the order of the menu. */
export const STATS_VIEW_CARDS = {
  stats: ['chart', 'figures', 'worth', 'age', 'history', 'activity', 'table', 'sums'],
  statsareas: ['chart', 'table', 'sums'],
  statshistory: ['history', 'activity'],
  statsfigures: ['figures', 'worth', 'age'],
} as const satisfies Record<string, readonly StatsCard[]>;

export type StatsView = keyof typeof STATS_VIEW_CARDS;

export const STATS_VIEWS = Object.keys(STATS_VIEW_CARDS) as StatsView[];

export function isStatsView(view: string): view is StatsView {
  return Object.hasOwn(STATS_VIEW_CARDS, view);
}

/** The cards a view of the statistics draws (none for any other view). */
export function cardsOf(view: string): readonly StatsCard[] {
  return isStatsView(view) ? STATS_VIEW_CARDS[view] : [];
}
