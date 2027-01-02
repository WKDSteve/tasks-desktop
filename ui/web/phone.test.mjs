// The vault part of the phone app (src/web/phone.ts) over the real engine and a made-up GitHub: what is fetched, what is
// shown, and what goes again. What is checked of the download is what was asked of GitHub, not only what is shown.
//
//   node --experimental-strip-types --test web/phone.test.mjs        (from ui/; needs wasmoon and the engine checkouts)

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test as base } from 'node:test';
import { LuaFactory } from 'wasmoon';
import { WorkerClient } from 'appkit-web/lua-client';
import { startWorker } from 'appkit-web/lua-worker';
import { engineInit } from '../src/web/engine.ts';
import { openPhoneVault } from '../src/web/phone.ts';
import { bundle, shimText } from './engine-bundle.mjs';
import { fakeDisk } from './fake-folder.mjs';

const test = (name, fn) => base(name, { timeout: 60_000 }, fn);
const enc = new TextEncoder();
const REPO = 'sample/vault';

const taskFile = (title) => `---\ntitle: "${title}"\nstatus: open\nkind: task\ncreated: 2026-12-01\nupdated: 2026-12-01\n---\n\n${title}.\n`;
const TREE = {
  'tasks-vault.json': JSON.stringify({ kind: 'tasks.vault', plugin: 'tasks.nvim', schema: 1, layout_version: 1, extra_areas: ['garden', 'house', 'diary'] }),
  'README.md': '# A vault\n',
  'garden/ROADMAP/tasks/shed.md': taskFile('Paint the shed'),
  'garden/ROADMAP/tasks/shed.png': 'not a text',
  'house/ROADMAP/tasks/roof.md': taskFile('Mend the roof'),
  'diary/ROADMAP/tasks/secret.md': taskFile('A secret'),
  'docs/notes.md': 'no area\n',
  '_meetings/2026/talk.md': 'no area either\n',
};
const classes = (areas) => JSON.stringify({ schema: 1, areas: Object.fromEntries(Object.entries(areas).map(([name, c]) => [name, { class: c }])) });

const sha = (text) => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');

/** A repository as the client of appkit-web/github gives it; `fetched` holds the path of every content asked for. */
function fakeGitHub(tree = { ...TREE }) {
  const hub = { tree, rev: 1, fetched: [], tokens: [] };
  const byId = (id) => {
    const found = Object.entries(hub.tree).find(([, text]) => sha(text) === id);
    assert.ok(found, 'a content that is not in the repository was asked for');
    hub.fetched.push(found[0]);
    return enc.encode(found[1]);
  };
  hub.client = (token) => {
    hub.tokens.push(token);
    return {
      viewer: async () => {
        if (token !== 'good') throw Object.assign(new Error('refused'), { kind: 'unauthorized' });
        return { login: 'sample', expiresAt: null };
      },
      head: async () => ({ commit: `c${hub.rev}`, tree: `t${hub.rev}` }),
      tree: async (_repo, _tree, keep) =>
        Object.entries(hub.tree)
          .filter(([path]) => keep(path))
          .map(([path, text]) => ({ path, sha: sha(text), size: text.length, mode: '100644' })),
      blobs: async (_repo, ids) => new Map(ids.map((id) => [id, { text: new TextDecoder().decode(byId(id)) }])),
      blobBytes: async (_repo, id) => byId(id),
      changed: async () => null,
    };
  };
  return hub;
}

let started;
function engine() {
  started ??= (async () => {
    const port = { onmessage: null, postMessage: (m) => queueMicrotask(() => scope.onmessage({ data: structuredClone(m) })) };
    const scope = { fetch: async () => new Response(''), onmessage: null, postMessage: (m) => queueMicrotask(() => port.onmessage?.({ data: structuredClone(m) })) };
    startWorker(scope, { factory: () => new LuaFactory() });
    const client = new WorkerClient(port);
    await client.init(engineInit({ wasm: new ArrayBuffer(0), bundle: bundle(), shim: shimText() }));
    return client;
  })();
  return started;
}

function phone(hub = fakeGitHub(), disk = fakeDisk({}), token = 'good') {
  const kept = { token };
  const tokens = { load: async () => kept.token, save: async (t) => void (kept.token = t), forget: async () => void (kept.token = null) };
  const open = () => openPhoneVault({ tokens, root: async () => disk.root, client: hub.client, engine });
  return { hub, disk, kept, open, vault: open() };
}

const json = async (vault, path, init) => {
  const response = await vault.fetch(path, init);
  return { status: response.status, doc: await response.json() };
};
const ids = async (vault) => (await json(vault, '/api/tasks/snapshot')).doc.tasks.map((t) => t.id).sort();
const refusal = (code) => (error) => error.code === code;

test('without an areas.json every area is offered and none is open: only what the person chose is fetched and shown', async () => {
  const { vault, hub, disk } = phone();
  const found = await vault.look(REPO, 'main');
  assert.deepEqual(found, { areas: [{ name: 'diary', files: 1 }, { name: 'garden', files: 1 }, { name: 'house', files: 1 }], closed: 0, by: 'person' });
  assert.deepEqual(hub.fetched, []);
  await assert.rejects(vault.load(REPO, 'main', []), refusal('nothing-chosen'));
  await vault.load(REPO, 'main', ['garden']);
  assert.deepEqual([...new Set(hub.fetched)].sort(), ['garden/ROADMAP/tasks/shed.md', 'tasks-vault.json']);
  assert.equal(Object.values(disk.files()).some((text) => text.includes('secret') || text.includes('roof')), false);
  assert.deepEqual(await ids(vault), ['garden/shed']);
  const { doc } = await json(vault, '/api/tasks/areas');
  assert.deepEqual(doc.areas.filter((a) => a.data_class !== 'unclassified').map((a) => [a.name, a.data_class]), [['garden', 'internal']]);
});

test('an areas.json decides: a closed area is only counted, cannot be chosen and is never fetched', async () => {
  const hub = fakeGitHub({ ...TREE, 'areas.json': classes({ garden: 'public', diary: 'private' }) });
  const { vault } = phone(hub);
  assert.deepEqual(await vault.look(REPO, 'main'), { areas: [{ name: 'garden', files: 1 }], closed: 2, by: 'file' });
  await vault.load(REPO, 'main', ['garden', 'diary', 'house']);
  assert.equal(hub.fetched.some((path) => path.startsWith('diary/') || path.startsWith('house/')), false);
  assert.deepEqual(await ids(vault), ['garden/shed']);
  assert.deepEqual((await vault.info()).areas, ['garden']);
});

test('an areas.json that cannot be used, or that opens nothing, releases nothing', async () => {
  for (const [text, code] of [['{ not json', 'bad-classes'], [classes({ diary: 'private' }), 'all-closed']]) {
    const hub = fakeGitHub({ ...TREE, 'areas.json': text });
    const { vault } = phone(hub);
    await assert.rejects(vault.look(REPO, 'main'), refusal(code));
    await assert.rejects(vault.load(REPO, 'main', ['garden']), refusal(code));
    assert.deepEqual([...new Set(hub.fetched)], ['areas.json']);
    assert.equal(await vault.info(), null);
  }
});

test('the vault of the work is refused by its name, and a repository without an area is no vault', async () => {
  const { vault, hub } = phone();
  for (const repo of ['sample/tricentis-vault', 'other/Tricentis-Vault', 'sample/tricentis-vault.git']) await assert.rejects(vault.look(repo, 'main'), refusal('refused-repo'));
  assert.deepEqual(hub.fetched, []);
  await assert.rejects(phone(fakeGitHub({ 'README.md': 'x', 'docs/notes.md': 'y' })).vault.look(REPO, 'main'), refusal('no-areas'));
});

test('the phone reads only: its level is "read" and a write is refused', async () => {
  const { vault } = phone();
  await vault.load(REPO, 'main', ['garden']);
  assert.deepEqual((await json(vault, '/api/tasks/device')).doc, { kind: 'tasks.device', level: 'read' });
  const write = await json(vault, '/api/tasks/ops', { method: 'POST', body: JSON.stringify({ client_op_id: 'a', ops: [{ op: 'set', id: 'garden/shed', patch: { prio: 1 } }] }) });
  assert.equal(write.status, 405);
});

test('fetching again shows what changed, and the page that starts anew still has what was loaded', async () => {
  const { vault, hub, open } = phone();
  await vault.load(REPO, 'main', ['garden', 'house']);
  assert.deepEqual(await ids(vault), ['garden/shed', 'house/roof']);
  hub.tree = { ...hub.tree, 'garden/ROADMAP/tasks/fence.md': taskFile('Build a fence') };
  delete hub.tree['house/ROADMAP/tasks/roof.md'];
  hub.tree['house/ROADMAP/tasks/door.md'] = taskFile('Fix the door');
  hub.rev += 1;
  await vault.pull();
  assert.deepEqual(await ids(vault), ['garden/fence', 'garden/shed', 'house/door']);
  const again = open();
  assert.deepEqual((await again.info()).areas, ['garden', 'house']);
  assert.deepEqual(await ids(again), ['garden/fence', 'garden/shed', 'house/door']);
});

test('an area that is closed on GitHub later goes from the phone with the next fetch; with the last one, everything', async () => {
  const { vault, hub, disk } = phone();
  await vault.load(REPO, 'main', ['garden', 'house']);
  hub.tree = { ...hub.tree, 'areas.json': classes({ garden: 'public', house: 'private' }) };
  hub.rev += 1;
  await vault.pull();
  assert.deepEqual((await vault.info()).areas, ['garden']);
  assert.deepEqual(await ids(vault), ['garden/shed']);
  assert.equal(Object.keys(disk.files()).some((path) => path.includes('house')), false);
  hub.tree = { ...hub.tree, 'areas.json': classes({ garden: 'private' }) };
  hub.rev += 1;
  await assert.rejects(vault.pull(), refusal('all-closed'));
  assert.equal(await vault.info(), null);
  assert.deepEqual(Object.keys(disk.files()), []);
});

test('a token GitHub refuses does not replace the kept one; disconnecting deletes the token and the copy', async () => {
  const { vault, kept, disk } = phone();
  await assert.rejects(vault.saveToken('bad'), (error) => error.kind === 'unauthorized');
  assert.equal(kept.token, 'good');
  await vault.load(REPO, 'main', ['garden']);
  await vault.forget();
  assert.equal(kept.token, null);
  assert.deepEqual(Object.keys(disk.files()), []);
  assert.equal(await vault.info(), null);
  await assert.rejects(vault.load(REPO, 'main', ['garden']), (error) => error.kind === 'unauthorized');
});
