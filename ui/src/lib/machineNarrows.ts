// Which pages follow the chosen machine. A page that does not says so (MachineNotice), so its numbers are never read as
// those of the chosen one; a page of the statistics offers the choice where one of its cards follows it.

import { cardsOf, isStatsView } from './statsViews';

/** What a page asks of the app to answer this. */
export interface NarrowingPage {
  view: string;
  showFinished: boolean;
  hiddenTiles: readonly string[];
  /** The task calendar shows the finished tasks. */
  calendarFinished: boolean;
  /** The timeline is in the mode "actual", which draws the finished tasks. */
  timelineActual: boolean;
  can(capability: string): boolean;
}

/** Whether these cards of the statistics hold one that follows: the period, the tile and the column of the finished. */
export function statsFollow(cards: readonly string[], can: (capability: string) => boolean): boolean {
  return (cards.includes('activity') && can('activity')) || ((cards.includes('table') || cards.includes('figures')) && can('finished'));
}

export function pageNarrows(page: NarrowingPage): boolean {
  const finished = page.can('finished');
  if (isStatsView(page.view)) return statsFollow(cardsOf(page.view), (c) => page.can(c));
  switch (page.view) {
    case 'done':
    case 'machines':
      return true;
    case 'list':
      return page.showFinished && finished;
    case 'today':
      return !page.hiddenTiles.includes('daily');
    case 'taskcalendar':
      return page.calendarFinished && finished;
    case 'timeline':
      return page.timelineActual && finished;
    default:
      return false;
  }
}
