// The sources of the page and what its start parses, for the guards over the start: `startViews.test.ts` (no view in
// the start) and `lib/i18n-views.test.ts` (no word of the views used by the start). Used by the tests only: it is not
// part of the page (nothing of the page imports it).

/** The sources of the page by their path below `src` (`App.svelte`, `views/Today.svelte`). */
export const SOURCES: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(['/src/**/*.ts', '/src/**/*.svelte', '!/src/**/*.test.ts', '!/src/views/startGraph.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ).map(([path, text]) => [path.slice('/src/'.length), text]),
);

// `import X from './a'`, `import { a } from './a'`, `import './a.css'`, `export { a } from './a'`: static. `import type`
// and `export type` are erased; `import('./a')` has a bracket and is a chunk of its own.
const STATIC = /^\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]/gm;

// `import('./a')`: a chunk loaded when the code gets there.
const DYNAMIC = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

// The chunk of a view that `Lazy` draws: `<Lazy load={() => import('./a.svelte')} />` and `loader(() => import(...))`
// (`views/loader.ts`, whose loaders go to `Lazy`). `Lazy` loads the words of the views with it (i18n.ts `loadViewWords`).
const LAZY = /(?:\bload=\{\s*\(\)\s*=>\s*|\bloader\(\s*\(\)\s*=>\s*)import\(\s*['"]([^'"]+)['"]\s*\)/g;

/** The relative imports of a source file that are kept in the build. */
export function staticImports(text: string): string[] {
  return [...text.matchAll(STATIC)].flatMap((m) => (m[1]?.startsWith('.') ? [m[1]] : []));
}

/** The relative dynamic imports of a source file that are not the chunk of a view drawn by `Lazy`. */
export function plainDynamicImports(text: string): string[] {
  const lazy = new Set([...text.matchAll(LAZY)].map((m) => m[1]));
  return [...text.matchAll(DYNAMIC)].flatMap((m) => (m[1]?.startsWith('.') && !lazy.has(m[1]) ? [m[1]] : []));
}

// A `<Lazy ... words={false} />`: a chunk drawn without the words of the views (`Lazy`), so its code may run before
// they came, as the start's does. Its chunk is `load={() => import('./a.svelte')}` or a name a file gives a loader,
// `const loadA = loader(() => import('./A.svelte'))` (`views/attachLoader.ts`).
const LAZY_TAG = /<Lazy\b[\s\S]*?\/>/g;
const WORDLESS = /\bwords=\{\s*false\s*\}/;
const INLINE = /\bload=\{\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)\s*\}/;
const NAMED = /\bload=\{\s*([A-Za-z_$][\w$]*)\s*\}/;
const LOADER = /\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*loader\(\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)\s*\)/g;

/** The files of the chunks a source draws by a `Lazy` with `words={false}`; a tag whose chunk is not found is `null`. */
export function wordlessLazyFiles(file: string, sources: Record<string, string> = SOURCES): (string | null)[] {
  const text = sources[file] ?? '';
  return [...text.matchAll(LAZY_TAG)].flatMap(([tag]) => {
    if (!WORDLESS.test(tag)) return [];
    const inline = INLINE.exec(tag);
    if (inline) return [resolveImport(file, inline[1]!, sources)];
    const name = NAMED.exec(tag)?.[1];
    for (const [from, source] of Object.entries(sources)) {
      for (const m of source.matchAll(LOADER)) if (m[1] === name) return [resolveImport(from, m[2]!, sources)];
    }
    return [null];
  });
}

/** `views/a.svelte` + `../lib/b` = `lib/b`, then the file it names (`lib/b.ts`, `lib/app.svelte.ts`). */
export function resolveImport(from: string, spec: string, sources: Record<string, string> = SOURCES): string | null {
  const parts = from.split('/').slice(0, -1);
  for (const part of spec.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  const base = parts.join('/');
  const forms = [base, `${base}.ts`, base.replace(/\.js$/, '.ts'), `${base}/index.ts`];
  return forms.find((path) => Object.hasOwn(sources, path)) ?? null;
}

/** The starts of the page: the hub's and the web variant's. */
export const ENTRIES = ['main.ts', 'main.web.ts'];

/**
 * The source files a start parses: its entry and what it imports statically, down the chain. With `plainDynamic`, also
 * what it loads by a dynamic import that is no view of `Lazy` (a part of `App` loaded when it is used) and the chunks
 * that `Lazy` draws with `words={false}`: the code that may run before any view has loaded the words of the views.
 * A `words={false}` whose chunk is not found counts as the file `?` (the guard fails on it).
 */
export function startFiles(
  entries: readonly string[] = ENTRIES,
  { plainDynamic = false, sources = SOURCES }: { plainDynamic?: boolean; sources?: Record<string, string> } = {},
): Set<string> {
  const seen = new Set<string>();
  const pending = [...entries];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const text = sources[file] ?? '';
    for (const spec of [...staticImports(text), ...(plainDynamic ? plainDynamicImports(text) : [])]) {
      const path = resolveImport(file, spec, sources);
      if (path) pending.push(path);
    }
    if (plainDynamic) for (const path of wordlessLazyFiles(file, sources)) pending.push(path ?? '?');
  }
  return seen;
}
