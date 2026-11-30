// Every view but the one the page starts with loads on demand (`Lazy` with `import()` in `App.svelte`): a view in the
// start is parsed at every start, and each new one used to take the start over its budget
// (tools/check-bundle-size.py). This walks the static imports from each start of the page (`main.ts`, and `main.web.ts`
// of the web variant) through the sources and fails on a view it
// reaches, whatever its name: `lazyImports.test.ts` only knows the views it lists. A dynamic `import()` and an
// `import type` are not followed. A view is a component named `*View.svelte`.
import { describe, expect, it } from 'vitest';

/** The sources of the page by their path below `src` (`App.svelte`, `views/Today.svelte`). */
const SOURCES: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(['/src/**/*.ts', '/src/**/*.svelte', '!/src/**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ).map(([path, text]) => [path.slice('/src/'.length), text]),
);

/** Views that may be in the start: none. Today, the start view, is `Today.svelte` and no `*View`. */
const START_VIEWS: readonly string[] = [];

// `import X from './a'`, `import { a } from './a'`, `import './a.css'`, `export { a } from './a'`: static. `import type`
// and `export type` are erased; `import('./a')` has a bracket and is a chunk of its own.
const STATIC = /^\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]/gm;

/** The relative imports of a source file that are kept in the build. */
function staticImports(text: string): string[] {
  return [...text.matchAll(STATIC)].flatMap((m) => (m[1]?.startsWith('.') ? [m[1]] : []));
}

/** `views/a.svelte` + `../lib/b` = `lib/b`, then the file it names (`lib/b.ts`, `lib/app.svelte.ts`). */
function resolveImport(from: string, spec: string): string | null {
  const parts = from.split('/').slice(0, -1);
  for (const part of spec.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  const base = parts.join('/');
  const forms = [base, `${base}.ts`, base.replace(/\.js$/, '.ts'), `${base}/index.ts`];
  return forms.find((path) => path in SOURCES) ?? null;
}

/** The starts of the page: the hub's and the web variant's. */
const ENTRIES = ['main.ts', 'main.web.ts'];

/** The source files a start parses: its entry and what it imports statically, down the chain. */
function startFiles(entries: readonly string[] = ENTRIES): Set<string> {
  const seen = new Set<string>();
  const pending = [...entries];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of staticImports(SOURCES[file] ?? '')) {
      const path = resolveImport(file, spec);
      if (path) pending.push(path);
    }
  }
  return seen;
}

describe('the views of the start', () => {
  it('reads static imports and leaves dynamic and type imports out', () => {
    const text = [
      "  import ListView from './views/ListView.svelte';",
      "  import { a, b } from './lib/a';",
      "import './app.css';",
      "  import type { App } from './lib/app.svelte';",
      "export { x } from './x';",
      "  const load = () => import('./views/PlanView.svelte');",
      "import { mount } from 'svelte';",
    ].join('\n');
    expect(staticImports(text)).toEqual(['./views/ListView.svelte', './lib/a', './app.css', './x']);
  });

  it('reaches App and Today from both starts, so the walk follows the page', () => {
    for (const entry of ENTRIES) expect(entry in SOURCES, entry).toBe(true);
    const files = startFiles();
    expect(files).toContain('App.svelte');
    expect(files).toContain('views/Today.svelte');
    expect(files).toContain('lib/app.svelte.ts');
    // Only the web variant starts with its entry screen: its start is walked too.
    expect(files).toContain('web/WebEntry.svelte');
    expect(startFiles(['main.ts'])).not.toContain('web/WebEntry.svelte');
  });

  it('has no view but the start view: every other one loads on demand (Lazy, import())', () => {
    const views = [...startFiles()].filter((file) => /View\.svelte$/.test(file) && !START_VIEWS.includes(file));
    expect(views, 'load these with `<Lazy load={() => import(...)} />` in App.svelte').toEqual([]);
  });
});
