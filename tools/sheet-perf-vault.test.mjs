// Tests of tools/sheet-perf-vault.mjs (the vaults of the timing sheets) and of the two sheets that use it:
//   node --test "tools/*.test.mjs"
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { OTHER, SIZES, TARGET, TICK, parseSize, prepare, spread, writeVault } from './sheet-perf-vault.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Every file below `dir`, relative, sorted, with the hash of its bytes. */
function tree(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...tree(path, base));
    else out.push(`${path.slice(base.length + 1).replaceAll('\\', '/')} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`);
  }
  return out;
}

function withTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'perf-vault-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('spread: every area has a task, the first ones the most, the sum is the total', () => {
  for (const [total, areas] of [
    [200, 6],
    [1500, 60],
    [60, 60],
    [7, 3],
  ]) {
    const counts = spread(total, areas);
    assert.equal(counts.length, areas);
    assert.equal(
      counts.reduce((a, b) => a + b, 0),
      total,
    );
    assert.ok(counts.every((c) => c >= 1));
    assert.ok(counts[0] >= counts[areas - 1]);
  }
});

test('a vault has the files of its size, and the tasks the sheets act on', () =>
  withTemp((dir) => {
    const size = { open: 30, done: 50, areas: 4 };
    const files = writeVault(dir, size);
    assert.equal(files, 30 + 50 + 3);
    const tasks = tree(dir).filter((line) => /\/ROADMAP\/tasks\//.test(line));
    const done = tree(dir).filter((line) => /\/Backlog\/TASKS\//.test(line));
    assert.equal(tasks.length, 30 + 3);
    assert.equal(done.length, 50);
    for (const id of [TARGET, OTHER, TICK]) {
      const [area, slug] = id.split('/');
      const text = readFileSync(join(dir, area, 'ROADMAP', 'tasks', `${slug}.md`), 'utf8');
      assert.match(text, /^---\ntitle: .+\nstatus: open\n/);
    }
  }));

test('the same size gives the same vault, byte for byte', () =>
  withTemp((dir) => {
    writeVault(join(dir, 'a'), SIZES.small);
    writeVault(join(dir, 'b'), SIZES.small);
    assert.deepEqual(tree(join(dir, 'a')), tree(join(dir, 'b')));
  }));

test('prepare: the vault, two more, and the settings that name them', () =>
  withTemp((dir) => {
    prepare(dir, { open: 12, done: 3, areas: 2 });
    const config = JSON.parse(readFileSync(join(dir, 'cfg', 'config.json'), 'utf8'));
    assert.deepEqual(
      config.vaults.map((v) => v.name),
      ['other-b', 'other-c'],
    );
    for (const v of config.vaults) {
      assert.ok(!v.path.includes('\\'), v.path);
      assert.ok(statSync(v.path).isDirectory());
    }
    assert.ok(statSync(join(dir, 'vault', 'perf-00', 'ROADMAP', 'tasks')).isDirectory());
  }));

test('parseSize: the named sizes and three numbers, nothing else', () => {
  assert.deepEqual(parseSize('large'), SIZES.large);
  assert.deepEqual(parseSize('10,5,2'), { open: 10, done: 5, areas: 2 });
  for (const bad of [undefined, '', 'huge', '1,2', '5,0,0', '1,0,2', '99999,0,1', 'toString', '__proto__']) assert.equal(parseSize(bad), null, String(bad));
});

test('the two timing sheets are the same from the line of the steps on, and name their own app', () => {
  const marker = '-- the steps (the same in perf-small and perf-large)';
  const read = (name) => readFileSync(join(repo, 'TESTS', 'sheets', `${name}.sheet.lua`), 'utf8').replaceAll('\r\n', '\n');
  const [small, large] = [read('perf-small'), read('perf-large')];
  for (const text of [small, large]) assert.ok(text.includes(marker), 'the marker line is there');
  assert.equal(large.slice(large.indexOf(marker)), small.slice(small.indexOf(marker)));
  assert.match(small, /local APP = "perf-hub-small"/);
  assert.match(large, /local APP = "perf-hub-large"/);
  // The names of the measures, as the sheet loader takes them (letters, digits, blanks and `_ . ( ) -`, at most 60):
  // the written ones and those the helpers make (`start(label, "...")` → "<label> - ...", `travel("8")` → its pattern
  // with 8). The start is measured twice, cold and warm (`start_steps`), each measure under its own name.
  const taken = /^[A-Za-z0-9 _.()-]{1,60}$/;
  const labels = [...small.matchAll(/start_steps\("([^"]*)", (?:true|false)\)/g)].map((m) => m[1]);
  assert.deepEqual(labels, ['start', 'start (warm)'], 'the cold and the warm start');
  const ofStart = [
    ...[...small.matchAll(/^\s*start\(label, "([^"]*)"/gm)].map((m) => m[1]),
    ...[...small.matchAll(/name = label \.\. " - ([^"]*)",/g)].map((m) => m[1]),
  ];
  assert.ok(ofStart.length >= 8, `the measures of a start: ${ofStart.length}`);
  const names = [
    ...[...small.matchAll(/name = "([^"]*)",/g)].map((m) => m[1]),
    ...labels.flatMap((label) => ofStart.map((name) => `${label} - ${name}`)),
    ...[...small.matchAll(/^\s*api\(\s*"([^"]*)"/gm)].map((m) => m[1]),
  ];
  assert.equal(new Set(names).size, names.length, 'no two measures of one name');
  const travel = /name = "([^"]*)" \.\. speed \.\. "([^"]*)",/.exec(small);
  assert.ok(travel, 'the name of the time travel measure');
  for (const [, speed] of small.matchAll(/^\s*travel\("([^"]*)"\)/gm)) names.push(`${travel[1]}${speed}${travel[2]}`);
  assert.ok(names.length > 20, `found the names: ${names.length}`);
  for (const name of names) assert.match(name, taken, `a name the loader takes: ${name}`);
  const testing = readFileSync(join(repo, '.testing.lua'), 'utf8');
  assert.match(testing, /\["perf-hub-small"\][\s\S]*?"tools\/sheet-perf-vault\.mjs", "\$\{temp\}", "small"/);
  assert.match(testing, /\["perf-hub-large"\][\s\S]*?"tools\/sheet-perf-vault\.mjs", "\$\{temp\}", "large"/);
});
