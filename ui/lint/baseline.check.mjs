// The CSS of the app against its browser target: Biome's useBaseline (`biome.jsonc`) checks every feature; these
// tests hold what the rule cannot see itself. Its target is the repository's (`.mwgrc`), the one exception it is given
// has its fallback next to it, and the rule does find a feature outside the target in a file and in a component's
// <style> (a lint that checks nothing would pass as well). Plain Node, outside src/ and outside vitest.
//
//   pnpm lint:css        (biome lint, then this file)

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = readFileSync(join(root, 'biome.jsonc'), 'utf8');

/** The CSS files and components that biome.jsonc names. */
function styled() {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(css|svelte)$/.test(entry.name)) out.push({ file: path, text: readFileSync(path, 'utf8') });
    }
  };
  walk(join(root, 'src'));
  return out;
}

test('biome.jsonc checks against the target of .mwgrc', () => {
  const target = JSON.parse(readFileSync(join(root, '..', '.mwgrc'), 'utf8')).baseline;
  assert.equal(target, 'widely');
  assert.deepEqual(
    [...config.matchAll(/"available":\s*"([^"]+)"/g)].map((m) => m[1]),
    [target],
  );
});

test('ui-monospace is allowed only as the first name of a font list that ends in a generic family', () => {
  assert.match(config, /"allowPropertyValues":\s*\{\s*"font-family":\s*\["ui-monospace"\]\s*\}/);
  let seen = 0;
  for (const { file, text } of styled()) {
    for (const m of text.matchAll(/font-family:\s*([^;]*\bui-monospace\b[^;]*);/g)) {
      seen++;
      assert.match(m[1], /^ui-monospace,.*\bmonospace\s*$/, file);
    }
  }
  assert.ok(seen > 0, 'no ui-monospace found: the walk reads nothing');
});

test('useBaseline finds what is outside the target, in a CSS file and in a <style>, not inside @supports or the exception', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tasks-mobile-baseline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'biome.jsonc'), config);
  writeFileSync(
    join(dir, 'src', 'probe.css'),
    'a { backdrop-filter: blur(4px); }\n@supports (resize: both) { a { resize: both; } }\nb { font-family: ui-monospace, monospace; }\n',
  );
  writeFileSync(join(dir, 'src', 'Probe.svelte'), '<p>x</p>\n<style>\n  a { width: abs(20% - 100px); }\n</style>\n');
  const biome = createRequire(join(root, 'package.json')).resolve('@biomejs/biome/bin/biome');
  const run = spawnSync(process.execPath, [biome, 'lint', `--config-path=${join(dir, 'biome.jsonc')}`, '--reporter=json', dir], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 1, `errors found make the step red: ${run.stderr}`);
  const found = JSON.parse(run.stdout)
    .diagnostics.map((d) => `${d.location.path.replace(/^.*[\\/]/, '')} ${d.category} ${d.message}`)
    .sort();
  assert.deepEqual(found, [
    "Probe.svelte lint/suspicious/useBaseline CSS function abs isn't part of the chosen Baseline.",
    "probe.css lint/suspicious/useBaseline CSS property backdrop-filter isn't part of the chosen Baseline.",
  ]);
});
