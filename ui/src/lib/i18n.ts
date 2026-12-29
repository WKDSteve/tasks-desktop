// A typed dictionary, German and English, and `Intl` for numbers and dates.
// The UI language is not the language of the data: titles stay as written.
//
// The words of each language are a chunk of their own (`i18n-en.ts`, `i18n-de.ts`), loaded on demand: the start of
// the page carries only the language it shows (about 190 kB less to parse), the other one comes when the person
// switches to it. `translate` stays synchronous; it reads the languages loaded so far. The page loads its language
// before it draws (`main.ts`, `main.web.ts`), and a switch shows the new language only once its words are there
// (`langSwitcher`), so no key ever stands in for a word. Two parts of a language come later: the explanations of the
// popups after the first paint (`loadHints`), and the words of the views that load on demand with the first of them
// (`loadViewWords`, asked for by `Lazy`; which words those are: i18n-split.ts). The words of the kit's own components
// come the same way, one language a chunk (`appkit-ui/kit-words-*`), together with the page's.

import { ago as kitAgo, formatNumber as kitFormatNumber, hintOf as kitHintOf, labelOf as kitLabelOf, lookup, pickLang, type KitKey } from 'appkit-ui/i18n';
import { shellTexts, type ShellKey } from 'appkit-ui/shell';

export type Lang = 'de' | 'en';

/** A key of the words the page draws with (`i18n-en.ts`), loaded before the first paint. */
export type MainKey = keyof typeof import('./i18n-en').default;
/** A key of the explanations of the popups (`i18n-hints-en.ts`), loaded after the first paint (`loadHints`). */
export type HintKey = keyof typeof import('./i18n-hints-en').default;
/** A key of the words of the views that load on demand (`i18n-views-en.ts`), loaded with them (`loadViewWords`). */
export type ViewKey = keyof typeof import('./i18n-views-en').default;
/** A key of the page's own words. */
export type PageKey = MainKey | HintKey | ViewKey;
/** A key of the page's words or of the kit's (`kit.ago.minutes`), which the kit's parts look up in the same table. */
export type Key = PageKey | KitKey | ShellKey;

/** The page's words of one language that its first chunk has (no explanations). */
export type PageWords = Readonly<Record<MainKey, string>>;
/** The explanations of one language, as their chunk has them. */
export type HintWords = Readonly<Record<HintKey, string>>;
/** The words of the views of one language, as their chunk has them. */
export type ViewWords = Readonly<Record<ViewKey, string>>;
/** The words of the kit's components in one language, as their chunk has them. */
export type KitWords = Readonly<Record<KitKey, string>>;
/** The words of one language: every key. */
export type Dictionary = Readonly<Record<Key, string>>;

const loaded: Partial<Record<Lang, Partial<Dictionary>>> = {};
const hintWords: Partial<Record<Lang, HintWords>> = {};
const hintsLoading: Partial<Record<Lang, Promise<void>>> = {};
const hintImporters: Record<Lang, () => Promise<{ default: HintWords }>> = {
  en: () => import('./i18n-hints-en'),
  de: () => import('./i18n-hints-de'),
};
const viewWords: Partial<Record<Lang, ViewWords>> = {};
const viewWordsLoading: Partial<Record<Lang, Promise<void>>> = {};
const viewWordsImporters: Record<Lang, () => Promise<{ default: ViewWords }>> = {
  en: () => import('./i18n-views-en'),
  de: () => import('./i18n-views-de'),
};
// Once a view that loads on demand has asked for its words, a switch of the language brings those of the new language
// along before it shows (`langSwitcher`): the open view must not show a key for a moment.
let viewWordsWanted = false;
const loading: Partial<Record<Lang, Promise<void>>> = {};
const importers: Record<Lang, () => Promise<{ default: PageWords }>> = {
  en: () => import('./i18n-en'),
  de: () => import('./i18n-de'),
};
const kitImporters: Record<Lang, () => Promise<{ default: KitWords }>> = {
  en: () => import('appkit-ui/kit-words-en'),
  de: () => import('appkit-ui/kit-words-de'),
};

/** Whether the words of `lang` are there: `translate` gives them at once. */
export function isLoaded(lang: Lang): boolean {
  return loaded[lang] !== undefined;
}

/**
 * Hand the words of a language over: the page's and the kit's, which the page's own may reword. The language chunks
 * import nothing, so that they share no code with the start (a shared module would be cut out of the main chunk into a
 * chunk of its own, and the start would be made of dozens of small files).
 */
export function provideLang(lang: Lang, words: PageWords, kit: KitWords): void {
  loaded[lang] = { ...kit, ...shellTexts[lang], ...hintWords[lang], ...viewWords[lang], ...words };
}

/** Hand the explanations of a language over (`loadHints`, and the tests). */
export function provideHints(lang: Lang, words: HintWords): void {
  hintWords[lang] = words;
  const there = loaded[lang];
  if (there) loaded[lang] = { ...there, ...words };
}

/** Whether the explanations of `lang` are there. */
export function hintsLoaded(lang: Lang): boolean {
  return hintWords[lang] !== undefined;
}

/** Hand the words of the views of a language over (`loadViewWords`, and the tests). */
export function provideViewWords(lang: Lang, words: ViewWords): void {
  viewWords[lang] = words;
  const there = loaded[lang];
  if (there) loaded[lang] = { ...there, ...words };
}

/** Whether the words of the views of `lang` are there. */
export function viewWordsLoaded(lang: Lang): boolean {
  return viewWords[lang] !== undefined;
}

/**
 * Load the words of the views of `lang`, once: `Lazy` asks for them with its view and draws the view only when both
 * are there, and the page fetches them when it is idle after its start. A failed import is forgotten, so that the next
 * call tries again (`Lazy` then offers to reload, as for its own chunk).
 */
export function loadViewWords(lang: Lang): Promise<void> {
  viewWordsWanted = true;
  if (viewWordsLoaded(lang)) return Promise.resolve();
  const pending =
    viewWordsLoading[lang] ??
    viewWordsImporters[lang]().then(
      (module) => provideViewWords(lang, module.default),
      (error: unknown) => {
        delete viewWordsLoading[lang];
        throw error;
      },
    );
  viewWordsLoading[lang] = pending;
  return pending;
}

/**
 * Load the explanations of `lang` (the popups), once; after the first paint, never before it. A failed import (a slow
 * or broken connection, the hub restarted) is forgotten, so that the next call tries again; until then a hint is empty.
 */
export function loadHints(lang: Lang): Promise<void> {
  if (hintsLoaded(lang)) return Promise.resolve();
  const pending =
    hintsLoading[lang] ??
    hintImporters[lang]().then(
      (module) => provideHints(lang, module.default),
      (error: unknown) => {
        delete hintsLoading[lang];
        throw error;
      },
    );
  hintsLoading[lang] = pending;
  return pending;
}

/**
 * Load the words of `lang`, once: a second call while it loads waits for the same import. A failed import (the hub
 * went away) is forgotten, so that the next call tries again.
 */
export function loadLang(lang: Lang): Promise<void> {
  if (isLoaded(lang)) return Promise.resolve();
  const pending =
    loading[lang] ??
    Promise.all([importers[lang](), kitImporters[lang]()]).then(
      ([module, kit]) => provideLang(lang, module.default, kit.default),
      (error: unknown) => {
        delete loading[lang];
        throw error;
      },
    );
  loading[lang] = pending;
  return pending;
}

/**
 * The words for the first paint. Where those of `lang` do not arrive (one of its two chunks fails), the other language
 * is loaded and shown instead (`dictionary`), so that the page is not drawn with keys; a switch tries `lang` again.
 */
export function loadStartLang(lang: Lang): Promise<void> {
  return loadLang(lang).catch(() => loadLang(lang === 'de' ? 'en' : 'de'));
}

/**
 * A switch of the language: `apply` takes the new language at once when its words are there, else once they are
 * loaded, and only if no later switch came in the meantime (German asked for, English chosen before German arrived:
 * the page stays English). The promise rejects when the words could not be loaded; the page keeps its language.
 */
export function langSwitcher(apply: (lang: Lang) => void): (lang: Lang) => Promise<void> {
  let wanted: Lang | null = null;
  return async (lang) => {
    wanted = lang;
    // The words of the views come along once a view has asked for them: a view that is open shows no key either.
    const withViews = viewWordsWanted;
    // Synchronous when the words are there: a switch to a loaded language is seen in the same tick.
    if (isLoaded(lang) && (!withViews || viewWordsLoaded(lang))) {
      apply(lang);
      return;
    }
    try {
      await Promise.all([loadLang(lang), withViews ? loadViewWords(lang) : undefined]);
      // A view may have asked for the words (in the language still shown) while the new language came: the words of the
      // new one come before it is shown, or that view would show keys and nothing would load them.
      if (viewWordsWanted && !viewWordsLoaded(lang)) await loadViewWords(lang);
    } catch (error) {
      if (wanted === lang) throw error;
      return;
    }
    if (wanted === lang) apply(lang);
  };
}

/** Is `key` a word of `lang` (a code of the hub that this version may or may not know)? */
export function hasKey(lang: Lang, key: string): key is Key {
  return Object.hasOwn(dictionary(lang), key);
}

/**
 * The words of `lang`; before they are loaded those of the other language (never on the screen in practice: the page
 * waits for its language), and before any language nothing, so that a key shows as itself.
 */
function dictionary(lang: Lang): Partial<Dictionary> {
  return loaded[lang] ?? loaded[lang === 'de' ? 'en' : 'de'] ?? {};
}

/** The languages of the page. */
export const LANGS: readonly Lang[] = ['de', 'en'];

/** Is this one of the languages we have? */
export function isLang(value: unknown): value is Lang {
  return value === 'de' || value === 'en';
}

/** The language a browser asks for, German or else English. */
export function detectLang(preferred: readonly string[]): Lang {
  return pickLang(preferred, ['de', 'en'], 'en');
}

export function translate(
  lang: Lang,
  key: Key,
  params: Record<string, string | number> = {},
): string {
  // An explanation not loaded yet is empty: its element has no popup until it is there, and no key stands in for it.
  // Any other key that is not there (never from the code, which is typed) shows as itself rather than breaking the page.
  const words = dictionary(lang);
  if (!Object.hasOwn(words, key) && key.startsWith('hint.')) return '';
  return lookup(words, key, params);
}

/** "5 min", "2 h": how long ago, in the unit that fits. */
export function ago(lang: Lang, milliseconds: number): string {
  return kitAgo((key, params) => translate(lang, key, params), milliseconds);
}

export function formatNumber(lang: Lang, value: number): string {
  return kitFormatNumber(lang, value);
}

/**
 * The short explanation of a value or a label (`hint.state.freed`), or '' when there is none: the hint is an
 * addition, and a word this version does not know has no explanation yet.
 */
export function hintOf(lang: Lang, prefix: string, value: string | undefined): string {
  return kitHintOf(dictionary(lang), prefix, value);
}

/**
 * The word for a value the engine named (`status.doing`, `state.ready`). A value this version does not know
 * shows as it is: the contract may grow a new word, and the page must not break on it.
 */
export function labelOf(lang: Lang, prefix: string, value: string | undefined): string {
  return kitLabelOf(dictionary(lang), prefix, value);
}
