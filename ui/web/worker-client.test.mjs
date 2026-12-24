// The page's client, the worker and the hub together, on the synthetic vault of the browser tests: the real engine in
// wasmoon, the worker started in-process, messages copied the way a worker's are. No browser, no Neovim.
//
//   node --experimental-strip-types --test web/worker-client.test.mjs        (from ui/; needs wasmoon and the engine checkouts)

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test as base } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LuaFactory } from 'wasmoon';
import { WorkerClient } from 'appkit-web/lua-client';
import { createBrowserHub } from '../src/web/client.ts';
import { EngineVm } from 'appkit-web/lua-vm';
import { ENGINE_DOOR, ENGINE_ENV, engineInit } from '../src/web/engine.ts';
import { startWorker } from 'appkit-web/lua-worker';
import { bundle, readLock, shimText } from './engine-bundle.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = resolve(here, '..', '..', 'e2e', 'fixture', 'vault');
// As the page carries it.
const SHIM = shimText();
const ROOT = '/vault';

// An answer that never comes (a wrong id, a lost message) must fail the test, not hang the run. A guard against a hang,
// not a measure: the first case starts the Lua VM (2.3 s on a quiet machine), which took over 30 s under full load.
const test = (name, fn) => base(name, { timeout: 120_000 }, fn);

/** The fixture vault as the folder reader hands it over: relative path -> bytes. */
function vaultFiles() {
  const files = new Map();
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else files.set(relative(fixture, p).replaceAll('\\', '/'), new Uint8Array(readFileSync(p)));
    }
  };
  walk(fixture);
  return files;
}

/** A worker in this process: a port for the client and a scope for `startWorker`, every message copied. */
function pair() {
  const port = { onmessage: null, postMessage: (m) => queueMicrotask(() => scope.onmessage({ data: structuredClone(m) })) };
  const scope = {
    fetch: async () => new Response(''),
    onmessage: null,
    postMessage: (m) => queueMicrotask(() => port.onmessage?.({ data: structuredClone(m) })),
  };
  startWorker(scope, { factory: () => new LuaFactory() });
  return port;
}

const INIT = () => engineInit({ wasm: new ArrayBuffer(0), bundle: bundle(), shim: SHIM });
// What the clock says: two calls a moment apart may stand on either side of a minute (`time` of hello, 23:06 and 23:07
// in run 47714062698) or of midnight (`today`). The other comparisons with the engine mask the same (`engine.test.mjs`).
const mask = (text) =>
  text
    .replace(/"generated_at":"[^"]*"/g, '"generated_at":"*"')
    .replace(/"time":"\d\d:\d\d"/g, '"time":"*"')
    .replace(/"today":"\d{4}-\d\d-\d\d"/g, '"today":"*"');

let started;
/** One client with a started engine and the fixture mounted: every test shares it (a VM starts in about a second). */
function ready() {
  started ??= (async () => {
    const client = new WorkerClient(pair());
    await client.init(INIT());
    await client.mount(ROOT, vaultFiles());
    return client;
  })();
  return started;
}

test('the worker answers a call over the mounted vault as the engine itself does', async () => {
  const client = await ready();
  const direct = await EngineVm.create({ door: ENGINE_DOOR, env: ENGINE_ENV, factory: new LuaFactory(), bundle: bundle(), shim: SHIM });
  direct.mount(Object.fromEntries([...vaultFiles()].map(([p, b]) => [`${ROOT}/${p}`, b])));
  for (const method of ['hello', 'areas', 'snapshot', 'list', 'links', 'groupings']) {
    const viaWorker = await client.call(method, null, { root: ROOT });
    const here = direct.call(method, null, { root: ROOT });
    assert.equal(viaWorker.code, null, method);
    assert.equal(mask(viaWorker.text), mask(here.text), method);
  }
  direct.close();
});

test('two answers of hello a minute or a day apart compare equal', async () => {
  const client = await ready();
  const { text } = await client.call('hello', null, { root: ROOT });
  assert.match(text, /"time":"\d\d:\d\d"/);
  assert.match(text, /"today":"\d{4}-\d\d-\d\d"/);
  const minute = text.includes('"time":"00:00"') ? '00:01' : '00:00';
  const later = text.replace(/"time":"\d\d:\d\d"/, `"time":"${minute}"`).replace(/"today":"\d{4}-\d\d-\d\d"/, '"today":"1999-12-31"');
  assert.notEqual(later, text);
  assert.equal(mask(later), mask(text));
});

test('a refusal of the engine is a result with a code, an unknown method too', async () => {
  const client = await ready();
  const r = await client.call('no_such_method', null, { root: ROOT });
  assert.notEqual(r.code, null);
  assert.equal(JSON.parse(r.text).kind, 'tasks.error');
});

test('answers find their own question when several are in flight', async () => {
  const client = await ready();
  const methods = ['links', 'areas', 'groupings', 'views', 'lists', 'hello'];
  const kinds = await Promise.all(methods.map(async (m) => JSON.parse((await client.call(m, null, { root: ROOT })).text).kind));
  assert.deepEqual(kinds, ['tasks.links', 'tasks.areas', 'tasks.groupings', 'tasks.views', 'tasks.lists', 'tasks.hello']);
});

test('the hub of the page serves the routes over the worker', async () => {
  const client = await ready();
  const lock = readLock();
  const hub = createBrowserHub(client, { root: ROOT, version: '0.0.0-test', build: null, pinned: { engine: lock.commit, lib: lock.lib_commit } });
  const snap = await hub.fetch('/api/tasks/snapshot');
  assert.equal(snap.status, 200);
  const doc = await snap.json();
  assert.ok(doc.tasks.length > 0, 'the fixture has tasks');
  const id = doc.tasks[0].id;
  const task = await hub.fetch(`/api/tasks/task?id=${id}`);
  assert.equal(task.status, 200);
  assert.equal((await task.json()).kind, 'tasks.task');
  const tag = snap.headers.get('etag');
  assert.ok(tag, 'the snapshot carries its tag');
  assert.equal((await hub.fetch('/api/tasks/snapshot', { headers: { 'If-None-Match': tag } })).status, 304);
  assert.equal((await hub.fetch('/api/tasks/task?id=nope')).status, 400);
  assert.equal((await hub.fetch('/api/tasks/task?id=lib.nvim/does-not-exist')).status, 404);
  // `finished=1`: the finished task of the id, from its area's Backlog (capability `task_finished`), as the hub.
  const done = await hub.fetch('/api/tasks/task?id=lib.nvim/old-done&finished=1');
  assert.equal(done.status, 200);
  const doneDoc = await done.json();
  assert.equal(doneDoc.finished, true);
  assert.equal(doneDoc.task.file, 'lib.nvim/Backlog/TASKS/2026-01-02_old-done.md');
  assert.equal((await hub.fetch('/api/tasks/task?id=lib.nvim/old-done')).status, 404, 'not among the open tasks');
  assert.equal((await hub.fetch('/api/tasks/task?id=lib.nvim/old-done&finished=0')).status, 400);
  const about = await (await hub.fetch('/api/tasks/about')).json();
  assert.equal(about.mode, 'web');
  assert.equal(about.pinned.engine, lock.commit);
  const areas = await (await hub.fetch('/api/tasks/areas')).json();
  assert.equal(areas.kind, 'hub.areas');
  assert.deepEqual(areas.unclassified, areas.areas.map((a) => a.name), 'without a class file every area is unclassified');
});

test('nothing changed after the mount, and a second mount replaces the vault', async () => {
  const client = await ready();
  assert.deepEqual(await client.changes(), { added: [], modified: [], removed: [], removedDirs: [] });
  const before = JSON.parse((await client.call('list', null, { root: ROOT })).text).items.length;
  assert.ok(before > 1);

  const only = new Map([...vaultFiles()].slice(0, 1));
  await client.mount(ROOT, only);
  const after = JSON.parse((await client.call('list', null, { root: ROOT })).text).items.length;
  assert.ok(after < before, `the old files are gone from the VM (${before} -> ${after})`);
  await client.mount(ROOT, vaultFiles());
  assert.equal(JSON.parse((await client.call('list', null, { root: ROOT })).text).items.length, before);
});

test('a path that leaves the vault, or a root outside the VM, is refused and mounts nothing', async () => {
  const client = await ready();
  for (const bad of ['../outside.md', 'a/../b.md', '/abs.md', 'a//b.md', 'a\\b.md', '']) {
    await assert.rejects(client.mount(ROOT, { [bad]: new Uint8Array(1) }), /not a plain path/, JSON.stringify(bad));
  }
  await assert.rejects(client.mount('vault', new Map()), /absolute folder/);
  await assert.rejects(client.mount('/', new Map()), /absolute folder/);
  // the vault that was there is still there
  assert.ok(JSON.parse((await client.call('list', null, { root: ROOT })).text).items.length > 1);
});

test('after a mount that stopped half way no question tells files as removed, until the next whole mount', async () => {
  const client = await ready();
  // The second path needs a folder where the first one is a file: the mount stops in the middle.
  const broken = new Map([['A/x.md', new Uint8Array(1)], ['A/x.md/y.md', new Uint8Array(1)]]);
  for (const root of [ROOT, '/other']) {
    await assert.rejects(client.mount(root, broken), root);
    await assert.rejects(client.changes(), /no folder is mounted/, root);
    await assert.rejects(client.pendingFiles(), /no folder is mounted/, root);
    await assert.rejects(client.accept({ added: [], modified: [], removed: [], removedDirs: [] }), /no folder is mounted/, root);
    await client.mount(ROOT, vaultFiles());
    assert.deepEqual(await client.changes(), { added: [], modified: [], removed: [], removedDirs: [] }, root);
  }
});

test('before init every question is refused by name, and a closed client asks nothing', async () => {
  const early = new WorkerClient(pair());
  await assert.rejects(early.call('hello', null, { root: ROOT }), /not started/);
  await assert.rejects(early.mount(ROOT, new Map()), /not started/);
  await assert.rejects(early.changes(), /not started/);
  early.close();
  await assert.rejects(early.call('hello', null, { root: ROOT }), /closed/);
});

test('close rejects what is still waiting', async () => {
  const silent = new WorkerClient({ onmessage: null, postMessage() {} });
  const waiting = silent.call('hello', null, { root: ROOT });
  silent.close();
  await assert.rejects(waiting, /closed/);
});

test('a worker that does not start, or fails, rejects what waits instead of leaving it waiting', async () => {
  const port = { onmessage: null, postMessage() {} };
  const client = new WorkerClient(port);
  const waiting = [client.init(INIT()), client.call('list', null, { root: ROOT })];
  assert.equal(typeof port.onerror, 'function', 'the client listens for the failure');
  port.onerror({ message: 'SyntaxError: x' });
  for (const w of waiting) await assert.rejects(w, /the worker failed: SyntaxError: x/);
  client.close();
  assert.equal(port.onerror, null);
});

test('a second init is refused by the worker and the first engine keeps answering', async () => {
  const client = await ready();
  await assert.rejects(client.init(INIT()), /already started/);
  assert.equal((await client.call('hello', null, { root: ROOT })).code, null);
});

test('the search of the page finds a word of a text, and the new text once the vault was read again', async () => {
  const client = new WorkerClient(pair());
  await client.init(INIT());
  const files = vaultFiles();
  const path = 'cascade.nvim/ROADMAP/tasks/eta.md';
  const original = new TextDecoder().decode(files.get(path));
  assert.match(original, /A summary line for eta\./);
  await client.mount(ROOT, files);
  const lock = readLock();
  const hub = createBrowserHub(client, { root: ROOT, version: '0.0.0-test', build: null, pinned: { engine: lock.commit, lib: lock.lib_commit } });
  const find = async (q) => (await hub.fetch(`/api/tasks/search?q=${encodeURIComponent(q)}`)).json();

  const before = await find('SUMMARY LINE for eta');
  assert.equal(before.status, 'ready');
  assert.equal(before.partial, false, 'every text was searched');
  const tasks = JSON.parse((await client.call('list', null, { root: ROOT })).text).items.length;
  assert.equal(before.indexed, tasks, 'every open task is in');
  // `eta` is in zeta and theta too: a word is found inside a word, as the Rust hub finds it. The whole phrase ranks first.
  assert.equal(before.hits[0].id, 'cascade.nvim/eta');
  assert.ok(before.hits.slice(1).every((h) => h.score < before.hits[0].score));
  assert.deepEqual(before.hits[0].snippet.marks.map(([a, b]) => before.hits[0].snippet.text.slice(a, b)), ['summary', 'line', 'for', 'eta']);
  assert.equal((await find('zanzibar')).total, 0);

  files.set(path, new TextEncoder().encode(original.replace('A summary line for eta.', 'A zanzibar line for eta.')));
  await client.mount(ROOT, files);
  hub.notify();
  const after = await find('zanzibar');
  assert.deepEqual(after.hits.map((h) => h.id), ['cascade.nvim/eta'], 'the changed file is searched with its new text');
  assert.ok(!(await find('summary line for eta')).hits.some((h) => h.id === 'cascade.nvim/eta'), 'and not with the old one');
  client.close();
});

test('init moves the WASM to the worker instead of copying it', async () => {
  const sent = [];
  const port = { onmessage: null, postMessage: (message, transfer) => sent.push([message, transfer]) };
  const client = new WorkerClient(port);
  const wasm = new ArrayBuffer(8);
  const starting = client.init({ wasm, bundle: { engine: { commit: 'c', lib_commit: 'l' }, modules: {} }, shim: '' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0].type, 'init');
  assert.equal(sent[0][0].wasm, wasm);
  assert.deepEqual(sent[0][1], [wasm], 'the buffer is in the transfer list');
  port.onmessage({ data: { type: 'ready', ms: 1 } });
  assert.equal(await starting, 1);
});

test('pending lists what the engine changed with the bytes to write, and accept takes over just what was written', async () => {
  const client = await ready();
  await client.mount(ROOT, vaultFiles());
  const request = JSON.stringify({ client_op_id: 'w1', ops: [{ op: 'new', area: 'lib.nvim', title: 'Pending probe' }] });
  const answer = await client.call('ops', request, { root: ROOT, today: '2026-10-29' });
  assert.equal(answer.code, null, answer.text);

  const first = await client.pendingFiles();
  assert.deepEqual(first.changes, {
    added: ['lib.nvim/ROADMAP/TASKS.md', 'lib.nvim/ROADMAP/tasks/pending-probe.md'],
    modified: [],
    removed: [],
    removedDirs: [],
  });
  assert.deepEqual([...first.files.keys()].sort(), first.changes.added);
  const text = new TextDecoder().decode(first.files.get('lib.nvim/ROADMAP/tasks/pending-probe.md'));
  assert.match(text, /^---\ntitle: Pending probe\n/);

  // the task file was written to the folder, the index was not: only the first is the loaded state now
  await client.accept({ added: ['lib.nvim/ROADMAP/tasks/pending-probe.md'], modified: [], removed: [], removedDirs: [] });
  const second = await client.pendingFiles();
  assert.deepEqual(second.changes.added, ['lib.nvim/ROADMAP/TASKS.md']);
  assert.deepEqual([...second.files.keys()], ['lib.nvim/ROADMAP/TASKS.md']);

  await client.accept(second.changes);
  assert.deepEqual((await client.pendingFiles()).changes, { added: [], modified: [], removed: [], removedDirs: [] });
  await client.mount(ROOT, vaultFiles());
});

test('accept refuses a path that leaves the vault, and pending and accept need a mounted vault', async () => {
  const client = await ready();
  for (const bad of ['../x.md', 'a/../b.md', '/abs.md']) {
    await assert.rejects(client.accept({ added: [bad], modified: [], removed: [], removedDirs: [] }), /not a plain path/, bad);
  }
  const fresh = new WorkerClient(pair());
  await fresh.init(INIT());
  await assert.rejects(fresh.pendingFiles(), /no folder is mounted/);
  await assert.rejects(fresh.accept({ added: [], modified: [], removed: [], removedDirs: [] }), /no folder is mounted/);
  fresh.close();
});
