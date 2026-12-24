// Bundles the Lua sources of the engine for the web variant: tasks.nvim and lib.nvim at the commits of engine.lock.
//
//   node web/engine-bundle.mjs [--out=<file>] [--report]        (from ui/)
//
// The lexer, the git reading and the require closure come from the kit (`appkit-web/lua-bundle`): the sources are
// the git objects of the pinned commits, never the working tree; the checkouts are found like the engine tests find
// them (TASKS_ENGINE_DIR and LIB_NVIM_DIR, else REPOS_DIR/tasks.nvim and REPOS_DIR/lib.nvim). What stays here is
// what belongs to this app: the entry modules, the modules reached by a name made at run time (EXTRA), the lock file and `--report`. `--report` prints the modules,
// their size, the `vim.*` names they use and the requires that are not a literal.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkout,
  gitFiles,
  lex,
  luaBundle,
  luaFiles,
  parseLock,
  requiresOf,
  stripComments,
} from 'appkit-web/lua-bundle';
import { shimModules, vimShim } from 'appkit-web/vim-shim';

// The importers of this file (tests, pack, engine-page) keep their names through this re-export.
export { checkout, gitFiles, lex, luaFiles, requiresOf, stripComments };

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

// The modules the web variant calls. Everything else is found from these.
const ENTRY = ['tasks_nvim.api'];
// Modules reached by a require that is not a literal (none known yet).
const EXTRA = [];

/** @returns {{ commit: string, lib_commit: string }} */
export function readLock(file = join(repoRoot, 'engine.lock')) {
  const lock = parseLock(readFileSync(file, 'utf8'), { commits: ['commit', 'lib_commit'] });
  return { commit: lock.commit, lib_commit: lock.lib_commit };
}

/**
 * The closure of the entry modules.
 * @returns {{ engine: { commit: string, lib_commit: string }, modules: Record<string, string>, report: object[],
 *   missing: string[] }}
 */
export function bundle({ lock = readLock(), engineDir, libDir, strip = true } = {}) {
  engineDir ??= checkout('TASKS_ENGINE_DIR', 'tasks.nvim');
  libDir ??= checkout('LIB_NVIM_DIR', 'lib.nvim');
  const sources = [luaFiles(engineDir, lock.commit), luaFiles(libDir, lock.lib_commit)];
  const { modules, report, missing } = luaBundle({ sources, entries: [...ENTRY, ...EXTRA], strip });
  // What the shim itself needs of Neovim's runtime (`vim.inspect`) comes with it from the kit.
  return { engine: lock, modules: { ...modules, ...shimModules() }, report, missing };
}

/** The vim shim as a page carries it: without its comments, like the sources of the engine (the lines keep their numbers). */
export function shimText() {
  const shim = vimShim();
  return stripComments(shim, lex(shim).comments);
}

function main() {
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const out = resolve(outArg ? outArg.slice('--out='.length) : join(here, '..', 'src', 'web', 'generated', 'engine.json'));
  const { engine, modules, report, missing } = bundle();
  if (process.argv.includes('--report')) {
    const vim = new Map();
    for (const r of report) {
      console.log(`${r.mod}  ${r.bytes} -> ${r.stripped}${r.dynamic.length ? '  dynamic: ' + r.dynamic.join(' | ') : ''}`);
      for (const v of r.vim) vim.set(v, (vim.get(v) ?? 0) + 1);
    }
    const raw = report.reduce((n, r) => n + r.bytes, 0);
    const stripped = report.reduce((n, r) => n + r.stripped, 0);
    console.log(`\n${report.length} modules, ${raw} bytes, ${stripped} without comments`);
    console.log('not found (Neovim built-ins or optional): ' + missing.join(', '));
    console.log('\nvim.* (modules using it):');
    for (const [v, n] of [...vim].sort()) console.log(`  ${v}  ${n}`);
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ engine, modules }));
  console.log(`${out}  ${Object.keys(modules).length} modules`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
