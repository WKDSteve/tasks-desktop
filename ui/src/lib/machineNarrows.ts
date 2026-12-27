// Which pages, and which cards of the statistics, follow the chosen machine. The choice is offered only there; a page
// with nothing that follows says so (MachineNotice), so its numbers are never read as those of the chosen one.

import type { StatsCard } from './statsCards';
import { numberTile, shownTiles, type TilePrefs } from './statsTiles';
import { cardsOf, isStatsView } from './statsViews';

/** What of the statistics decides which of their cards follow. */
export interface NarrowingStats {
  /** The one card of a window of its own, else null. */
  statsCard: StatsCard | null;
  /** A folded card draws nothing, so nothing of it follows. */
  statsFolded: readonly StatsCard[];
  statsTiles: TilePrefs;
  can(capability: string): boolean;
}

/** What a page asks of the app to answer this. */
export interface NarrowingPage extends NarrowingStats {
  view: string;
  showFinished: boolean;
  hiddenTiles: readonly string[];
  /** The task calendar shows the finished tasks. */
  calendarFinished: boolean;
  /** The timeline is in the mode "actual", which draws the finished tasks. */
  timelineActual: boolean;
  /** The finished tasks with an open or red CI that the overview of Today counts; `null` when it cannot. */
  ciOpen: number | null;
}

/**
 * The cards of a view of the statistics that follow: the period, the tile of the finished tasks among the numbers (not
 * when the person took it away) and their column in the table of the areas. The bars, the history and the sums count
 * what is open or know no machine.
 */
export function followingCards(view: string, stats: NarrowingStats): StatsCard[] {
  const alone = stats.statsCard;
  const drawn = alone !== null ? [alone] : cardsOf(view).filter((card) => !stats.statsFolded.includes(card));
  return drawn.filter((card) => {
    if (card === 'activity') return stats.can('activity');
    if (card === 'table') return stats.can('finished');
    if (card === 'figures') return stats.can('finished') && shownTiles(stats.statsTiles, [numberTile('finished')]).length > 0;
    return false;
  });
}

export function pageNarrows(page: NarrowingPage): boolean {
  const finished = page.can('finished');
  if (isStatsView(page.view)) return followingCards(page.view, page).length > 0;
  switch (page.view) {
    case 'done':
    case 'machines':
      return true;
    case 'list':
      return page.showFinished && finished;
    case 'today':
      // the tile of the day, and the link of the overview that counts the finished tasks with an open or red CI
      return !page.hiddenTiles.includes('daily') || (!page.hiddenTiles.includes('counts') && page.ciOpen !== null);
    case 'taskcalendar':
      return page.calendarFinished && finished;
    case 'timeline':
      return page.timelineActual && finished;
    default:
      return false;
  }
}
