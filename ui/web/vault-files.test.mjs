// What the page reads of a picked folder: the selection of the vault, the series and the claims beside it, the areas.
// A fake folder, no browser and no VM; the reader and the copy in the VM have their own tests in the kit.
//
//   node --experimental-strip-types --test web/        (from ui/)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FolderLimitError } from 'appkit-web/folder-files';
import {
  areasIn,
  assertVault,
  MARKER_FILE,
  NoAreasError,
  vaultBelow,
  DEFAULT_LIMITS,
  readVaultFolder,
  vaultSelection,
  vaultStamps,
  wantedFile,
} from '../src/web/vault-files.ts';
import { refusalOfPath } from '../src/web/write-back.ts';
import { fakeDisk } from './fake-folder.mjs';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

/** A picked folder: a tree of { name: string | tree }; `sizes` overrides what getFile() announces. */
function folder(tree, name = 'vault', sizes = {}, prefix = '') {
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const [n, v] of Object.entries(tree)) {
        if (typeof v === 'string' || v instanceof Uint8Array) {
          const bytes = typeof v === 'string' ? enc(v) : v;
          const path = prefix + n;
          yield {
            kind: 'file',
            name: n,
            async getFile() {
              if (sizes[path] === 'throw') throw new Error('gone');
              return { size: sizes[path] ?? bytes.byteLength, arrayBuffer: async () => bytes.buffer.slice(0) };
            },
          };
        } else {
          yield folder(v, n, sizes, `${prefix}${n}/`);
        }
      }
    },
  };
}

test('which files and folders are read', () => {
  assert.equal(wantedFile('t.md', false), true);
  assert.equal(wantedFile('T.MD', false), true);
  assert.equal(wantedFile('notes.txt', false), false);
  assert.equal(wantedFile('areas.json', true), true);
  assert.equal(wantedFile('areas.json', false), false, 'the named files count at the root only');
  assert.equal(wantedFile(MARKER_FILE, true), true, 'the engine reads the marker of the vault');
  assert.equal(MARKER_FILE, 'tasks-vault.json', 'the name tasks.nvim gives it (vault_marker.lua)');
  assert.equal(wantedFile('vault.json', true), false, 'no file of that name is read by the engine');
  assert.equal(wantedFile('area-groups.json', true), true, 'the engine reads the area groups');
  assert.equal(wantedFile('area-groups.json', false), false);
  assert.equal(wantedFile('commit-links.json', true), true, 'the engine reads the repositories whose commits a report links');
  assert.equal(wantedFile('commit-links.json', false), false);
  assert.equal(wantedFile('time-types.json', true), true, 'the engine reads the types of the calendar entries');
  assert.equal(wantedFile('time-types.json', false), false);
  const { dir } = vaultSelection();
  for (const no of ['.git', '.obsidian', '_Telemetry', 'A/node_modules']) assert.equal(dir(no), false, no);
  assert.equal(dir('A/ROADMAP'), true);
});

test('a folder is read into relative paths, in a fixed order, without what is not a task file', async () => {
  const dir = folder({
    'areas.json': '{}',
    'readme.txt': 'no',
    '.git': { 'HEAD.md': 'no' },
    node_modules: { 'x.md': 'no' },
    zeta: { ROADMAP: { tasks: { 'b.md': 'B', 'a.md': 'A' } }, 'areas.json': 'not at the root' },
    alpha: { 'z.md': 'Z' },
  });
  const got = await readVaultFolder(dir);
  assert.deepEqual([...got.files.keys()], ['alpha/z.md', 'areas.json', 'zeta/ROADMAP/tasks/a.md', 'zeta/ROADMAP/tasks/b.md']);
  assert.equal(dec(got.files.get('zeta/ROADMAP/tasks/a.md')), 'A');
  assert.equal(got.totalBytes, 1 + 2 + 1 + 1);
  assert.deepEqual(got.skipped, []);
});

test('a hostile name never becomes a path', async () => {
  const dir = {
    kind: 'directory',
    name: 'v',
    async *values() {
      for (const name of ['..', 'a/b.md', 'c\\d.md', 'e\0.md', '']) {
        yield { kind: 'file', name, getFile: async () => ({ size: 1, arrayBuffer: async () => enc('x').buffer }) };
      }
      yield { kind: 'directory', name: '../up', values: async function* () {} };
      yield { kind: 'file', name: 'fine.md', getFile: async () => ({ size: 1, arrayBuffer: async () => enc('x').buffer }) };
    },
  };
  const got = await readVaultFolder(dir);
  assert.deepEqual([...got.files.keys()], ['fine.md']);
  assert.equal(got.skipped.length, 6);
  assert.ok(got.skipped.every((s) => s.reason === 'name'));
});

test('a file and a folder named __proto__ are skipped and told, their neighbours are read', async () => {
  // In the file system of the VM they would vanish, read as removed, and the write-back would remove them on disk.
  const disk = fakeDisk({ 'A/ROADMAP/tasks/a.md': 'a', 'A/__proto__/b.md': 'b', 'A/__proto__/deep/c.md': 'c' });
  const got = await readVaultFolder(disk.root);
  assert.deepEqual([...got.files.keys()], ['A/ROADMAP/tasks/a.md']);
  assert.deepEqual(got.skipped.map(({ path, reason }) => [path, reason]), [['A/__proto__', 'name']]);
});

test('a file over the cap is skipped and reported, by the announced size and by the bytes in hand', async () => {
  const big = new Uint8Array(11);
  const dir = folder({ 'small.md': 'ok', 'big.md': big, 'liar.md': 'x' }, 'v', { 'liar.md': 5 });
  const got = await readVaultFolder(dir, { maxFileBytes: 10 });
  assert.deepEqual([...got.files.keys()], ['liar.md', 'small.md']);
  assert.deepEqual(got.skipped, [{ path: 'big.md', reason: 'too-large' }]);

  const liar = folder({ 'liar.md': big }, 'v', { 'liar.md': 1 });
  const got2 = await readVaultFolder(liar, { maxFileBytes: 10 });
  assert.deepEqual(got2.skipped, [{ path: 'liar.md', reason: 'too-large' }], 'the announced size was a lie');
});

test('a file that cannot be read is skipped and reported', async () => {
  const dir = folder({ 'a.md': 'x', 'b.md': 'y' }, 'v', { 'a.md': 'throw' });
  const got = await readVaultFolder(dir);
  assert.deepEqual([...got.files.keys()], ['b.md']);
  assert.deepEqual(got.skipped, [{ path: 'a.md', reason: 'unreadable' }]);
});

test('a folder over a budget is refused as a whole', async () => {
  const many = folder({ 'a.md': '1', 'b.md': '2', 'c.md': '3' });
  await assert.rejects(readVaultFolder(many, { maxFiles: 2 }), (e) => e instanceof FolderLimitError && e.limit === 'maxFiles');
  const heavy = folder({ 'a.md': '123456', 'b.md': '123456' });
  await assert.rejects(readVaultFolder(heavy, { maxTotalBytes: 10 }), (e) => e.limit === 'maxTotalBytes');
  const deep = folder({ a: { b: { c: { 'x.md': 'x' } } } });
  await assert.rejects(readVaultFolder(deep, { maxDepth: 2 }), (e) => e.limit === 'maxDepth');
  assert.ok((await readVaultFolder(deep, { maxDepth: 3 })).files.has('a/b/c/x.md'));
  assert.ok(DEFAULT_LIMITS.maxFiles > 0 && DEFAULT_LIMITS.maxDepth > 0);
});

test('the reader notes the time and the size of every file it took', async () => {
  const dir = {
    kind: 'directory',
    name: 'v',
    async *values() {
      yield { kind: 'file', name: 'a.md', async getFile() { return { size: 3, lastModified: 1234, arrayBuffer: async () => enc('abc').buffer }; } };
      yield { kind: 'file', name: 'b.md', async getFile() { return { size: 1, arrayBuffer: async () => enc('b').buffer }; } };
    },
  };
  const got = await readVaultFolder(dir);
  assert.deepEqual(got.stamps.get('a.md'), { size: 3, lastModified: 1234 });
  assert.deepEqual(got.stamps.get('b.md'), { size: 1, lastModified: undefined }, 'a handle that tells no time gives none');
  assert.deepEqual([...got.stamps.keys()], [...got.files.keys()]);
});

test('the areas of a folder are the folders with ROADMAP or Backlog, as the engine counts them', () => {
  const paths = [
    'B/ROADMAP/tasks/x.md',
    'A/Backlog/TASKS/y.md',
    'A/ROADMAP/TASKS.md',
    'README.md',
    'notes/a.md',
    '_archive/ROADMAP/tasks/z.md',
    '.hidden/ROADMAP/tasks/z.md',
    'TEMPLATES/ROADMAP/t.md',
    'TOOLS/Backlog/t.md',
    'C/ROADMAP',
  ];
  assert.deepEqual(areasIn(paths), ['A', 'B'], 'sorted, once; no _, hidden, TEMPLATES, TOOLS; a file inside is needed');
  assert.deepEqual(areasIn(['v/A/ROADMAP/tasks/a.md', 'A/ROADMAP/tasks/a.md'], 'v/'), ['A']);
  assert.deepEqual(areasIn([]), []);
});

test('a folder that holds the vault one level down names it; the one with most areas wins, a marker more', () => {
  assert.equal(vaultBelow(['tricentis-vault/CS/ROADMAP/tasks/a.md', 'tricentis-vault/README.md', 'other/x.md']), 'tricentis-vault');
  assert.equal(
    vaultBelow(['a/X/ROADMAP/t/1.md', 'b/X/ROADMAP/t/1.md', 'b/Y/Backlog/T/2.md']),
    'b',
    'the most areas',
  );
  assert.equal(vaultBelow(['a/X/ROADMAP/t/1.md', 'b/X/ROADMAP/t/1.md']), 'a', 'a tie goes by name');
  assert.equal(vaultBelow(['a/X/ROADMAP/t/1.md', 'm/tasks-vault.json']), 'm', 'a marker beats areas');
  assert.equal(vaultBelow(['Horizon/ROADMAP/tasks/a.md', 'README.md']), null, 'an area folder holds no vault');
});

test('a folder with no area and no marker is refused, and says where the vault may be', () => {
  const files = (paths) => new Map(paths.map((p) => [p, new Uint8Array()]));
  assert.doesNotThrow(() => assertVault(files(['A/ROADMAP/tasks/a.md'])));
  assert.doesNotThrow(() => assertVault(files(['tasks-vault.json'])), 'a vault with a marker and no area yet');
  assert.throws(() => assertVault(files([])), (e) => e instanceof NoAreasError && e.below === null);
  assert.throws(() => assertVault(files(['ROADMAP/tasks/a.md', 'Backlog/TASKS/b.md'])), (e) => e instanceof NoAreasError && e.below === null, 'an area itself');
  assert.throws(
    () => assertVault(files(['tricentis-vault/CS/ROADMAP/tasks/a.md'])),
    (e) => e instanceof NoAreasError && e.below === 'tricentis-vault' && /tricentis-vault/.test(e.message),
  );
});

test('of the telemetry folder only the months of the two series are read, right in their folder', async () => {
  const good = ['_Telemetry/history/2026-12.jsonl', '_Telemetry/history/learn-2026-01.jsonl'];
  const bad = [
    '_Telemetry/history/2026-13.jsonl',
    '_Telemetry/history/2026-00.jsonl',
    '_Telemetry/history/26-12.jsonl',
    '_Telemetry/history/2026-12.jsonl.bak',
    '_Telemetry/history/.2026-12.jsonl.lock',
    '_Telemetry/history/x2026-12.jsonl',
    '_Telemetry/history/learn-learn-2026-12.jsonl',
    '_Telemetry/history/LEARN-2026-12.jsonl',
    '_Telemetry/history/2026-12.jsonl\n',
    '_Telemetry/history/notes.md',
    '_Telemetry/history/old/2026-12.jsonl',
    '_Telemetry/history/assets/2026-12.jsonl',
    '_Telemetry/2026-12.jsonl',
    '_Telemetry/README.md',
    '_Telemetry/PC/assets/x.png',
    '_telemetry/history/2026-12.jsonl',
    'A/_Telemetry/history/2026-12.jsonl',
    'history/2026-12.jsonl',
    '2026-12.jsonl',
  ];
  for (const path of good) assert.equal(refusalOfPath(path), null, path);
  for (const path of bad) assert.notEqual(refusalOfPath(path), null, JSON.stringify(path));
  const disk = fakeDisk(Object.fromEntries([...good, ...bad, 'A/a.md', 'A/_Telemetry/x.md'].map((p) => [p, 'x'])));
  const got = await readVaultFolder(disk.root);
  assert.deepEqual([...got.files.keys()].sort(), ['A/_Telemetry/x.md', 'A/a.md', ...good].sort());
  assert.deepEqual([got.skipped, got.seriesLeft], [[], []]);
  assert.deepEqual([...(await vaultStamps(disk.root)).keys()].sort(), [...got.files.keys()].sort(), 'the watcher looks at the same files');
});

test('a month over the cap, an unreadable one and the oldest over the common budget are left out, the rest is read', async () => {
  const month = (m) => `_Telemetry/history/${m}.jsonl`;
  const disk = fakeDisk({
    'A/a.md': 'task',
    [month('2026-08')]: 'x',
    [month('2026-09')]: 'x'.repeat(8),
    [month('2026-10')]: 'x'.repeat(8),
    [month('learn-2026-11')]: 'x'.repeat(4),
    [month('2026-11')]: 'x'.repeat(11),
    [month('2026-12')]: 'x'.repeat(8),
    [month('learn-2026-12')]: 'x',
  });
  disk.failOn = (op, path) => op === 'getFile' && path === month('learn-2026-12');
  // the vault itself is as large as it may be: the series has a budget of its own and never refuses the folder
  const got = await readVaultFolder(disk.root, { maxSeriesFileBytes: 10, maxSeriesBytes: 21, maxTotalBytes: 4 });
  assert.deepEqual([...got.files.keys()], ['A/a.md', month('2026-12'), month('learn-2026-11'), month('2026-10')]);
  assert.deepEqual(got.seriesLeft, [
    { path: month('learn-2026-12'), reason: 'unreadable' },
    { path: month('2026-11'), reason: 'too-large' },
    { path: month('2026-09'), reason: 'too-large' },
    // small enough by itself, but older than the first one left out for the budget
    { path: month('2026-08'), reason: 'too-large' },
  ]);
  assert.deepEqual(got.skipped, [], 'nothing of it stops the writes');
  assert.equal((await vaultStamps(disk.root)).get(month('learn-2026-12')), 'unreadable', 'the watcher sees when it can be read again');
});

test('the size a month announces is not believed, and a series that cannot be listed is told, not thrown', async () => {
  const path = '_Telemetry/history/2026-12.jsonl';
  const liar = await readVaultFolder(folder({ _Telemetry: { history: { '2026-12.jsonl': 'x'.repeat(20) } } }, 'vault', { [path]: 1 }), { maxSeriesFileBytes: 10 });
  assert.deepEqual(liar.seriesLeft, [{ path, reason: 'too-large' }]);
  const broken = {
    kind: 'directory',
    name: 'vault',
    async *values() {
      yield* folder({ 'a.md': 'x' }).values();
      yield {
        kind: 'directory',
        name: '_Telemetry',
        // eslint-disable-next-line require-yield
        async *values() {
          throw new Error('no access');
        },
      };
    },
  };
  const got = await readVaultFolder(broken);
  assert.deepEqual([...got.files.keys()], ['a.md']);
  assert.deepEqual([got.skipped, got.seriesLeft], [[], [{ path: '_Telemetry/history', reason: 'unreadable' }]]);
  assert.equal((await vaultStamps(broken)).get('_Telemetry/history'), 'unreadable');
});

test('the claims: read where they are, one too large or not to be listed is told, and nothing else of the git folder is taken', async () => {
  const claim = '{ "by": "x" }';
  const free = await readVaultFolder(folder({ '.claims': { '.gitignore': '*', 'lib.nvim': { 'a.json': claim, 'a.json.tmp': 'x', 'B.json': 'x' } }, 'a.md': 'x' }));
  assert.equal(free.claims, 'folder');
  assert.deepEqual([...free.files.keys()].sort(), ['.claims/.gitignore', '.claims/lib.nvim/a.json', 'a.md']);
  const clone = folder({ '.git': { config: 'secret', '.claims': { 'lib.nvim': { 'a.json': claim } }, refs: { 'a.json': 'x' } } });
  const read = await readVaultFolder(clone);
  assert.equal(read.claims, 'clone');
  assert.deepEqual([...read.files.keys()], ['.git/.claims/lib.nvim/a.json']);
  assert.ok((await vaultStamps(clone)).has('.git/.claims/lib.nvim/a.json'));
  assert.equal((await readVaultFolder(folder({ '.git': 'gitdir: x' }))).claims, 'elsewhere');
  const big = await readVaultFolder(folder({ '.claims': { 'lib.nvim': { 'a.json': 'x'.repeat(64 * 1024 + 1), 'b.json': claim } } }));
  assert.equal(big.claims, 'unreadable');
  assert.deepEqual([...big.files.keys()], ['.claims/lib.nvim/b.json']);
});
