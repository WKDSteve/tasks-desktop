// The page Look up shows the engine's command list and two of its documents from a frozen copy (ui/src/reference,
// written by tools/gen-reference.py): the engine has no list of its commands as data, only the text of `tasks --help`.
// This test makes the copy red when it is older than the engine at the commit of engine.lock: a command the engine gained,
// a changed help text or a changed document, with the command that brings the copy up to date in the message. (That the copy
// names the pinned commit needs no engine and is the first test here.)
//
//   node --experimental-strip-types --test web/reference.test.mjs        (from ui/; REPOS_DIR or TASKS_ENGINE_DIR + LIB_NVIM_DIR)

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkout } from './engine-bundle.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('the frozen copy names the commit engine.lock pins (a bump of the pin without tools/gen-reference.py is red)', () => {
  const lock = readFileSync(resolve(root, 'engine.lock'), 'utf8');
  const commit = /^commit\s*=\s*([0-9a-f]{40})\s*$/m.exec(lock)?.[1];
  assert.ok(commit, 'engine.lock names a commit');
  assert.equal(readFileSync(resolve(root, 'ui', 'src', 'reference', 'engine-commit.txt'), 'utf8').trim(), commit);
});

test('the frozen command list and documents are what the pinned engine says', () => {
  const engine = checkout('TASKS_ENGINE_DIR', 'tasks.nvim');
  const lib = checkout('LIB_NVIM_DIR', 'lib.nvim');
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const done = spawnSync(python, [resolve(root, 'tools', 'gen-reference.py'), '--check', '--engine', engine, '--lib', lib], {
    encoding: 'utf8',
  });
  assert.equal(done.status, 0, `${done.stdout}${done.stderr}`);
});
