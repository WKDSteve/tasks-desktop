// Every vitest file starts with both languages loaded: the page loads them on demand (i18n.ts), a test of a view or of
// the state switches the language and reads the words in the same tick. `i18n.lazy.test.ts` tests the loading itself
// on a fresh copy of the module.

import { vi } from 'vitest';
import { provideHints, provideLang, provideViewWords } from './lib/i18n';
import kitDe from 'appkit-ui/kit-words-de';
import kitEn from 'appkit-ui/kit-words-en';
import de from './lib/i18n-de';
import en from './lib/i18n-en';
import hintsDe from './lib/i18n-hints-de';
import hintsEn from './lib/i18n-hints-en';
import viewsDe from './lib/i18n-views-de';
import viewsEn from './lib/i18n-views-en';

provideLang('en', en, kitEn);
provideLang('de', de, kitDe);
provideHints('en', hintsEn);
provideHints('de', hintsDe);
provideViewWords('en', viewsEn);
provideViewWords('de', viewsDe);

// `vi.waitFor` waits for a state; its own limit is one second. A view loaded on demand (the board, the meeting page, a
// language) or a read of the double took longer than that on a busy machine, and the case that waited failed at random
// (tasks-desktop/vitest-unter-last-wechselnde-faelle-in-app-test-ts-und: a different few each full run). A green case
// returns as soon as its state is there, so a longer limit costs nothing but the time a red one takes to fail.
const WAIT_MS = 5_000;
const waitFor = vi.waitFor.bind(vi);
vi.waitFor = ((callback: Parameters<typeof vi.waitFor>[0], options?: Parameters<typeof vi.waitFor>[1]) =>
  waitFor(callback, typeof options === 'number' ? options : { timeout: WAIT_MS, ...options })) as typeof vi.waitFor;
