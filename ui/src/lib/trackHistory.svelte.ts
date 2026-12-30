// Back and Forward of the browser walk through the views and the open tasks: `trackHistory` makes each change of the
// view or of the open task an entry of the history of the tab.

import type { NavHistory, NavWindow } from 'appkit-ui/nav';
import type { App } from './app.svelte';
import { installAppHistory, placeAddress } from './history';
import { leaveAddress, watchReplaced, type LateWindow } from './lateAddress';

/**
 * Make every change of the view or of the open task an entry of the history of the tab, with the place in the
 * address (history.ts); a change of the filter is written into the entry of the place.
 */
export function trackHistory(
  app: App,
  win: NavWindow & LateWindow & { history: NavHistory } & Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
): () => void {
  const watched = watchReplaced(win);
  const history = installAppHistory(
    app,
    {
      history: watched,
      addEventListener: (type, listener) => win.addEventListener(type, listener),
      removeEventListener: (type, listener) => win.removeEventListener(type, listener),
    },
    // A window of one task or of one card keeps the address it was opened with.
    placeAddress(win.location, () => app.oneTask || app.statsCard !== null, () => app.docAlone),
  );
  const stopEffect = $effect.root(() => {
    $effect(() => {
      // Only the place and what it keeps are watched; reading the list for it (a vanished task) happens untracked.
      void app.view;
      void app.selectedId;
      void app.peeking;
      void app.solo;
      void app.full;
      void app.statsCard;
      void app.filter;
      void app.planChoice;
      void app.pathChoice;
      void app.reportChoice;
      void app.ruleChoice;
      void app.reportFileChoice;
      void app.lookupChoice;
      void app.docAlone;
      void app.sort;
      void app.statsDim;
      void app.statsSort;
      history.sync();
    });
  });
  const onLeave = (): void => leaveAddress(win, () => history.flush(), watched.replaced);
  win.addEventListener('pagehide', onLeave);
  return () => {
    win.removeEventListener('pagehide', onLeave);
    stopEffect();
    history.stop();
  };
}
