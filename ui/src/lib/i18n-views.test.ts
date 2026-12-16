// The guard of the words of the views (i18n-split.ts `LOADS_WITH_VIEWS`): they load with the first view that `Lazy`
// draws, so no code that may run before it can use one. That code is what the start parses and what it loads by a
// plain `import()` (`startFiles` with `plainDynamic`, views/startGraph.ts). A key of a prefix of the views is in the
// chunk of the views exactly when none of that code names it: by its key, by a prefix it is built from
// (`stats.dim.${dim}`, `'mark.' + x`), or by the prefix of `labelOf`/`hintOf`. A key the start names stays in the start.
import { describe, expect, it } from 'vitest';
import de from './i18n-de';
import en from './i18n-en';
import hintsEn from './i18n-hints-en';
import { LOADS_WITH_VIEWS, ofViews } from './i18n-split';
import viewsDe from './i18n-views-de';
import viewsEn from './i18n-views-en';
import { ENTRIES, SOURCES, startFiles } from '../views/startGraph';

const keys = (o: object): string[] => Object.keys(o).toSorted();

/** What a source names of the words: whole keys, and prefixes a key is built from. */
function namesOf(text: string): { exact: Set<string>; heads: Set<string> } {
  const exact = new Set<string>();
  const heads = new Set<string>();
  for (const m of text.matchAll(/['"`]([a-z][\w.-]*)['"`]/g)) exact.add(m[1]!);
  // `stats.dim.${dim}`, `time.type_${t}`: the key starts with the part before the first `${`.
  for (const m of text.matchAll(/`([a-z][\w.-]*)\$\{/g)) heads.add(m[1]!);
  // 'mark.' alone (a prefix handed on), 'repos.tile_' + x
  for (const m of text.matchAll(/['"]([a-z][\w.-]*\.)['"]/g)) heads.add(m[1]!);
  for (const m of text.matchAll(/['"]([a-z][\w.-]*[._])['"]\s*\+/g)) heads.add(m[1]!);
  // labelOf(lang, 'status', v), hintOf(lang, 'hint.state', v): the prefix with its dot
  for (const m of text.matchAll(/\b(?:labelOf|hintOf)\([^,()]+,\s*['"]([a-z][\w.-]*)['"]/g)) heads.add(`${m[1]!}.`);
  // labelOf(this.lang, field, v): the prefix is a variable; the words on the same line are taken for the prefixes it
  // can be (`field === 'status' || field === 'cross'`).
  for (const line of text.split('\n')) {
    if (!/\b(?:labelOf|hintOf)\([^,()]+,\s*[A-Za-z_$]/.test(line)) continue;
    for (const m of line.matchAll(/['"]([a-z][\w-]*)['"]/g)) heads.add(`${m[1]!}.`);
  }
  return { exact, heads };
}

/** The files of `files` that name `key`. */
function naming(key: string, names: ReadonlyMap<string, ReturnType<typeof namesOf>>): string[] {
  return [...names].flatMap(([file, n]) => (n.exact.has(key) || [...n.heads].some((h) => key.startsWith(h)) ? [file] : []));
}

/** The code that may run before the words of the views are there, without the tables of words themselves. */
function earlyNames(sources: Record<string, string> = SOURCES, entries: readonly string[] = ENTRIES): Map<string, ReturnType<typeof namesOf>> {
  const files = [...startFiles(entries, { plainDynamic: true, sources })].filter((f) => !/^lib\/i18n-(?:de|en|hints-de|hints-en|views-de|views-en)\.ts$/.test(f));
  return new Map(files.map((f) => [f, namesOf(sources[f] ?? '')]));
}

describe('the words of the views', () => {
  const names = earlyNames();

  it('German and English have the same keys, and no key is in two chunks', () => {
    expect(keys(viewsDe)).toEqual(keys(viewsEn));
    expect(keys(viewsEn).filter((k) => Object.hasOwn(en, k) || Object.hasOwn(de, k) || Object.hasOwn(hintsEn, k))).toEqual([]);
  });

  it('walks the start and the parts it loads by a plain import, and leaves the tables of words out', () => {
    expect(names.has('App.svelte')).toBe(true);
    expect(names.has('lib/app.svelte.ts')).toBe(true);
    // loaded by `import()` from the state of the page, not by `Lazy`: runs before any view
    expect(names.has('lib/handoffSummary.ts')).toBe(true);
    expect(names.has('views/StatsView.svelte')).toBe(false);
    expect(names.has('lib/i18n-en.ts')).toBe(false);
    // drawn by `Lazy` with words={false}: the parts of the detail at the start of the page, by a loader or inline
    expect(names.has('views/AttachBar.svelte')).toBe(true);
    expect(names.has('views/BoardFiles.svelte')).toBe(true);
    expect(names.has('views/CodePlaces.svelte')).toBe(true);
    expect(names.has('views/BoardEditor.svelte')).toBe(true);
    // every words={false} names a chunk that was found
    expect(names.has('?')).toBe(false);
  });

  it('holds only keys of the prefixes of the views, and none the start names', () => {
    expect(keys(viewsEn).filter((k) => !ofViews(k))).toEqual([]);
    const named = keys(viewsEn).flatMap((k) => {
      const files = naming(k, names);
      return files.length > 0 ? [`${k} (${files.join(', ')}): move it back to i18n-en.ts and i18n-de.ts`] : [];
    });
    expect(named).toEqual([]);
  });

  it('leaves in the start only the keys of those prefixes that the start names', () => {
    const unnamed = keys(en).filter((k) => ofViews(k) && naming(k, names).length === 0);
    expect(unnamed.map((k) => `${k}: move it to i18n-views-en.ts and i18n-views-de.ts`)).toEqual([]);
  });

  it('has keys of every prefix, each with the views that use them', () => {
    for (const [prefix, why] of Object.entries(LOADS_WITH_VIEWS)) {
      expect(prefix.endsWith('.'), prefix).toBe(true);
      expect(why.length, prefix).toBeGreaterThan(5);
      expect(keys(viewsEn).some((k) => k.startsWith(prefix)), prefix).toBe(true);
    }
  });

  it('sees a key named by the start in each of the ways it is named (the counter-check)', () => {
    const sources: Record<string, string> = {
      'main.ts': "import { a } from './lib/a';\nconst later = () => import('./lib/b');\nconst view = () => import('./views/V.svelte');",
      'lib/a.ts': [
        "t('x.whole');",
        't(`x.dim.${d}`);',
        "t(('x.join_' + y) as Key);",
        "labelOf(lang, 'x.lab', v);",
        "if (field === 'xv' || field === 'status') return labelOf(this.lang, field, value);",
      ].join('\n'),
      'lib/b.ts': "t('x.plain_dynamic');",
      'views/V.svelte': [
        "<Lazy load={() => import('./W.svelte')} />\nt('x.in_view');",
        "<Lazy {app}\n  load={() => import('./N.svelte')}\n  words={false}\n  extra={{ f: () => 1 }}\n/>",
        '<Lazy {app} load={loadL} words={false} />',
      ].join('\n'),
      'views/W.svelte': "t('x.in_lazy');",
      'views/N.svelte': "t('x.in_wordless');",
      'views/loaders.ts': "export const loadL = loader(() => import('./L.svelte'));",
      'views/L.svelte': "t('x.in_named_wordless');",
    };
    // `view` is no `Lazy`: a plain import, followed. W is the chunk of a `Lazy`, not followed; N and L are drawn by a
    // `Lazy` with words={false} (inline and by a loader), followed.
    const n = earlyNames(sources, ['main.ts']);
    const hit = (k: string) => naming(k, n).length > 0;
    for (const k of ['x.whole', 'x.dim.a', 'x.join_b', 'x.lab.c', 'xv.d', 'x.plain_dynamic', 'x.in_view', 'x.in_wordless', 'x.in_named_wordless'])
      expect(hit(k), k).toBe(true);
    for (const k of ['x.wholex', 'x.other', 'x.in_lazy', 'y.dim.a']) expect(hit(k), k).toBe(false);
    // a words={false} whose chunk is not found is no hole: it is the file `?`
    const lost = earlyNames({ 'main.ts': '<Lazy {app} load={nowhere} words={false} />' }, ['main.ts']);
    expect(lost.has('?')).toBe(true);
  });
});
