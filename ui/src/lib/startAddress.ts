// Where the page opens: the address names a task or a card shown alone, or a view with what is open in it. Both starts
// of the page (main.ts, main.web.ts) read it here, once, in the same turn in which they draw the page and hand the
// address to the history (`trackHistory`). Read when the script starts, a link opened in the tab or Back while the
// words load (or, in the web variant, while the folder is chosen) would be lost: the page showed the place of before,
// the address named another.

import { placeOf } from 'appkit-ui/nav';
import type { App } from './app.svelte';
import { placeAddress } from './history';
import { missingLearnView } from './learnViews';
import { routedAlone, routedIntent, routedTask, standsAlone } from './route';
import { routedCard } from './statsCards';

/** What the start asks of the app. */
export type StartApp = Pick<App, 'openPlace' | 'openMissingLearnView' | 'openRoute' | 'openCardRoute' | 'openIntentRoute'>;

type Address = { pathname: string; search: string; hash: string };

/** Go to the view (and the task open in it) `location` names; false when it names none. */
function openPlaceOf(app: Pick<App, 'openPlace'>, location: Address): boolean {
  const place = placeOf(placeAddress(location, () => false));
  if (place === null) return false;
  app.openPlace(place.view, place.selectedId, place.filter, {
    ...(place.full ? { full: true } : {}),
    ...(place.plan !== undefined ? { plan: place.plan } : {}),
    ...(place.sort !== undefined ? { sort: place.sort } : {}),
    ...(place.report !== undefined ? { report: place.report } : {}),
    ...(place.rule !== undefined ? { rule: place.rule } : {}),
    ...(place.file !== undefined ? { file: place.file } : {}),
    ...(place.path !== undefined && place.path !== '' ? { path: place.path } : {}),
    ...(place.item !== undefined ? { item: place.item } : {}),
    ...(routedAlone(location.hash) && standsAlone(place.view) ? { alone: true } : {}),
  });
  return true;
}

/**
 * Go to the place a pairing link names that was pasted into the open tab, once its code left the address
 * (`takePairingCode` with `keepRoute`). The history does not: it sees the address while the code is still in it, and
 * leaves such an address to the pairing; taking the code out is no event. Without this the page stayed where it was
 * and wrote its old place over the one the link named. False when the address names no place.
 */
export function openPastedPlace(app: Pick<App, 'openPlace'>, location: Address): boolean {
  return openPlaceOf(app, location);
}

/** Open what `location` names now; an address that names nothing leaves the app as it is. */
export function openStartAddress(app: StartApp, location: Address): void {
  // A view (and the task open in it): a link opened in a new tab, a reload.
  const place = openPlaceOf(app, location);
  // A view of the tab Learning plans that is planned but not built yet: the page shows where such a link lands.
  const missing = place ? null : missingLearnView(location.hash);
  if (missing !== null) app.openMissingLearnView(missing);
  // A window a task was detached into names the task in the fragment (route.ts).
  const task = routedTask(location.hash);
  if (task !== null) app.openRoute(task);
  // Another app asked for "Paste an intent" (`tasks-desktop open --intent`, route.ts).
  if (routedIntent(location.hash)) app.openIntentRoute();
  // A window a card of the statistics was opened in names the card in the fragment (statsCards.ts).
  const card = routedCard(location.hash);
  if (card !== null) app.openCardRoute(card);
}
