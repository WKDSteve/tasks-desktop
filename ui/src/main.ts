// The entry of the page the hub serves: it takes the pairing code out of the address, builds the state of the app
// against the hub, loads the language of the page and mounts `App`.

import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { Hub } from './lib/api';
import { App as AppState, TOKEN_KEY, type Env } from './lib/app.svelte';
import { indexedDbStore } from './lib/cache';
import { browserNotifier } from './lib/deskNotice';
import { copyText, printSheet, saveText } from './lib/exportDom';
import { loadLang, translate } from './lib/i18n';
import { trackHistory } from './lib/trackHistory.svelte';
import { followTaskRoute } from './lib/followRoute.svelte';
import { placeAddress } from './lib/history';
import { takeInjected } from './lib/inject';
import { routedTask } from './lib/route';
import { missingLearnView } from './lib/learnViews';
import { routedCard } from './lib/statsCards';
import { askForSession, shareSession, type ChannelLike } from 'appkit-ui/handoff';
import { placeOf } from 'appkit-ui/nav';
import { takePairingCode } from 'appkit-ui/pair';
import { installTooltips } from 'appkit-ui/tooltip';

// The native window has no address bar: its shell hands the code over as `window.__TASKS_PAIR`
// (an initialization script). The page takes it once and removes it.
const injected = takeInjected(window, '__TASKS_PAIR');

// The code leaves the address bar before anything else happens; the place of the page in the fragment stays (a reload,
// a link opened in a new tab: history.ts).
const code = takePairingCode(window.location, window.history, injected, { keepRoute: true });
// A window a task was detached into names the task in the fragment (route.ts).
const routed = routedTask(window.location.hash);
// A window a card of the statistics was opened in names the card in the fragment (statsCards.ts).
const routedStats = routedCard(window.location.hash);
// A view (and the task open in it) named by the address: a link opened in a new tab, a reload.
const place = placeOf(placeAddress(window.location, () => false));

// The tabs of the page hand their session to a new one (appkit-ui/handoff). A browser without the channel pairs as before.
let channel: ChannelLike | null = null;
try {
  channel = new BroadcastChannel(`${TOKEN_KEY}.handoff`);
} catch {
  channel = null;
}

const fetchFn: typeof fetch = (input, init) => window.fetch(input, init);
const env: Env = {
  hub: new Hub(fetchFn),
  cache: indexedDbStore(window.indexedDB),
  session: window.sessionStorage,
  prefs: window.localStorage,
  preferredLanguages: navigator.languages,
  now: () => Date.now(),
  fetchFn,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  reload: () => window.location.reload(),
  visible: () => document.visibilityState !== 'hidden',
  hasFocus: () => document.hasFocus(),
  notify: browserNotifier(window),
  // The same page in a new window. Not `noopener`: the browser then gives the new window a copy of this tab's
  // session storage, and with it the session (it is paired without a new code).
  openWindow: (route) => window.open(`${window.location.pathname}${window.location.search}${route}`, '_blank') !== null,
  ...(channel
    ? {
        askSession: (onLate) =>
          askForSession({
            channel: channel as ChannelLike,
            random: () => crypto.getRandomValues(new Uint8Array(16)),
            setTimeout: (run, ms) => window.setTimeout(run, ms),
            clearTimeout: (handle) => window.clearTimeout(handle as number),
            ...(onLate ? { onLate } : {}),
          }),
      }
    : {}),
  out: {
    save: (name, text, type) => saveText(document, name, text, type),
    copy: (text) => copyText(navigator.clipboard, text),
    // the kit's writer of a rich text, loaded with the copy (it comes with the Markdown parser)
    copyAs: async (payload) => (await import('appkit-ui/copy')).writeCopy(navigator.clipboard, payload),
    print: (sheet) => printSheet(document, window, sheet),
  },
};

const state = new AppState(env);
if (place !== null) state.openPlace(place.view, place.selectedId, place.filter, {
    ...(place.plan !== undefined ? { plan: place.plan } : {}),
    ...(place.sort !== undefined ? { sort: place.sort } : {}),
    ...(place.report !== undefined ? { report: place.report } : {}),
    ...(place.rule !== undefined ? { rule: place.rule } : {}),
    ...(place.file !== undefined ? { file: place.file } : {}),
  });
// A view of the tab Learning plans that is planned but not built yet: the page shows where such a link lands.
const missingLearn = place === null ? missingLearnView(window.location.hash) : null;
if (missingLearn !== null) state.openMissingLearnView(missingLearn);
if (routed !== null) state.openRoute(routed);
if (routedStats !== null) state.openCardRoute(routedStats);
if (channel) {
  shareSession({
    channel,
    token: () => {
      try {
        return window.sessionStorage.getItem(TOKEN_KEY);
      } catch {
        return null;
      }
    },
    live: () => state.stream.open,
  });
}
// The words of the page's language come before anything is drawn: no key stands in for a word. Only this language is
// loaded; the other comes when the person switches (i18n.ts). Should even this fail, the page still starts, with keys.
// Not a top-level await: the bundler would then keep every module that a lazy chunk shares with the start out of the
// main chunk (a lazy chunk must not wait for the entry), and the start would be made of fifty small files.
void loadLang(state.lang)
  .catch(() => {
    // drawn with the keys; a reload tries again
  })
  .then(() => {
    // The popup is the kit's; the name of its region is this page's word, in the page's language.
    installTooltips(document, window, { regionLabel: () => translate(state.lang, 'hint.region') });
    mount(App, { target: document.getElementById('app') as HTMLElement, props: { app: state, code } });
    // the explanations of the popups after the first paint; a failed load tries again when the connection or the tab is back
    state.loadHints();
    window.addEventListener('online', () => state.loadHints());
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && state.loadHints());

    // Back and Forward of the browser walk through the views and the open tasks.
    trackHistory(state, window);
    // A window of one task lets go of its fragment when it lets go of the task.
    followTaskRoute(state, window);
  });

// A link from `tasks-desktop link` pasted into a tab that is already open changes only the fragment: no reload.
window.addEventListener('hashchange', () => {
  // A place typed into the address is not the pairing's: it stays (the history goes to it).
  const later = takePairingCode(window.location, window.history, undefined, { keepRoute: true });
  if (later) state.offerCode(later);
  // A link to a view of the tab Learning plans not built yet: the history knows no such place and leaves it.
  const missing = missingLearnView(window.location.hash);
  if (missing !== null) state.openMissingLearnView(missing);
});
