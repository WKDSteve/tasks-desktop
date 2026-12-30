// The engine of the web variant in Node: tasks.nvim at the commit of engine.lock, in wasmoon, with the vim shim, on
// the synthetic vault of the browser tests. No browser, no Neovim for the engine itself.
//
//   node --experimental-strip-types --test web/        (from ui/; REPOS_DIR or TASKS_ENGINE_DIR + LIB_NVIM_DIR)
//
// With TASKS_WEB_COMPARE=1 the documents of every read method are also asked of nvim, on the pinned commits (written from
// the git objects into a temporary folder the test removes again). The VM and the vim shim are the kit's (appkit-web); that
// the shim answers as Neovim and runs no Lua of the folder is tested there.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LuaFactory } from 'wasmoon';
import { EngineVm } from 'appkit-web/lua-vm';
import { ENGINE_DOOR, ENGINE_ENV } from '../src/web/engine.ts';
import { bundle, checkout, gitFiles, readLock, shimText } from './engine-bundle.mjs';
import { edgeFiles } from './edge-vault.mjs';
import { nvimEnv } from './nvim-env.mjs';
import { testDir } from './tmp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = resolve(here, '..', '..', 'e2e', 'fixture', 'vault');
// As the page carries it.
const SHIM = shimText();
const ROOT = '/vault';
const COMPARE = process.env.TASKS_WEB_COMPARE === '1';
const NEEDS_NVIM = !COMPARE && 'set TASKS_WEB_COMPARE=1 (needs nvim)';

function vaultFiles(dir) {
  const files = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else files[`${ROOT}/${relative(dir, p).replaceAll('\\', '/')}`] = readFileSync(p);
    }
  };
  walk(dir);
  return files;
}

/** The Lua VM of `engine()`, which the kit keeps to itself: seen when it is made. */
let vm;
let enginePromise;
function engine() {
  enginePromise ??= (async () => {
    const logs = [];
    const factory = new LuaFactory();
    const createEngine = factory.createEngine.bind(factory);
    factory.createEngine = async (options) => (vm = await createEngine(options));
    const e = await EngineVm.create({
      door: ENGINE_DOOR,
      env: ENGINE_ENV,
      factory,
      bundle: bundle(),
      shim: SHIM,
      log: (level, message) => logs.push(`${level} ${message}`),
    });
    e.mount(vaultFiles(fixture));
    e.logs = logs;
    return e;
  })();
  return enginePromise;
}

/** Lua run in the engine's VM; for the tests only. */
async function lua(code) {
  await engine();
  return vm.doStringSync(code);
}

function decode(result) {
  assert.equal(result.code, null, `error document: ${result.text}`);
  return JSON.parse(result.text);
}

/** The files of `commit` under `prefixes`, written below `target` from the git objects (no archive, no tar). */
function materialize(repo, commit, prefixes, target) {
  for (const [path, content] of gitFiles(repo, commit, prefixes)) {
    const file = join(target, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return target;
}

test('hello answers with the handshake of the pinned engine', async () => {
  const e = await engine();
  const doc = decode(e.call('hello', null, { root: ROOT }));
  assert.equal(doc.kind, 'tasks.hello');
  assert.equal(doc.schema, 1);
  assert.ok(doc.capabilities.length > 0, 'capabilities');
  assert.ok(doc.enums.status.includes('open'), 'enums.status');
  // no Neovim runs in the browser, and the document says so instead of naming a version
  assert.equal(doc.engine.nvim, 'web+Lua5.4');
  // the canonical bytes of lib.nvim.json.canonical: "<" is escaped, as nvim writes it
  assert.match(e.call('hello', null, { root: ROOT }).text, /"\\u003cn>d"/);
});

test('vim.fn.mkdir raises E739 as Neovim does, os.exit is refused', async () => {
  await engine();
  assert.match(String(await lua('return select(2, pcall(vim.fn.mkdir, "/vault"))')), /E739/);
  assert.equal(await lua('return vim.fn.mkdir("/made/deep/down", "p")'), 1);
  assert.match(String(await lua('return select(2, pcall(os.exit, 1))')), /not available in the browser/);
  // `$VAR` in a path as Neovim: replaced when set, kept when not, kept on request
  assert.equal(await lua('vim.env.WEB_T = "/x"; return vim.fs.normalize("$WEB_T/a/$WEB_NOT_SET")'), '/x/a/$WEB_NOT_SET');
  assert.equal(await lua('return vim.fs.normalize("$WEB_T/a", { expand_env = false })'), '$WEB_T/a');
  // the screen's width of a text is the editor's: refused by name, not counted wrong
  assert.match(String(await lua('return select(2, pcall(vim.fn.strdisplaywidth, "a\\tb"))')), /strdisplaywidth/);
  // a callback would never come: refused at once, like fs_stat's
  assert.match(String(await lua('return select(2, pcall(vim.uv.fs_scandir, "/vault", function() end))')), /callbacks/);
});

test('a door that cannot load the engine still answers one tasks.error document', async () => {
  const bare = await EngineVm.create({ door: ENGINE_DOOR, env: ENGINE_ENV, factory: new LuaFactory(), bundle: { engine: readLock(), modules: {} }, shim: SHIM });
  const r = bare.call('hello', null, { root: ROOT });
  assert.equal(r.code, 'internal');
  const doc = JSON.parse(r.text);
  assert.equal(doc.kind, 'tasks.error');
  assert.match(doc.message, /tasks_nvim\.api/);
  bare.close();
});

// The documents of the web engine are those of nvim on the same commit, byte for byte. Masked are only the fields that
// must differ: the time of the answer and the runtime (`engine`: no Neovim in the browser).
const READ_METHODS = [
  'hello', 'areas', 'snapshot', 'list', 'next', 'links', 'groupings', 'views', 'lists', 'order', 'finished', 'check',
  'estimate', 'waits', 'plan_compare', 'release_state', 'paths', 'reports', 'meeting_bodies',
];
const BY_ID = ['task', 'done_preview', 'plan_for', 'task_tree'];
/** The learning path of the fixture (`tasks.path` takes the id of a path, not of a task). */
const PATH_CASE = ['path', JSON.stringify({ id: 'lib.nvim/lua-lernen' })];
/** The activity per day and per week of a window with days of its own (the default window ends today). */
const ACTIVITY_CASES = [
  ['activity', JSON.stringify({ since: '2025-06-01', until: '2026-12-31', by: 'day' })],
  ['activity', JSON.stringify({ since: '2025-06-01', until: '2026-12-31', by: 'week', area: 'lib.nvim' })],
];

/** The working order of an area, plain, the quick variant and for one actor (capability `work_order`). */
const WORK_ORDER_CASES = [
  ['work_order', JSON.stringify({ area: 'lib.nvim' })],
  ['work_order', JSON.stringify({ area: 'lib.nvim', variant: 'quick' })],
  ['work_order', JSON.stringify({ area: 'lib.nvim', actor: 'none' })],
];

/** Calendars of other programs (`time_read_ics`), the engine's own examples of the pinned commit, a window and none. */
function icsCases() {
  const lock = readLock();
  const files = [...gitFiles(checkout('TASKS_ENGINE_DIR', 'tasks.nvim'), lock.commit, ['TESTS/fixtures/ics/'])];
  assert.ok(files.length >= 3, `the engine has examples: ${files.length}`);
  return files.flatMap(([, content]) => [{}, { from: '2026-07-01', to: '2026-12-31', tz: 'Europe/Vienna' }].map((more) => ['time_read_ics', JSON.stringify({ text: Buffer.from(content).toString('utf8'), ...more })]));
}

const mask = (text) =>
  text.trim().replace(/"generated_at":"[^"]*"/g, '"generated_at":"*"').replace(/"time":"\d\d:\d\d"/g, '"time":"*"').replace(/"engine":\{[^}]*\}/g, '"engine":{*}');

/** `nvim -l tasks.lua call <method>` of the pinned commits on `vault`, written from the git objects into a temp folder. */
function nvimCaller(t, label, vault) {
  const lock = readLock();
  const dir = testDir(t, label);
  const engineDir = materialize(checkout('TASKS_ENGINE_DIR', 'tasks.nvim'), lock.commit, ['lua/', 'scripts/'], join(dir, 'tasks.nvim'));
  const libDir = materialize(checkout('LIB_NVIM_DIR', 'lib.nvim'), lock.lib_commit, ['lua/'], join(dir, 'lib.nvim'));
  return (method, params) => {
    const args = ['--headless', '-u', 'NONE', '-l', join(engineDir, 'scripts', 'tasks.lua'), 'call', method];
    if (params) args.push(`--params=${params}`);
    args.push(`--vault=${vault(dir)}`);
    try {
      return execFileSync('nvim', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: nvimEnv(dir, { LIB_NVIM_DIR: libDir }) });
    } catch (err) {
      return String(err.stdout ?? err);
    }
  };
}

// Without nvim too: every read method answers its document, never `tasks.error` (a function the shim lacks makes the
// engine fail one method only, which the page then shows as a tile that stays at "Loading").
test('every read method answers a document of the engine, not an error', async () => {
  const e = await engine();
  const id = JSON.parse(e.call('list', null, { root: ROOT }).text).items[0].id;
  const cases = [...READ_METHODS.map((m) => [m]), ...BY_ID.map((m) => [m, JSON.stringify({ id })]), PATH_CASE, ...ACTIVITY_CASES, ...WORK_ORDER_CASES];
  for (const [method, params] of cases) {
    const doc = JSON.parse(e.call(method, params ? `{"params":${params}}` : null, { root: ROOT }).text);
    assert.notEqual(doc.kind, 'tasks.error', `${method}: ${doc.message}`);
  }
});

test('the activity by session says that it has no git to read, and still gives the totals', async () => {
  // not compared with nvim: its vault of the test is a checkout with commits, the page reads a folder without git
  const e = await engine();
  const doc = decode(e.call('activity', '{"params":{"since":"2025-06-01","until":"2026-12-31","by":"session"}}', { root: ROOT }));
  assert.equal(doc.kind, 'tasks.activity');
  assert.equal(doc.unavailable, 'no_git');
  assert.deepEqual(doc.sessions, []);
  assert.ok(doc.total.created > 0, 'the totals come from the files');
});

test('how a plan grew is counted without git by the days its files were made', async () => {
  // not compared on the fixture: it is a checkout with commits for nvim, the page reads a folder without git
  const e = await engine();
  const doc = decode(e.call('plan_history', '{"params":{"id":"lib.nvim/the-plan"}}', { root: ROOT }));
  assert.equal(doc.kind, 'tasks.plan_history');
  assert.deepEqual([doc.basis, doc.unavailable], ['created', 'no_git']);
  assert.equal(doc.points.at(-1).total, 3);
  assert.equal(doc.points.at(-1).done, 1);
});

test('every read method answers as nvim does on the same commit', { skip: NEEDS_NVIM }, async (t) => {
  const nvim = nvimCaller(t, 'compare', () => fixture);
  const e = await engine();
  const id = JSON.parse(e.call('list', null, { root: ROOT }).text).items[0].id;
  const cases = [...READ_METHODS.map((m) => [m]), ...BY_ID.map((m) => [m, JSON.stringify({ id })]), PATH_CASE, ...ACTIVITY_CASES, ...WORK_ORDER_CASES];
  for (const [method, params] of cases) {
    const web = e.call(method, params ? `{"params":${params}}` : null, { root: ROOT }).text;
    assert.equal(mask(web), mask(nvim(method, params)), `${method} differs`);
  }
});

// The files a real vault grows over the years (edge-vault.mjs): CRLF, a byte order mark, heads that are not YAML,
// invalid bytes, text outside ASCII, numbers and dates that are none, names with a space, a folder as a task, ties in
// the order, a few hundred tasks. The measure is nvim: both answer on the same files and the documents must match:
// every page of `list` and `finished`, and every open and finished task that is not a generated one, by its id.
// The documents are compared as text: the bytes that are no UTF-8 (the task `invalid-utf8`) become U+FFFD on both
// sides before they are compared, so two different wrong bytes there would not be told apart.
test('the edge cases of a real vault answer as nvim does, for every read method and every task', { skip: NEEDS_NVIM }, async (t) => {
  const files = edgeFiles();
  const e = await EngineVm.create({ door: ENGINE_DOOR, env: ENGINE_ENV, factory: new LuaFactory(), bundle: bundle(), shim: SHIM, log: () => {} });
  e.mount(Object.fromEntries(Object.entries(files).map(([path, bytes]) => [`${ROOT}/${path}`, bytes])));
  // Written once, at the first call (not again for each of the some hundred calls).
  let written = null;
  const nvim = nvimCaller(t, 'edge', (dir) => {
    if (written) return written;
    const target = join(dir, 'vault'); // named as the mount: the id of the vault is in the documents
    for (const [path, bytes] of Object.entries(files)) {
      mkdirSync(dirname(join(target, path)), { recursive: true });
      writeFileSync(join(target, path), bytes);
    }
    written = target;
    return target;
  });
  const differs = [];
  const check = (method, params) => {
    const web = e.call(method, params ? `{"params":${params}}` : null, { root: ROOT }).text;
    const there = nvim(method, params);
    if (mask(web) !== mask(there)) differs.push(`${method} ${params ?? ''}`.trim());
  };
  for (const method of READ_METHODS) check(method);
  // every report and reference work of the edge vault, by its id, and the list of each kind
  for (const kind of ['report', 'reference']) check('reports', JSON.stringify({ kind }));
  const documents = JSON.parse(e.call('reports', null, { root: ROOT }).text).items ?? [];
  assert.ok(documents.length >= 5, `the reports of the edge vault are read: ${documents.length}`);
  for (const item of documents) check('report', JSON.stringify({ id: item.id }));
  for (const item of documents) check('report_named_by', JSON.stringify({ id: item.id }));
  for (const item of documents) check('report_named_by', JSON.stringify({ id: item.id, finished: true }));
  // the web engine reads commit-links.json of the vault too: the commit of the spike carries its address
  const spike = JSON.parse(e.call('report', JSON.stringify({ params: { id: 'edge.nvim/2026-01-05_spike' } }), { root: ROOT }).text);
  const commit = (spike.refs ?? []).find((r) => r.kind === 'commit');
  assert.equal(commit?.url, 'https://github.com/octo-org/Lib.nvim/commit/0123abc', JSON.stringify(spike.refs));
  // it reads time-types.json too: the own type of an entry has its name, the wrong one is said, as nvim says it
  const days = JSON.stringify({ since: '2026-01-08', until: '2026-01-08' });
  for (const method of ['time_entries', 'time_stats']) check(method, days);
  check('time_type_list');
  const types = JSON.parse(e.call('time_type_list', null, { root: ROOT }).text);
  assert.ok(types.time_types, JSON.stringify(types).slice(0, 600));
  assert.equal(types.time_types.at(-1).name, 'club');
  assert.equal(types.notes.length, 1, JSON.stringify(types.notes));
  // the activity of the edge vault: days that are none, finished files without a day, CRLF heads (by week: some years)
  for (const [method, params] of ACTIVITY_CASES) check(method, params);
  check('activity', JSON.stringify({ since: '2020-01-01', until: '2026-12-31', by: 'week' }));
  // how a plan grew: the same days without a history of git, only the word why there is none differs (nvim has a git),
  // and with it the digest of the document
  const grown = JSON.stringify({ id: 'edge.nvim/the-plan' });
  const why = (text) => mask(text).replace(/"unavailable":"no_\w+"/, '"unavailable":"*"').replace(/"digest":"[^"]*"/, '"digest":"*"');
  assert.equal(why(e.call('plan_history', `{"params":${grown}}`, { root: ROOT }).text), why(nvim('plan_history', grown)), 'plan_history differs');
  // `list` and `finished` give a page of 100 at most: every page, by the offset, each compared with nvim's.
  const pages = (method) => {
    const items = [];
    for (let offset = 0; offset !== undefined && offset !== null; ) {
      const params = JSON.stringify({ limit: 100, offset });
      check(method, params);
      const page = JSON.parse(e.call(method, `{"params":${params}}`, { root: ROOT }).text);
      items.push(...(page.items ?? []));
      offset = page.next_offset;
    }
    return items;
  };
  const open = pages('list');
  const finished = pages('finished');
  assert.ok(open.length >= 150, `the edge vault is read: ${open.length} open tasks`);
  assert.ok(finished.length >= 3, `the finished edge cases are read: ${finished.length}`);
  // every hand made task, open or finished, by its id (the generated ones are in the pages already)
  for (const item of [...open, ...finished].filter((x) => !x.id.includes('/gen-'))) {
    for (const method of BY_ID) check(method, JSON.stringify({ id: item.id }));
  }
  assert.deepEqual(differs, [], 'the documents that differ from nvim');
});

test('the calendar of another program is read as nvim reads it', { skip: NEEDS_NVIM }, async (t) => {
  const nvim = nvimCaller(t, 'ics', () => fixture);
  const e = await engine();
  let entries = 0;
  for (const [method, params] of icsCases()) {
    const web = e.call(method, `{"params":${params}}`, { root: ROOT }).text;
    assert.equal(mask(web), mask(nvim(method, params)), `${params.slice(-80)} differs`);
    entries += JSON.parse(web).blocks?.entries?.length ?? 0;
  }
  assert.ok(entries > 5, `the examples hold events: ${entries}`);
});

test('an unknown method is a tasks.error, not a throw', async () => {
  const e = await engine();
  const result = e.call('no_such_method', null, { root: ROOT });
  assert.notEqual(result.code, null);
  assert.equal(JSON.parse(result.text).kind, 'tasks.error');
});

test('the write functions of the shim fail by name and like libuv: a callback, a number as flags, an unknown function, a folder', async () => {
  await engine();
  const fail = async (code) => String(await lua(`return select(2, pcall(function() ${code} end))`));
  for (const call of ['fs_open("/vault/x.md", "r", 438, function() end)', 'fs_write(1, "x", 0, function() end)', 'fs_read(1, 1, 0, function() end)', 'fs_close(1, function() end)', 'fs_fsync(1, function() end)', 'fs_copyfile("/a", "/b", 0, function() end)']) {
    assert.match(await fail(`vim.uv.${call}`), /callbacks are not available/, call);
  }
  assert.match(await fail('vim.uv.fs_open("/vault/x.md", 577, 438)'), /unsupported flags 577/);
  assert.match(await fail('vim.uv.fs_chmod("/vault/x.md", 438)'), /vim\.uv\.fs_chmod is not available in the browser/);
  assert.match(await fail('vim.uv.fs_fchmod(1, 438)'), /vim\.uv\.fs_fchmod is not available/, 'the engine asks inside pcall; the gap still has its name');
  // a folder is not opened for writing, a missing parent is ENOENT, a file where a folder is needed is ENOTDIR
  assert.equal(await lua('local fd, err, code = vim.uv.fs_open("/vault", "w", 420); return tostring(fd) .. "|" .. code'), 'nil|EISDIR');
  assert.equal(await lua('local fd, err, code = vim.uv.fs_open("/vault/nodir/x.md", "wx", 420); return tostring(fd) .. "|" .. code'), 'nil|ENOENT');
  await lua('local fd = vim.uv.fs_open("/vault/plainfile.md", "w", 420); vim.uv.fs_write(fd, "x", 0); vim.uv.fs_close(fd)');
  assert.equal(await lua('local fd, err, code = vim.uv.fs_open("/vault/plainfile.md/x.md", "wx", 420); return tostring(fd) .. "|" .. code'), 'nil|ENOTDIR');
  // a descriptor that was closed is gone, one that was opened to read cannot write
  assert.equal(await lua('local fd = vim.uv.fs_open("/vault/plainfile.md", "r", 438); local ok, err, code = vim.uv.fs_write(fd, "y", 0); vim.uv.fs_close(fd); return tostring(ok) .. "|" .. code'), 'nil|EBADF');
  assert.equal(await lua('return select(3, vim.uv.fs_read(9999, 1, 0))'), 'EBADF');
  // the file that was written is whole after the close, byte for byte
  assert.equal(await lua('local fd = vim.uv.fs_open("/vault/plainfile.md", "r", 438); local s = vim.uv.fs_read(fd, 10, 0); vim.uv.fs_close(fd); return s'), 'x');
});

test('a write of the engine through its own functions leaves the files as the engine meant: atomic write over an existing file, exclusive create, lock released', async () => {
  await engine();
  const result = await lua(`
    local fsio = require("tasks_nvim.fsio")
    local path = "/vault/atomic/over.md"
    local made = { fsio.create_exclusive(path, "first\\n") }
    local again = { fsio.create_exclusive(path, "second\\n") }
    -- a NUL or a byte that is no UTF-8 would damage a note: the engine writes neither into a .md file
    local damaged = fsio.write_atomic(path, "bad\\0\\255\\n")
    local over = { fsio.write_atomic(path, "thïrd\\n") }
    local locked = { fsio.with_lock(path, function() return "inside", fsio.read(path) end) }
    local names = {}
    for _, n in ipairs(vim.fn.readdir("/vault/atomic")) do names[#names + 1] = n end
    return table.concat({ tostring(made[1]), tostring(again[1]), tostring(again[2]), tostring(damaged), tostring(over[1]), locked[1], #locked[2], table.concat(names, ",") }, "|")
  `);
  assert.equal(result, 'true|false|exists|false|true|inside|7|over.md', 'no temporary file and no lock file stays behind');
});

// "Paste an intent" (wkd-intent/1): the engine in the page is the check, as it is beside a hub. The golden examples are
// the engine's own copies of the schema's (TESTS/intent of the pinned commit), and what breaks a rule is refused with
// nothing written: too large, a class that may not leave, an absolute path, an action of another app.
test('an intent is checked by the engine in the page: the golden examples, and what breaks a rule', async () => {
  const e = await engine();
  const lock = readLock();
  const goldens = new Map(
    [...gitFiles(checkout('TASKS_ENGINE_DIR', 'tasks.nvim'), lock.commit, ['TESTS/intent/'])].map(([path, content]) => [
      path.split('/').pop(),
      JSON.parse(Buffer.from(content).toString('utf8')),
    ]),
  );
  const ask = (intent) => e.call('intent', JSON.stringify({ params: { intent } }), { root: ROOT });
  const files = () => JSON.stringify(decode(e.call('snapshot', null, { root: ROOT })).tasks.map((t) => t.id));
  const before = files();

  // The finding of the example names an area of its own vault; here it is one of this vault.
  const fresh = structuredClone(goldens.get('tasks.new.json'));
  fresh.finding.area = 'lib.nvim';
  const would = decode(ask(fresh));
  assert.equal(would.kind, 'tasks.intent');
  assert.equal(would.outcome, 'would_create');
  assert.equal(would.area, 'lib.nvim');
  assert.equal(would.title, fresh.finding.title);
  // An area this vault does not have is refused, in words.
  const elsewhere = ask(goldens.get('tasks.new.json'));
  assert.equal(elsewhere.code, 'invalid_argument', elsewhere.text);

  // tasks.show: a task of this vault, and one that is not there.
  const show = structuredClone(goldens.get('tasks.show.json'));
  assert.equal(decode(ask(show)).outcome, 'not_found');
  show.target.id = 'lib.nvim/alpha';
  const shown = decode(ask(show));
  assert.equal(shown.outcome, 'shown');
  assert.equal(shown.id, 'lib.nvim/alpha');

  const refused = (change, why) => {
    const intent = structuredClone(fresh);
    change(intent);
    const r = ask(intent);
    assert.equal(r.code, 'invalid_argument', `${why}: ${r.text}`);
    assert.match(JSON.parse(r.text).message, /intent refused/, why);
  };
  refused((i) => (i.finding.class = 'private'), 'a class that may not leave');
  refused((i) => (i.finding.where.file = 'C:\\Users\\x\\secret.lua'), 'an absolute path');
  refused((i) => (i.finding.where.file = '../outside.lua'), 'a way out of the repository');
  refused((i) => (i.finding.repro = '~/bin/run'), 'a home path in the repro');
  refused((i) => (i.finding.excerpt = 'x'.repeat(70 * 1024)), 'larger than an intent may be');
  refused((i) => (i.finding.title = 'x'.repeat(200)), 'a title over its length');
  refused((i) => (i.finding.run.url = 'https://elsewhere.example/run'), 'a run that is not on GitHub');
  refused((i) => (i.schema = 'wkd-intent/2'), 'a higher version');
  refused((i) => (i.mode = 'agent'), 'a mode tasks does not take');
  // The actions of the other apps: every golden example that is not tasks' is refused.
  for (const name of ['rules.new.json', 'rules.show.json', 'ai.handoff.json']) {
    const r = ask(goldens.get(name));
    assert.equal(r.code, 'invalid_argument', `${name}: ${r.text}`);
  }
  assert.equal(files(), before, 'nothing was written by any of it');
});
