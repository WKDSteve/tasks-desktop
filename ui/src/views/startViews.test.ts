// Every view but the one the page starts with loads on demand (`Lazy` with `import()` in `App.svelte`): a view in the
// start is parsed at every start, and each new one used to take the start over its budget
// (tools/check-bundle-size.py). This walks the static imports from each start of the page (`main.ts`, and `main.web.ts`
// of the web variant) through the sources and fails on a view it
// reaches, whatever its name: `lazyImports.test.ts` only knows the views it lists. A dynamic `import()` and an
// `import type` are not followed. A view is a component named `*View.svelte`.
import { describe, expect, it } from 'vitest';
import { ENTRIES, SOURCES, startFiles, staticImports } from './startGraph';

/** Views that may be in the start: none. Today, the start view, is `Today.svelte` and no `*View`. */
const START_VIEWS: readonly string[] = [];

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

  it('keeps the card of a task and its float out of the start: about 80 kB of it', () => {
    const files = startFiles();
    for (const file of ['views/Detail.svelte', 'views/TaskDialog.svelte']) {
      expect(file in SOURCES, file).toBe(true);
      expect(files, `${file}: load it with <Lazy>, as App.svelte does`).not.toContain(file);
    }
  });

  it('has no view but the start view: every other one loads on demand (Lazy, import())', () => {
    const views = [...startFiles()].filter((file) => /View\.svelte$/.test(file) && !START_VIEWS.includes(file));
    expect(views, 'load these with `<Lazy load={() => import(...)} />` in App.svelte').toEqual([]);
  });
});
