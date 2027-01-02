// Packs the page of the web variant into one file.
//
//   pnpm web:build            (= vite build --mode web, then this)
//   node web/pack.mjs [--dist=<folder of vite build --mode web>] [--out=<folder>]    (from ui/)
//
// In:  dist-web/index.web.html with its one script and its one style (vite build --mode web).
// Out: <out>/tasks.html and <out>/SHA256SUMS. Everything is in the file: the script inline, the four parts of the engine
//      (worker, WASM, Lua sources, vim shim), the style (src/web/page-style.ts puts it into the page) and the long texts
//      (documents, reference, emoji names: web/text-parts.mjs) gzip-compressed as base64, and a
//      Content-Security-Policy as a meta tag that forbids every request but one to api.github.com. The page is opened
//      from disk (file://) and needs no server.
//
// The packing and the check are the kit's (appkit-web/pack); this names what the tasks page carries: its parts,
// the policy of a page that runs an engine (WASM, a worker from a blob), its title. The build refuses a file whose shell
// loads anything: an element with a src or a href, a script that is not inline, a URL, a refresh, a missing policy or
// a missing part. What the compiled script does at run time is checked by the browser test (e2e-web/), which opens the
// file and counts the requests.

import { noticesText, readLock } from './notices.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assemble as assemblePage,
  CSP_WASM_WORKER,
  readDist as readKitDist,
  verifyShell as verifyKitShell,
  withGithub,
  writePage,
} from 'appkit-web/pack';
import { PART_IDS } from 'appkit-web/lua-client';
import { bundle, shimText } from './engine-bundle.mjs';
import { bundleJson } from './engine-page.mjs';
import { readTextParts, TEXT_PART_IDS } from './text-parts.mjs';
import { ui, wasmBytes, workerSource } from './worker-source.mjs';

export { inlineScript, inlineStyle } from 'appkit-web/pack';
export { PART_IDS };

/** The part that holds the style of the page (`PAGE_STYLE` in src/web/page-style.ts). */
export const STYLE_PART_ID = 'page-style';

/** Every part of the page: the style, the four of the engine and the long texts (web/text-parts.mjs). */
export const PAGE_PART_IDS = Object.freeze([STYLE_PART_ID, ...PART_IDS, ...TEXT_PART_IDS]);

/**
 * What stays in the head as it is: the ground and the colour of the text, for the system's choice and for the one of the
 * person (`data-theme`). So the first picture has its colours before the style is unpacked, and a page whose style is
 * damaged can still say so. The colours are read out of the palette, never written here; the style comes after this and
 * says the same again.
 */
export function coreStyle(palette = readFileSync(join(ui, 'src', 'palette.css'), 'utf8')) {
  const token = (name) => {
    const found = palette.match(new RegExp(`(?:^|[\\s{;])(--${name}:[^;}]+);`));
    if (!found) throw new Error(`pack: the palette has no --${name}`);
    return found[1];
  };
  return [
    `:root{color-scheme:light dark;${token('bg')};${token('text')}}`,
    ':root[data-theme=light]{color-scheme:light}',
    ':root[data-theme=dark]{color-scheme:dark}',
    'body{background:var(--bg);color:var(--text)}',
  ].join('');
}

/**
 * The page loads nothing and may reach one address, https://api.github.com, for a vault that is a repository there
 * (src/web/github-vault.ts). The policy allows it from the start; that nothing is asked before the person chose "GitHub"
 * and typed a token is held by that code and by e2e-web/. Scripts and styles only inline; workers only from blob:. A string
 * reaches no HTML or script sink: Svelte's policy (its templates) and the page's own (src/web/trusted-types.ts).
 */
// (`media-src blob:`: a recording of the folder plays from bytes the page holds, as its pictures are shown)
export const CSP = `${withGithub(CSP_WASM_WORKER)}; media-src blob:; require-trusted-types-for 'script'; trusted-types svelte-trusted-html tasks-web`;

/** The single file. `parts` maps each id of PAGE_PART_IDS but the one of the style (`css`) to its bytes. */
export function assemble({ css, js, parts, build }) {
  return assemblePage({ css: coreStyle(), js, partIds: PAGE_PART_IDS, parts: { [STYLE_PART_ID]: Buffer.from(css, 'utf8'), ...parts }, csp: CSP, github: true, title: 'tasks', comment: `tasks-desktop web variant, build ${build}\n\n${noticesText(readLock())}\n` });
}

/** What the page without the contents of its scripts and styles may not hold; empty when it is fine. */
export function verifyShell(html) {
  return verifyKitShell(html, { partIds: PAGE_PART_IDS, github: true });
}

/** The script and the style `vite build --mode web` made, found through its index. */
export function readDist(dist) {
  return readKitDist(dist, 'index.web.html');
}

function commit() {
  try {
    return execFileSync('git', ['-C', ui, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function main() {
  const arg = (name, fallback) => {
    const given = process.argv.find((a) => a.startsWith(`--${name}=`));
    return resolve(given ? given.slice(name.length + 3) : fallback);
  };
  const dist = arg('dist', join(ui, 'dist-web'));
  const out = arg('out', dist);
  const { js, css } = readDist(dist);
  const engineBundle = bundle();
  const parts = {
    worker: Buffer.from(workerSource(), 'utf8'),
    wasm: wasmBytes(),
    bundle: Buffer.from(bundleJson(engineBundle), 'utf8'),
    shim: Buffer.from(shimText(), 'utf8'),
    ...readTextParts(dist),
  };
  const html = assemble({ css, js, parts, build: commit() });
  const problems = verifyShell(html);
  if (problems.length) {
    for (const p of problems) console.error('pack: ' + p);
    process.exit(1);
  }
  const sha = writePage(out, 'tasks.html', html);
  console.log(`${sha}  ${join(out, 'tasks.html')} (${Buffer.byteLength(html)} bytes: script ${Buffer.byteLength(js)}, style ${Buffer.byteLength(css)}, unpacked, parts ${JSON.stringify(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.length])))})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
