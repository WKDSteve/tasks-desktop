// The Vite and Vitest setup of the page: one config per build mode (the page of the hub and the web variant), the list
// of documents put into the page at build time, and the unit tests.

import { readdirSync, readFileSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';
import { buildInfo } from './src/lib/buildInfo';
import { entriesOf } from './src/lib/docTitles';
import { vitestWorkers } from './src/lib/vitestWorkers';
import { textPartsPlugin } from './web/text-parts.mjs';

// The names of the project's documents for the Help menu, without their text (that is loaded when a document is opened).
const read = (path: string): [string, string] => [path, readFileSync(path, 'utf8')];
const docIndex = JSON.stringify(
  entriesOf(
    Object.fromEntries([
      read('../README.md'),
      ...readdirSync('../docs')
        .filter((name) => name.endsWith('.md'))
        .map((name) => read(`../docs/${name}`)),
    ]),
  ).map(({ id, title }) => ({ id, title })),
);

// What this build is made of, for the window "Versions": the pins from the lock files, the commit and the release from
// the workflow that builds. The day of a build that names its commit is now; one on a developer's machine has none.
const built = process.env['APP_COMMIT'] ? { APP_DATE: new Date().toISOString() } : {};
const build = JSON.stringify(
  buildInfo(
    { ...built, ...process.env },
    {
      engineLock: readFileSync('../engine.lock', 'utf8'),
      packageJson: readFileSync('package.json', 'utf8'),
      pnpmLock: readFileSync('pnpm-lock.yaml', 'utf8'),
    },
  ),
);

const test = {
  environment: 'node' as const,
  include: ['src/**/*.test.ts', 'e2e/**/*.test.ts', 'e2e-device/**/*.test.ts'],
  // Both languages at once (the page loads one on demand, i18n.ts): a test switches the language synchronously.
  setupFiles: ['src/test-setup.ts'],
  // A case waits up to 5 s for a state (`vi.waitFor`, test-setup.ts); the default limit of a case (5 s) would cut that
  // short on a busy machine.
  testTimeout: 15_000,
  // Style sheets come as an empty text otherwise, one asked for with `?raw` too: a test that reads them would find nothing.
  css: { include: [/\.css\?raw$/] },
  // Four workers, not one per core: on the busy runner eleven workers starting at once did not all answer within the
  // minute vitest gives a worker ("Timeout waiting for worker to respond", runs 41798163368 and 43630294438). Four
  // are no slower: 16 s against 18 s for the whole suite on twelve cores. Under `ci commit` the step sets fewer.
  maxWorkers: vitestWorkers(process.env['TASKS_VITEST_WORKERS']),
};

// The tests that mount a component in a DOM (`*.dom.test.ts`, jsdom, `// @vitest-environment jsdom`) need the browser
// build of Svelte: `mount` and the effects are not in the one Node gets. Only for the tests: a build keeps Vite's own
// conditions.
const resolve = process.env['VITEST'] ? { conditions: ['browser'] } : {};

// `vite build --mode web` builds the page of the web variant: one module with everything in it, out of `dist-web/`.
// `web/pack.mjs` turns that into the single `tasks.html` (script, style, engine parts embedded, the CSP).
// The long texts leave the module as parts of their own (web/text-parts.mjs).
// Nothing in it may fetch: no preload, no split chunk, no file next to the page, so an icon is a data: URL.
const web = defineConfig({
  plugins: [textPartsPlugin(), svelte()],
  resolve,
  base: './',
  define: {
    __DOC_INDEX__: docIndex,
    __BUILD__: build,
    __WEB_VERSION__: JSON.stringify((JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version),
    __WEB_BUILD__: JSON.stringify(process.env['WEB_BUILD'] ?? null),
    // `true` in the web page only: what needs a hub is then left out of the one file, not only hidden.
    __WEB_PAGE__: 'true',
  },
  build: {
    outDir: 'dist-web',
    target: 'baseline-widely-available',
    assetsInlineLimit: (file) => file.endsWith('.svg'),
    modulePreload: false,
    cssCodeSplit: false,
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: 'index.web.html',
      output: { codeSplitting: false },
    },
  },
  test,
});

// `vite build --mode phone` builds the vault part of the phone app (src/web/phone.ts): one module, no page. The page of
// tasks-mobile imports it from `vault/vault.js`; web/phone-pack.mjs puts the files of the engine beside it.
const phone = defineConfig({
  resolve,
  base: './',
  build: {
    outDir: 'dist-phone',
    target: 'baseline-widely-available',
    sourcemap: false,
    lib: { entry: 'src/web/phone.ts', formats: ['es'], fileName: () => 'vault.js' },
    rollupOptions: { output: { codeSplitting: false } },
  },
  test,
});

// The page is served by the hub on a fixed origin. Nothing is inlined: no
// data: URL, no inline script (the CSP of the shell allows 'self' only).
const hub = defineConfig({
  plugins: [svelte()],
  resolve,
  base: './',
  define: { __DOC_INDEX__: docIndex, __BUILD__: build, __WEB_PAGE__: 'false' },
  build: {
    outDir: 'dist',
    target: 'baseline-widely-available',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
    // The page comes from 127.0.0.1 and is part of the binary, so the size of the one chunk (about 680 kB, 218 kB
    // gzip) costs no load time; the default limit of 500 kB is meant for pages that cross a network. The limit is a
    // little above what the page weighs, so that a jump in size still shows as a warning.
    chunkSizeWarningLimit: 800,
  },
  test,
});

export default ({ mode }: { mode: string }) => (mode === 'web' ? web : mode === 'phone' ? phone : hub);
