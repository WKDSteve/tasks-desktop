// A vault out of a repository on GitHub: what of it is read, when something is asked at all, and what is not taken. A
// GitHub in memory (fake-github.mjs) behind the real client of the kit.
//
//   node --experimental-strip-types --test web/github-vault.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileAt } from 'appkit-web/folder-files';
import { GithubVault, inVault } from '../src/web/github-vault.ts';
import { readVaultFolder } from '../src/web/vault-files.ts';
import { fakeGithub } from './fake-github.mjs';

const say = (why) => `words for ${why}`;
const never = new AbortController().signal;

function over(files) {
  const { calls, answer } = fakeGithub(files);
  const fetch = async (url, init) => {
    assert.ok(String(url).startsWith('https://api.github.com/'), String(url));
    init?.signal?.throwIfAborted();
    const { status, json } = answer(url, init?.body, new Headers(init?.headers).get('authorization'));
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
  };
  return { vault: new GithubVault(fetch), calls };
}

const VAULT = {
  'tasks-vault.json': '{}',
  'areas.json': '{"schema":1,"areas":{}}',
  'work/ROADMAP/tasks/a.md': '---\ntitle: A\nstatus: open\n---\n',
  'work/ROADMAP/tasks/b/b.md': '---\ntitle: B\nstatus: open\n---\n',
  'work/ROADMAP/tasks/b/assets/p.png': Uint8Array.from([0, 255, 1]),
  '.github/workflows/ci.yml': 'on: push',
  'node_modules/x/readme.md': 'no',
  'tools/run.js': 'no',
};

test('nothing is asked without a token, and a token alone asks nothing either', async () => {
  const { vault, calls } = over(VAULT);
  assert.equal(vault.client(), null);
  await assert.rejects(vault.folder('me/vault', 'main', never, say), { kind: 'signed_out' });
  vault.use('made-up-token');
  assert.deepEqual(calls, []);
});

test('the reader of a picked folder reads the repository: the files of a vault and no others', async () => {
  const { vault, calls } = over(VAULT);
  vault.use('made-up-token');
  const folder = await vault.folder('me/vault', 'main', never, say);
  assert.equal(folder.name, 'vault');
  const read = await readVaultFolder(folder);
  const paths = [...read.files.keys()];
  for (const path of ['areas.json', 'tasks-vault.json', 'work/ROADMAP/tasks/a.md', 'work/ROADMAP/tasks/b/b.md']) assert.ok(paths.includes(path), path);
  for (const path of ['.github/workflows/ci.yml', 'node_modules/x/readme.md', 'tools/run.js']) assert.ok(!paths.includes(path), path);
  assert.equal(new TextDecoder().decode(read.files.get('work/ROADMAP/tasks/a.md')), VAULT['work/ROADMAP/tasks/a.md']);
  assert.ok(!calls.some((c) => c.includes('/git/blobs/')), 'the picture is fetched when it is opened');
});

test('a picture is still fetched after the signal of the picker is gone', async () => {
  const { vault } = over(VAULT);
  vault.use('made-up-token');
  const picker = new AbortController();
  const folder = await vault.folder('me/vault', 'main', picker.signal, say);
  picker.abort();
  const { bytes } = await readFileAt(folder, 'work/ROADMAP/tasks/b/assets/p.png');
  assert.deepEqual(new Uint8Array(bytes), Uint8Array.from([0, 255, 1]));
});

test('a repository without an area is not taken, and the reason is in the words of the page', async () => {
  const { vault } = over({ 'README.md': '# x', 'src/a.md': 'a' });
  vault.use('made-up-token');
  await assert.rejects(vault.folder('me/vault', 'main', never, say), { kind: 'refused', why: 'no_vault', message: 'words for no_vault' });
});

test('a choice that was stopped gives no folder', async () => {
  const { vault } = over(VAULT);
  vault.use('made-up-token');
  await assert.rejects(vault.folder('me/vault', 'main', AbortSignal.abort(), say));
});

test('which paths could be read: as the reader walks a folder', () => {
  for (const path of ['a.md', 'areas.json', 'x/ROADMAP/tasks/t.md', '_Telemetry/history/2026-12.jsonl']) assert.equal(inVault(path), true, path);
  for (const path of ['.git/x.md', 'a/.hidden/x.md', 'x/node_modules/r.md', 'x/areas.json', 'x/tool.js', '_Telemetry/x.md']) assert.equal(inVault(path), false, path);
});
