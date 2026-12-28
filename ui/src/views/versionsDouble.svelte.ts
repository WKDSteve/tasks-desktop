// The part of the page the window "Versions" needs, for its test: a state it can close.
import type { About } from '../lib/about';

export function versionsDouble(readAbout: () => Promise<About>) {
  let versionsOpen = $state(false);
  return {
    lang: 'en',
    mode: null,
    readAbout,
    get versionsOpen() {
      return versionsOpen;
    },
    set versionsOpen(open: boolean) {
      versionsOpen = open;
    },
  };
}
