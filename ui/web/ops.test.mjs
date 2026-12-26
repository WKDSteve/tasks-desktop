// Writing in the web variant, end to end without a browser: the real engine in the worker, the page's client, hub and
// vault session, and a fake picked folder that the writes land in (web/fake-folder.mjs). What is checked is the state of
// the fake disk, because that is what the person's git sees.
//
//   node --experimental-strip-types --test web/ops.test.mjs        (from ui/; needs wasmoon and the engine checkouts)

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test as base } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LuaFactory } from 'wasmoon';
import { signatureOf } from 'appkit-web/folder-files';
import { WorkerClient } from 'appkit-web/lua-client';
import { startWorker } from 'appkit-web/lua-worker';
import { createBrowserHub } from '../src/web/client.ts';
import { engineInit } from '../src/web/engine.ts';
import { VaultSession } from '../src/web/vault-session.ts';
import { vaultStamps } from '../src/web/vault-files.ts';
import { watchFolder } from 'appkit-web/watch';
import { bundle, readLock, shimText } from './engine-bundle.mjs';
import { fakeDisk } from './fake-folder.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = resolve(here, '..', '..', 'e2e', 'fixture', 'vault');
// As the page carries it.
const SHIM = shimText();
const ROOT = '/vault';
const TODAY = '2026-10-29';

const test = (name, fn) => base(name, { timeout: 60_000 }, fn);

/** The fixture vault as { path: text }. */
function fixtureTree() {
  const tree = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else tree[relative(fixture, p).replaceAll('\\', '/')] = readFileSync(p, 'utf8');
    }
  };
  walk(fixture);
  return tree;
}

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

let started;
/** One started engine for all tests (a VM starts in about a second); every test mounts its own vault over it. */
function engine() {
  started ??= (async () => {
    const client = new WorkerClient(pair());
    await client.init(engineInit({ wasm: new ArrayBuffer(0), bundle: bundle(), shim: SHIM }));
    return client;
  })();
  return started;
}

/** A fresh disk with the vault (plus `extra`), a session over it, and the hub of the page on top. */
async function page(extra = {}, options = {}) {
  const client = await engine();
  const disk = fakeDisk({ ...fixtureTree(), ...extra }, options);
  const signatures = [];
  const session = new VaultSession({ client, handle: disk.root, root: ROOT, today: () => TODAY, onSignature: (s) => signatures.push(s) });
  await session.load();
  const lock = readLock();
  const hub = createBrowserHub(client, {
    root: ROOT,
    version: '0.0.0-test',
    build: null,
    pinned: { engine: lock.commit, lib: lock.lib_commit },
    ops: (request) => session.ops(request),
    idle: () => session.idle(),
    upload: (files, request) => session.upload(files, request),
    unreadSeries: () => session.unreadSeries(),
    claims: () => session.claimsPlace(),
  });
  const send = async (request) => {
    const response = await hub.fetch('/api/tasks/ops', { method: 'POST', body: JSON.stringify(request) });
    return { status: response.status, body: await response.json() };
  };
  const get = async (path) => (await hub.fetch(`/api/tasks/${path}`)).json();
  return { client, disk, session, hub, send, get, signatures };
}

const ops = (...list) => ({ client_op_id: 'test', ops: list });
const changedPaths = (before, after) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((p) => before[p] !== after[p]).sort();

test('a new task is written to the folder, with the generated index, and shows in the list and the search', async () => {
  const p = await page();
  const before = p.disk.files();
  const stream = await p.hub.fetch('/api/tasks/events');
  const reader = stream.body.getReader();
  await reader.read(); // hello
  assert.equal((await p.get('search?q=zebrafish')).total, 0, 'the texts are read once, before the write');

  const { status, body } = await p.send(ops({ op: 'new', area: 'lib.nvim', title: 'Written by the web', body: 'A distinctive zebrafish text.' }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.kind, 'tasks.result');
  assert.equal(body.ok, true);
  assert.equal(body.results[0].id, 'lib.nvim/written-by-the-web');
  assert.deepEqual(changedPaths(before, p.disk.files()), ['lib.nvim/ROADMAP/TASKS.md', 'lib.nvim/ROADMAP/tasks/written-by-the-web.md']);
  const text = p.disk.read('lib.nvim/ROADMAP/tasks/written-by-the-web.md');
  assert.match(text, /^---\ntitle: Written by the web\n/);
  assert.match(text, /created: 2026-10-29\n/);
  assert.match(p.disk.read('lib.nvim/ROADMAP/TASKS.md'), /written-by-the-web/);

  const snapshot = await p.get('snapshot');
  assert.ok(snapshot.tasks.some((t) => t.id === 'lib.nvim/written-by-the-web'), 'the list shows it at once');
  const found = await p.get('search?q=zebrafish');
  assert.ok(found.hits.some((h) => h.id === 'lib.nvim/written-by-the-web'), 'the texts of the search were dropped');
  const event = new TextDecoder().decode((await reader.read()).value);
  assert.match(event, /event: resync/, 'the open streams hear of the change');
  await reader.cancel();
});

test('a field is set: one task file changes, nothing else but the index', async () => {
  const p = await page();
  const before = p.disk.files();
  const { status, body } = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.ok, true, JSON.stringify(body));
  assert.deepEqual(changedPaths(before, p.disk.files()), ['lib.nvim/ROADMAP/TASKS.md', 'lib.nvim/ROADMAP/tasks/alpha.md']);
  assert.match(p.disk.read('lib.nvim/ROADMAP/tasks/alpha.md'), /\nprio: 3\n/);
  assert.match(p.disk.read('lib.nvim/ROADMAP/tasks/alpha.md'), /updated: 2026-10-29\n/);
  const task = await p.get('task?id=lib.nvim/alpha');
  assert.equal(task.task.prio, 3);
});

test('a task is finished: its file moves to the Backlog, the Backlog index is updated, the old file is gone', async () => {
  const p = await page();
  const before = p.disk.files();
  const preview = await p.get('done_preview?id=lib.nvim/alpha');
  const { status, body } = await p.send(ops({ op: 'done', id: 'lib.nvim/alpha', confirm: preview.confirm }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.ok, true, JSON.stringify(body));
  assert.equal(body.results[0].to, 'lib.nvim/Backlog/FEATURES/2026-10-29_alpha.md');
  assert.deepEqual(changedPaths(before, p.disk.files()), [
    'lib.nvim/Backlog/FEATURES/2026-10-29_alpha.md',
    'lib.nvim/Backlog/README.md',
    'lib.nvim/ROADMAP/TASKS.md',
    'lib.nvim/ROADMAP/tasks/alpha.md',
  ]);
  assert.equal(p.disk.read('lib.nvim/ROADMAP/tasks/alpha.md'), undefined);
  assert.match(p.disk.read('lib.nvim/Backlog/FEATURES/2026-10-29_alpha.md'), /\nstatus: done\n/);
  assert.match(p.disk.read('lib.nvim/Backlog/README.md'), /2026-10-29_alpha\.md/);
  const snapshot = await p.get('snapshot');
  assert.equal(snapshot.tasks.find((t) => t.id === 'lib.nvim/alpha'), undefined, 'no longer an open task');
});

test('a browser knows no machine name: finishing writes none, a given one is written', async () => {
  for (const [given, expected] of [
    [undefined, null],
    ['compare-box', 'finished_on: compare-box'],
  ]) {
    const p = await page();
    const asked = await p.get('done_preview?id=lib.nvim/alpha');
    const { status, body } = await p.send(ops({ op: 'done', id: 'lib.nvim/alpha', confirm: asked.confirm, finished_on: given }));
    assert.equal(status, 200, JSON.stringify(body));
    const written = p.disk.read('lib.nvim/Backlog/FEATURES/2026-10-29_alpha.md');
    if (expected) assert.match(written, new RegExp(`\n${expected}\n`));
    else assert.doesNotMatch(written, /\nfinished_on:/);
  }
});

test('a task moves to another area', async () => {
  const p = await page();
  const { status, body } = await p.send(ops({ op: 'move_area', id: 'lib.nvim/gamma', to_area: 'nvim-config' }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.results[0].new_id, 'nvim-config/gamma');
  assert.equal(p.disk.read('lib.nvim/ROADMAP/tasks/gamma.md'), undefined);
  assert.match(p.disk.read('nvim-config/ROADMAP/tasks/gamma.md'), /title:/);
});

test('a folder task is finished: the folder moves into the Backlog and the old one is gone from the disk', async () => {
  const body = '---\ntitle: Folder task\nstatus: open\nkind: feature\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nBody\n';
  const p = await page({ 'lib.nvim/ROADMAP/tasks/fold/fold.md': body, 'lib.nvim/ROADMAP/tasks/fold/notes/more.md': 'more notes\n' });
  const preview = await p.get('done_preview?id=lib.nvim/fold');
  const done = await p.send(ops({ op: 'done', id: 'lib.nvim/fold', confirm: preview.confirm }));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.ok, true, JSON.stringify(done.body));
  const files = p.disk.files();
  assert.ok(files['lib.nvim/Backlog/FEATURES/2026-10-29_fold/2026-10-29_fold.md'], Object.keys(files).join(', '));
  assert.equal(files['lib.nvim/Backlog/FEATURES/2026-10-29_fold/notes/more.md'], 'more notes\n');
  assert.equal(files['lib.nvim/ROADMAP/tasks/fold/fold.md'], undefined);
  assert.deepEqual(p.disk.folders().filter((f) => f.startsWith('lib.nvim/ROADMAP/tasks/fold')), [], 'the emptied folder is gone');
});

test('a folder task with an asset is finished whole: the asset moves with it, its bytes untouched', async () => {
  const body = '---\ntitle: Folder task\nstatus: open\nkind: feature\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\n![shot](assets/shot.png)\n';
  const p = await page({ 'lib.nvim/ROADMAP/tasks/fold/fold.md': body, 'lib.nvim/ROADMAP/tasks/fold/assets/shot.png': 'PNG-BYTES' });
  const preview = await p.get('done_preview?id=lib.nvim/fold');
  const done = await p.send(ops({ op: 'done', id: 'lib.nvim/fold', confirm: preview.confirm }));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const files = p.disk.files();
  assert.equal(files['lib.nvim/Backlog/FEATURES/2026-10-29_fold/assets/shot.png'], 'PNG-BYTES', 'the real file moved, not its placeholder');
  assert.equal(files['lib.nvim/ROADMAP/tasks/fold/assets/shot.png'], undefined);
  assert.deepEqual(p.disk.folders().filter((f) => f.startsWith('lib.nvim/ROADMAP/tasks/fold')), [], 'the emptied folder is gone');
  assert.ok(p.disk.log.some((entry) => entry.startsWith('move lib.nvim/ROADMAP/tasks/fold/assets/shot.png')), 'moved by the browser');
});

test('an asset the browser cannot move: nothing written, its placeholder never reaches the disk', async () => {
  const body = '---\ntitle: Folder task\nstatus: open\nkind: feature\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nText\n';
  const p = await page({ 'lib.nvim/ROADMAP/tasks/fold/fold.md': body, 'lib.nvim/ROADMAP/tasks/fold/assets/shot.png': 'PNG-BYTES' });
  p.disk.failOn = (op) => op === 'move';
  const before = p.disk.snapshot();
  const preview = await p.get('done_preview?id=lib.nvim/fold');
  const done = await p.send(ops({ op: 'done', id: 'lib.nvim/fold', confirm: preview.confirm }));
  assert.notEqual(done.status, 200, JSON.stringify(done.body));
  assert.equal(p.disk.snapshot(), before, 'everything was taken back');
  assert.equal(p.disk.read('lib.nvim/ROADMAP/tasks/fold/assets/shot.png'), 'PNG-BYTES');
  assert.ok(!Object.values(p.disk.files()).some((text) => text.includes('appkit-web-stub')), 'no placeholder on the disk');
});

test('a file changed on disk since it was read is a conflict: 409, nothing written, the page shows the disk, a retry works', async () => {
  const p = await page();
  const original = p.disk.read('lib.nvim/ROADMAP/tasks/alpha.md');
  const foreign = original.replace('status: open', 'status: doing');
  p.disk.write('lib.nvim/ROADMAP/tasks/alpha.md', foreign);
  const before = p.disk.snapshot();
  const logged = p.disk.log.length;

  const { status, body } = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }));
  assert.equal(status, 409, JSON.stringify(body));
  assert.equal(body.error.code, 'conflict');
  assert.match(body.error.message, /lib\.nvim\/ROADMAP\/tasks\/alpha\.md/);
  assert.equal(p.disk.snapshot(), before, 'the editor\'s version is on disk, untouched');
  assert.deepEqual(p.disk.log.slice(logged).filter((e) => /^(make|create|write|close|remove|move) /.test(e)), []);

  const snapshot = await p.get('snapshot');
  assert.equal(snapshot.tasks.find((t) => t.id === 'lib.nvim/alpha').status, 'doing', 'the list shows what is on disk');

  const retry = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }));
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  const text = p.disk.read('lib.nvim/ROADMAP/tasks/alpha.md');
  assert.match(text, /status: doing/, 'the foreign edit is kept');
  assert.match(text, /prio: 3/, 'and the change is on top of it');
});

test('a path from a draft: the probe writes nothing, a draft with findings writes nothing, a sound one is written once', async () => {
  const p = await page();
  const draft = (title, last) => ['---', `title: ${title}`, 'areas: [lib.nvim]', '---', '', '## Lernpunkte', '', '- [ ] Grundlagen {#grundlagen}', last, ''].join('\n');
  const sound = draft('Lua lernen', '  - [ ] Tabellen {#tabellen}');
  const before = p.disk.snapshot();

  const probe = await p.send({ client_op_id: 'draft-dry', dry_run: true, ops: [{ op: 'path_from_draft', area: 'lib.nvim', text: sound }] });
  assert.equal(probe.status, 200, JSON.stringify(probe.body));
  assert.equal(probe.body.results[0].outcome, 'would_create');
  assert.equal(p.disk.snapshot(), before, 'a probe writes nothing');

  const broken = await p.send(ops({ op: 'path_from_draft', area: 'lib.nvim', text: draft('Kaputt', '  - [ ] Pfeil ins Leere \u2192 lib.nvim/gibt-es-nicht') }));
  assert.equal(broken.status, 200, JSON.stringify(broken.body));
  assert.equal(broken.body.results[0].outcome, 'blocked');
  assert.ok(broken.body.results[0].draft.findings.length > 0);
  assert.equal(p.disk.snapshot(), before, 'a draft with findings writes nothing');

  const made = await p.send(ops({ op: 'path_from_draft', area: 'lib.nvim', text: sound }));
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.results[0].outcome, 'created');
  assert.match(p.disk.read(made.body.results[0].file), /title: Lua lernen/);
});

test('a request of several changes writes all of them or none', async () => {
  const p = await page();
  p.disk.write('lib.nvim/ROADMAP/tasks/beta.md', p.disk.read('lib.nvim/ROADMAP/tasks/beta.md').replace('status: open', 'status: doing'));
  const before = p.disk.snapshot();
  const { status } = await p.send(
    ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }, { op: 'set', id: 'lib.nvim/beta', patch: { prio: 3 } }),
  );
  assert.equal(status, 409);
  assert.equal(p.disk.snapshot(), before, 'alpha was not written either');
});

test('a file removed from the disk, and a new file that appeared there, are conflicts too', async () => {
  const p = await page();
  p.disk.remove('lib.nvim/ROADMAP/tasks/alpha.md');
  const gone = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }));
  assert.equal(gone.status, 409, JSON.stringify(gone.body));
  assert.match(gone.body.error.message, /removed/);
  assert.equal((await p.get('snapshot')).tasks.find((t) => t.id === 'lib.nvim/alpha'), undefined, 'the list follows the disk');

  const q = await page();
  // the engine would make this file; someone made it on the disk first
  q.disk.write('lib.nvim/ROADMAP/tasks/written-by-the-web.md', 'a file of someone else');
  const before = q.disk.snapshot();
  const clash = await q.send(ops({ op: 'new', area: 'lib.nvim', title: 'Written by the web', body: 'A distinctive zebrafish text.' }));
  assert.equal(clash.status, 409, JSON.stringify(clash.body));
  assert.match(clash.body.error.message, /exists/);
  assert.equal(q.disk.snapshot(), before);
});

test('a dry run asks the engine and writes nothing', async () => {
  const p = await page();
  const before = p.disk.snapshot();
  const logged = p.disk.log.length;
  const { status, body } = await p.send({ client_op_id: 'dry', dry_run: true, ops: [{ op: 'new', area: 'lib.nvim', title: 'Only a question' }] });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.dry_run, true);
  assert.equal(body.results[0].outcome, 'would_create');
  assert.equal(p.disk.snapshot(), before);
  assert.deepEqual(p.disk.log.slice(logged).filter((e) => /^(make|create|write|close|remove|move) /.test(e)), []);
  assert.equal((await p.get('snapshot')).tasks.some((t) => t.title === 'Only a question'), false);
});

test('the engine refusing a change (a wrong id, a stale if_match) is its answer, and the disk is not touched', async () => {
  const p = await page();
  const before = p.disk.snapshot();
  const missing = await p.send(ops({ op: 'set', id: 'lib.nvim/no-such-task', patch: { prio: 2 } }));
  assert.equal(missing.status, 200);
  assert.equal(missing.body.ok, false);
  assert.equal(missing.body.results[0].error.code, 'not_found');

  const first = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }));
  const stale = first.body.results[0].etag_before;
  assert.ok(stale);
  const afterFirst = p.disk.snapshot();
  const second = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 2 }, if_match: stale }));
  assert.equal(second.status, 200);
  assert.equal(second.body.results[0].error.code, 'conflict', 'the engine\'s own if_match conflict');
  assert.equal(p.disk.snapshot(), afterFirst, 'and it wrote nothing');
  assert.notEqual(before, afterFirst);

  const whole = await p.send({ client_op_id: 'x', ops: [{ op: 'set', id: 'lib.nvim/alpha', patch: {} }], schema: 99 });
  assert.equal(whole.status, 400, 'a request the engine refuses as a whole');
  assert.equal(whole.body.error.code, 'unsupported_schema');
  assert.equal(p.disk.snapshot(), afterFirst);
});

test('a write that fails in the middle is taken back, the failure is told, and the page reads the disk again', async () => {
  const p = await page();
  const before = p.disk.snapshot();
  // the task file is written, then the index: its write fails
  p.disk.failOn = (op, path) => op === 'close' && path === 'lib.nvim/ROADMAP/TASKS.md';
  const { status, body } = await p.send(ops({ op: 'new', area: 'lib.nvim', title: 'Half written' }));
  p.disk.failOn = null;
  assert.equal(status, 502, JSON.stringify(body));
  assert.equal(body.error.code, 'io');
  assert.equal(p.disk.snapshot(), before, 'the new file was taken back');
  assert.equal((await p.get('snapshot')).tasks.some((t) => t.title === 'Half written'), false, 'and the page does not show it');
  // the session is whole again: the same request now works
  const again = await p.send(ops({ op: 'new', area: 'lib.nvim', title: 'Half written' }));
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.ok(p.disk.read('lib.nvim/ROADMAP/tasks/half-written.md'));
});

test('what cannot be taken back is told as rollback_incomplete', async () => {
  const p = await page();
  // the index is written first (its name sorts first), then the new file fails; taking the index back fails as well
  p.disk.failOn = (op, path) => (op === 'close' && path.endsWith('half-written.md')) || (op === 'remove' && path.endsWith('TASKS.md'));
  const { status, body } = await p.send(ops({ op: 'new', area: 'lib.nvim', title: 'Half written' }));
  p.disk.failOn = null;
  assert.equal(status, 502, JSON.stringify(body));
  assert.equal(body.error.code, 'rollback_incomplete');
  assert.match(body.error.message, /TASKS\.md/, 'the file that stayed is named');
  assert.equal(p.disk.read('lib.nvim/ROADMAP/tasks/half-written.md'), undefined, 'the task file itself was taken back');
  assert.match(p.disk.read('lib.nvim/ROADMAP/TASKS.md'), /half-written/, 'the index stayed on the disk');
  // the page shows the disk as it is, not the state the engine wanted
  assert.equal((await p.get('snapshot')).tasks.some((t) => t.id === 'lib.nvim/half-written'), false);
});

test('after a write the watcher does not take the page\'s own files for a foreign change; a foreign one it does', async () => {
  const p = await page();
  let told = 0;
  const watcher = watchFolder(await p.session.signature(), {
    signature: async () => signatureOf(await vaultStamps(p.disk.root)),
    onChange: () => void told++,
    setTimer: () => 0,
    clearTimer: () => {},
    onFocus: () => () => {},
  });
  const written = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }));
  assert.equal(written.status, 200);
  assert.equal(p.signatures.length, 1, 'the session hands the signature of the folder after its write over');
  assert.equal(p.signatures[0], signatureOf(await vaultStamps(p.disk.root)));
  watcher.accept(p.signatures[0]);
  assert.equal(await watcher.check(), false, 'no change: the folder is as the page left it');
  p.disk.write('lib.nvim/ROADMAP/tasks/beta.md', 'edited elsewhere');
  assert.equal(await watcher.check(), true);
  assert.equal(told, 1);
  watcher.stop();
});

test('a foreign change to a file the write did not touch is still found by the watcher after the write', async () => {
  const p = await page();
  let told = 0;
  const watcher = watchFolder(p.session.knownSignature(), {
    signature: () => p.session.signature(),
    onChange: () => void told++,
    setTimer: () => 0,
    clearTimer: () => {},
    onFocus: () => () => {},
  });
  // an editor (or a git pull) changes beta; the watcher has not looked yet; then the page writes alpha
  const beta = 'lib.nvim/ROADMAP/tasks/beta.md';
  p.disk.write(beta, p.disk.read(beta).replace('status: open', 'status: doing'));
  const written = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }));
  assert.equal(written.status, 200, JSON.stringify(written.body));
  watcher.accept(p.signatures.at(-1));
  assert.equal(await watcher.check(), true, 'the page shows the old beta: the watcher must read the folder again');
  assert.equal(told, 1);
  watcher.stop();
});

test('a file saved by an editor between the check and its turn is a conflict too: 409, nothing stays written', async () => {
  const p = await page();
  const alpha = 'lib.nvim/ROADMAP/tasks/alpha.md';
  const foreign = p.disk.read(alpha).replace('status: open', 'status: doing');
  // the index is made first; while it is, an editor saves alpha, which the write still has to change
  p.disk.failOn = (op, path) => {
    if (op === 'create' && path === 'lib.nvim/ROADMAP/TASKS.md') p.disk.write(alpha, foreign);
    return false;
  };
  const { status, body } = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }));
  p.disk.failOn = null;
  assert.equal(status, 409, JSON.stringify(body));
  assert.equal(body.error.code, 'conflict');
  assert.equal(p.disk.read(alpha), foreign, "the editor's text survives");
  assert.equal(p.disk.read('lib.nvim/ROADMAP/TASKS.md'), undefined, 'what was written before was taken back');
  const retry = await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }));
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.match(p.disk.read(alpha), /status: doing/);
});

test('writes follow one another: the second sees the first, and the baseline is the disk after each', async () => {
  const p = await page();
  const results = [];
  for (const prio of [1, 2, 3]) {
    results.push(await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio } })));
  }
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200]);
  assert.match(p.disk.read('lib.nvim/ROADMAP/tasks/alpha.md'), /\nprio: 3\n/);
  const pending = await p.client.pendingFiles();
  assert.deepEqual(pending.changes, { added: [], modified: [], removed: [], removedDirs: [] }, 'the VM has nothing left to write');
});

test('requests sent together are written one after the other, none lost', async () => {
  const p = await page();
  const sent = await Promise.all([
    p.send(ops({ op: 'new', area: 'lib.nvim', title: 'Parallel one' })),
    p.send(ops({ op: 'new', area: 'lib.nvim', title: 'Parallel two' })),
    p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } })),
  ]);
  assert.deepEqual(sent.map((r) => r.status), [200, 200, 200]);
  const files = p.disk.files();
  assert.ok(files['lib.nvim/ROADMAP/tasks/parallel-one.md']);
  assert.ok(files['lib.nvim/ROADMAP/tasks/parallel-two.md']);
  assert.match(files['lib.nvim/ROADMAP/TASKS.md'], /parallel-one/);
  assert.match(files['lib.nvim/ROADMAP/TASKS.md'], /parallel-two/, 'the index holds both');
});

test('a read while a write is under way waits for it and sees the finished state', async () => {
  const p = await page();
  const write = p.send(ops({ op: 'new', area: 'lib.nvim', title: 'Seen after' }));
  const read = p.get('snapshot');
  const [done, snapshot] = await Promise.all([write, read]);
  assert.equal(done.status, 200);
  assert.ok(snapshot.tasks.some((t) => t.id === 'lib.nvim/seen-after'), 'the read came after the write, not between its steps');
});

test('an attach and requests that are plainly not requests are refused before the engine or the folder is asked', async () => {
  const p = await page();
  const before = p.disk.snapshot();
  const logged = p.disk.log.length;
  assert.equal((await p.send(ops({ op: 'attach', id: 'lib.nvim/alpha', from: 'clipboard' }))).status, 400);
  assert.equal((await p.send({ ops: [] })).status, 400);
  assert.equal((await p.send({ ops: [{ op: 'no_such_op' }] })).status, 400);
  assert.equal((await p.send({ ops: [{ op: 'set', id: 'x/y', patch: {} }], extra: 1 })).status, 400);
  assert.equal(p.disk.snapshot(), before);
  assert.equal(p.disk.log.length, logged, 'the folder was not even looked at');
});

test('a checklist in the page: a list and an entry, a picture and a board attached, the entry made a task with them', async () => {
  const p = await page();
  const made = await p.send(
    ops({ op: 'checklist_new', title: 'Support', id: '_list-support' }, { op: 'entry_add', list: '_list-support', title: 'Ticket #sap anlegen' }),
  );
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const id = made.body.results[1].id;
  const slug = id.split('/')[1];
  assert.match(p.disk.read('_list-support/list.md'), /title: Support/);
  assert.match(p.disk.read(`_list-support/${slug}.md`), /title: Ticket anlegen/);

  const list = await p.get('checklist?id=_list-support&tag=sap');
  assert.deepEqual(
    list.items.map((e) => [e.title, e.tags]),
    [['Ticket anlegen', ['sap']]],
  );

  // a picture of the page: into the folder form of the entry, below assets/images/
  const picture = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const up = await p.hub.fetch(`/api/tasks/upload?id=${id}&kind=image`, {
    method: 'POST',
    headers: { 'X-Upload-Name': encodeURIComponent('Bild 1.png') },
    body: new Blob([picture]),
  });
  const upBody = await up.json();
  assert.equal(up.status, 200, JSON.stringify(upBody));
  assert.equal(upBody.results[0].asset, 'assets/images/Bild-1.png', JSON.stringify(upBody));
  assert.equal(p.disk.read(`_list-support/${slug}/assets/images/Bild-1.png`), new TextDecoder().decode(picture));
  assert.equal(p.disk.read(`_list-support/${slug}.md`), undefined, 'the entry is in its folder form');
  assert.equal(p.disk.files()['_list-support/ROADMAP/TASKS.md'], undefined, 'no index for a list');
  // the engine lists it (`vim.fs.dir` with `depth` in the shim), as it lists the attachments of a folder task
  assert.deepEqual((await p.get('checklist?id=_list-support')).items[0].assets, ['assets/images/Bild-1.png']);
  // and a vault read again holds it as a placeholder, still listed
  await p.session.load();
  assert.deepEqual((await p.get('checklist?id=_list-support')).items[0].assets, ['assets/images/Bild-1.png']);

  // a board of the drawing surface
  const board = await p.hub.fetch('/api/tasks/board', {
    method: 'POST',
    body: JSON.stringify({ id, name: 'skizze', ink: '{"strokes":[]}', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }),
  });
  assert.equal(board.status, 200, await board.clone().text());
  assert.equal(p.disk.read(`_list-support/${slug}/assets/boards/skizze.ink.json`), '{"strokes":[]}');

  // the tags of the entry changed (compared as text)
  const tagged = await p.send(ops({ op: 'entry_set', id, tags: ['sap', 'hiva'] }));
  assert.equal(tagged.status, 200, JSON.stringify(tagged.body));
  assert.match(p.disk.read(`_list-support/${slug}/${slug}.md`), /tags: \[sap, hiva\]/);

  // made a task: the picture and the board move along as they are, the entry is gone
  const promoted = await p.send(ops({ op: 'entry_promote', id, area: 'lib.nvim' }));
  assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
  const task = promoted.body.results[0].id;
  const taskSlug = task.split('/')[1];
  const files = p.disk.files();
  assert.equal(files[`lib.nvim/ROADMAP/tasks/${taskSlug}/assets/images/Bild-1.png`], new TextDecoder().decode(picture));
  assert.equal(files[`lib.nvim/ROADMAP/tasks/${taskSlug}/assets/boards/skizze.ink.json`], '{"strokes":[]}');
  assert.equal(Object.keys(files).filter((f) => f.startsWith(`_list-support/${slug}`)).length, 0, 'the entry is gone');
  assert.ok(!Object.values(files).some((text) => text.includes('appkit-web-stub')), 'no placeholder on the disk');

  // the task finished in the same session: the picture moves a second time (its placeholder still names where it was read)
  const preview = await p.get(`done_preview?id=${task}`);
  const done = await p.send(ops({ op: 'done', id: task, confirm: preview.confirm }));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const finished = p.disk.files();
  assert.ok(
    Object.entries(finished).some(([f, text]) => /^lib\.nvim\/Backlog\/[A-Z]+\/[^/]+\/assets\/images\/Bild-1\.png$/.test(f) && text === new TextDecoder().decode(picture)),
    Object.keys(finished).filter((f) => f.includes('Bild')).join(', '),
  );
});

test('a file of the page is judged before the engine sees it: kind, name, ending', async () => {
  const p = await page();
  const send = (query, name) =>
    p.hub.fetch(`/api/tasks/upload?${query}`, { method: 'POST', headers: name === null ? {} : { 'X-Upload-Name': name }, body: new Blob([new Uint8Array([1])]) });
  assert.equal((await send('id=lib.nvim/alpha&kind=sound', 'a.mp3')).status, 400);
  assert.equal((await send('id=../x', 'a.pdf')).status, 400);
  assert.equal((await send('id=lib.nvim/alpha', null)).status, 400);
  assert.equal((await send('id=lib.nvim/alpha', encodeURIComponent('a\u0007.pdf'))).status, 400);
  assert.equal((await send('id=lib.nvim/alpha&kind=image', 'a.pdf')).status, 415);
  assert.equal((await send('id=lib.nvim/alpha', 'run.exe')).status, 415);
});

test('the history of the figures is started in the folder, read again by a fresh page, and never written over a row of someone else', async () => {
  const month = `_Telemetry/history/${TODAY.slice(0, 7)}.jsonl`;
  const record = ops({ op: 'history_record' });
  const p = await page();
  const before = p.disk.files();
  assert.equal((await p.get(`history?since=${TODAY}&until=${TODAY}`)).first, undefined, 'the vault keeps no history');
  const { status, body } = await p.send(record);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.ok, true, JSON.stringify(body));
  const made = changedPaths(before, p.disk.files());
  assert.ok(made.includes(month), made.join(', '));
  for (const path of made) assert.match(path, /^_Telemetry\/history\/(learn-)?2026-10\.jsonl$/);

  // a fresh page on the same folder reads it, and has nothing to add the same day
  const written = Object.fromEntries(made.map((path) => [path, p.disk.read(path)]));
  const again = await page(written);
  const doc = await again.get(`history?since=${TODAY}&until=${TODAY}`);
  assert.equal(doc.first, TODAY);
  assert.deepEqual(doc.incomplete, []);
  const same = again.disk.snapshot();
  assert.equal((await again.send(record)).status, 200);
  assert.equal(again.disk.snapshot(), same);

  // someone else (the hub, git) adds a row (of an earlier day) after the page read the month: a conflict, and both rows once it is read again
  assert.equal((await again.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { status: 'parked' } }))).status, 200);
  const theirs = JSON.stringify({ ...JSON.parse(written[month].split('\n')[0]), day: '2026-10-02' });
  again.disk.write(month, `${written[month]}${theirs}\n`);
  assert.equal((await again.send(record)).status, 409);
  assert.equal(again.disk.read(month), `${written[month]}${theirs}\n`);
  assert.equal((await again.send(record)).status, 200);
  assert.ok(again.disk.read(month).split('\n').includes(theirs), 'the row of the other is kept');
  assert.notEqual(again.disk.read(month), `${written[month]}${theirs}\n`, 'and the row of the page is there');
});

test('a month of the history that is too large: tasks are written, the history says so and stays as it is', async () => {
  const month = `_Telemetry/history/${TODAY.slice(0, 7)}.jsonl`;
  const large = 'x'.repeat(1024 * 1024 + 1);
  const p = await page({ [month]: large });
  const refused = await p.send(ops({ op: 'history_record' }));
  assert.equal(refused.body.error.code, 'forbidden');
  const doc = await p.get(`history?since=${TODAY}&until=${TODAY}`);
  assert.deepEqual(doc.incomplete, [`${month}: too large to be read`]);
  assert.equal((await p.send(ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 } }))).status, 200);
  assert.ok(p.disk.read(month) === large);
});

// ── claims ───────────────────────────────────────────────────────────────────

const FAR = '2099-01-01T00:00:00Z';
const claimText = (by, until = FAR) => `{\n  "by": "${by}",\n  "since": "2020-01-01T00:00:00Z",\n  "until": "${until}"\n}\n`;
const ALPHA = 'lib.nvim/alpha';
const claimOf = async (p, id = ALPHA) => (await p.get('snapshot')).tasks.find((t) => t.id === id).claim;

test('a claim in a folder without git: taken, seen, given back, in .claims of the folder', async () => {
  const p = await page();
  assert.equal(p.session.claimsPlace(), 'folder');
  assert.ok((await p.get('hello')).engine.capabilities.includes('claims'));
  const before = p.disk.files();
  const took = await p.send(ops({ op: 'claim', id: ALPHA, by: 'me@page' }));
  assert.equal(took.body.ok, true, JSON.stringify(took.body));
  assert.deepEqual(changedPaths(before, p.disk.files()), ['.claims/.gitignore', `.claims/${ALPHA}.json`, 'lib.nvim/ROADMAP/TASKS.md'], 'the claim and the generated index, not the task file');
  const doc = JSON.parse(p.disk.read(`.claims/${ALPHA}.json`));
  assert.equal(doc.by, 'me@page');
  for (const key of ['role', 'host', 'where', 'session']) assert.equal(doc[key], undefined, `a page says nothing of its machine (${key})`);
  assert.equal((await claimOf(p)).by, 'me@page');
  // the own task can be changed under the name, not without it
  assert.equal((await p.send(ops({ op: 'set', id: ALPHA, patch: { prio: 3 }, by: 'me@page' }))).body.ok, true);
  assert.equal((await p.send(ops({ op: 'set', id: ALPHA, patch: { prio: 2 } }))).body.results[0].error.code, 'conflict');
  // renewed: from the same day on, no second claim; nobody else renews it
  const renewed = await p.send(ops({ op: 'claim', id: ALPHA, by: 'me@page', renew: true }));
  assert.equal(renewed.body.ok, true, JSON.stringify(renewed.body));
  assert.equal(JSON.parse(p.disk.read(`.claims/${ALPHA}.json`)).since, doc.since);
  assert.equal((await p.send(ops({ op: 'claim', id: ALPHA, by: 'you@page', renew: true }))).body.ok, false);
  const back = await p.send(ops({ op: 'release', id: ALPHA, by: 'me@page' }));
  assert.equal(back.body.ok, true, JSON.stringify(back.body));
  assert.equal(p.disk.read(`.claims/${ALPHA}.json`), undefined);
  assert.equal(await claimOf(p), undefined);
});

test('a task claimed under the name of the page is finished under that name, not without it', async () => {
  const p = await page();
  assert.equal((await p.send(ops({ op: 'claim', id: ALPHA, by: 'me@page' }))).body.ok, true);
  for (const query of [`id=${ALPHA}`, `id=${ALPHA}&by=you@page`]) assert.equal((await p.get(`done_preview?${query}`)).confirm, undefined, query);
  const { confirm } = await p.get(`done_preview?id=${ALPHA}&by=me@page`);
  assert.ok(confirm);
  const { body } = await p.send(ops({ op: 'done', id: ALPHA, confirm, by: 'me@page' }));
  assert.equal(body.ok, true, JSON.stringify(body));
});

test('a claim of somebody else holds the task, one that ran out holds nothing and is taken over', async () => {
  // the token of a finish that was looked at before the claim came
  const { confirm } = await (await page()).get(`done_preview?id=${ALPHA}`);
  const p = await page({ '.claims/.gitignore': '*\n', [`.claims/${ALPHA}.json`]: claimText('cdx:abc') });
  const before = p.disk.files();
  for (const op of [{ op: 'claim', id: ALPHA, by: 'me@page' }, { op: 'release', id: ALPHA, by: 'me@page' }, { op: 'set', id: ALPHA, patch: { prio: 3 } }, { op: 'done', id: ALPHA, confirm }]) {
    const { body } = await p.send(ops(op));
    assert.equal(body.results[0].error?.code, 'conflict', `${op.op}: ${JSON.stringify(body)}`);
    assert.match(body.results[0].error.message, /cdx:abc/);
  }
  assert.deepEqual(p.disk.files(), before);

  const q = await page({ [`.claims/${ALPHA}.json`]: claimText('cdx:abc', '2020-01-01T04:00:00Z') });
  assert.equal((await claimOf(q)).expired, true);
  assert.equal((await q.send(ops({ op: 'set', id: ALPHA, patch: { prio: 3 } }))).body.ok, true);
  assert.equal((await q.send(ops({ op: 'claim', id: ALPHA, by: 'me@page' }))).body.ok, true);
  assert.equal(JSON.parse(q.disk.read(`.claims/${ALPHA}.json`)).by, 'me@page');
});

test('a claim made in the folder since it was read is a conflict: it is not written over, and seen after', async () => {
  const p = await page();
  p.disk.write(`.claims/${ALPHA}.json`, claimText('cdx:late'));
  const { status } = await p.send(ops({ op: 'claim', id: ALPHA, by: 'me@page' }));
  assert.equal(status, 409);
  assert.equal(p.disk.read(`.claims/${ALPHA}.json`), claimText('cdx:late'));
  assert.equal((await claimOf(p)).by, 'cdx:late');
});

test('a clone: the claims of its git folder are seen and hold, nothing is ever written there', async () => {
  const mine = 'lib.nvim/beta';
  const git = { '.git/HEAD': 'ref: refs/heads/main\n', [`.git/.claims/${ALPHA}.json`]: claimText('cdx:abc'), [`.git/.claims/${mine}.json`]: claimText('me@page') };
  const { confirm } = await (await page()).get(`done_preview?id=${mine}`);
  const p = await page(git);
  assert.equal(p.session.claimsPlace(), 'clone');
  assert.ok(![...p.session.known().keys()].includes('.git/HEAD'), 'nothing else of the git folder is read');
  assert.equal((await claimOf(p)).by, 'cdx:abc');
  assert.equal((await p.send(ops({ op: 'set', id: ALPHA, patch: { prio: 3 } }))).body.results[0].error.code, 'conflict');
  for (const op of ['claim', 'release']) {
    const { status, body } = await p.send(ops({ op, id: mine, by: 'me@page' }));
    assert.equal(status, 400);
    assert.equal(body.error.code, 'not_available');
  }
  // finishing the own task gives its claim back in the copy; the file in the git folder is left to the engine
  const done = await p.send(ops({ op: 'done', id: mine, confirm, by: 'me@page' }));
  assert.equal(done.body.ok, true, JSON.stringify(done.body));
  const after = p.disk.files();
  assert.deepEqual(Object.keys(after).filter((f) => f.startsWith('.git') || f.startsWith('.claims')).sort(), Object.keys(git).sort());
  for (const [path, text] of Object.entries(git)) assert.equal(after[path], text, path);
  // and the next write is not held up by it
  assert.equal((await p.send(ops({ op: 'new', area: 'lib.nvim', title: 'After the claim' }))).body.ok, true);
});

test('a linked worktree says that its claims are elsewhere; the watcher sees a claim come and go', async () => {
  const w = await page({ '.git': 'gitdir: C:/x/.git/worktrees/w\n', [`.claims/${ALPHA}.json`]: claimText('cdx:old') });
  assert.equal(w.session.claimsPlace(), 'elsewhere');
  assert.ok((await w.get('hello')).engine.capabilities.includes('claims_elsewhere'));
  assert.equal(await claimOf(w), undefined);

  const p = await page({ '.git/HEAD': 'x' });
  const known = p.session.knownSignature();
  assert.equal(await p.session.signature(), known);
  p.disk.write(`.git/.claims/${ALPHA}.json`, claimText('cdx:abc'));
  assert.notEqual(await p.session.signature(), known);
  await p.session.reload();
  assert.equal((await claimOf(p)).by, 'cdx:abc');
});
