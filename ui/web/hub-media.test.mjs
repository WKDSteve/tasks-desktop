// The recordings of a container in the web variant (`GET /api/tasks/media`) and their chapters (`GET /api/tasks/chapters`):
// the query is checked before anything is asked, as the Rust hub checks it; the file comes from the folder of the
// container, its bytes only when somebody takes them.
//
//   node --experimental-strip-types --test web/hub-media.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readRecording } from '../src/lib/recordingRead.ts';
import { createWebHub, mediaType, validMediaPath } from '../src/web/hub.ts';
import { VaultSession } from '../src/web/vault-session.ts';
import { fakeDisk } from './fake-folder.mjs';

const TASK = JSON.stringify({ kind: 'tasks.task', task: { id: 'a/t', file: 'a/ROADMAP/tasks/t/t.md', folder: true } });

function hub(recording, docs = { task: TASK }) {
  const calls = [];
  const asked = [];
  const api = createWebHub({
    version: '9.9.9',
    build: null,
    pinned: { engine: null, lib: null },
    async call(method, request) {
      calls.push([method, request === null ? null : JSON.parse(request)]);
      const doc = docs[method];
      return doc === undefined ? { text: JSON.stringify({ code: 'not_found', message: 'no such item' }), code: 'not_found' } : { text: doc, code: null };
    },
    recording: recording
      ? (path) => {
          asked.push(path);
          return recording(path);
        }
      : undefined,
  });
  return { calls, asked, get: (path, init) => api.fetch(`/api/tasks/${path}`, init) };
}

// Both hubs play the same kinds under the same names: the list is read from the source of the Rust hub.
test('the kinds of a recording are those of the Rust hub', () => {
  const rust = readFileSync(new URL('../../crates/tasks-hub/src/assets.rs', import.meta.url), 'utf8');
  const body = rust.match(/pub fn media_type\([\s\S]*?\n}\n/)?.[0] ?? '';
  const arms = [...body.matchAll(/^\s*((?:"\w+"\s*\|?\s*)+)=> "([\w/-]+)",$/gm)];
  assert.ok(arms.length > 8, `the arms found (${arms.length})`);
  for (const [, endings, type] of arms) {
    for (const [, ending] of endings.matchAll(/"(\w+)"/g)) assert.equal(mediaType(`assets/videos/a.${ending.toUpperCase()}`), type, ending);
  }
  assert.equal(mediaType('assets/audio/a.webm'), 'audio/webm');
  for (const none of ['assets/a.png', 'assets/a.vtt', 'assets/a.constructor', 'assets/mp4', 'assets/a.']) assert.equal(mediaType(none), null, none);
  for (const bad of ['a.mp4', 'assets/../a.mp4', '/assets/a.mp4', 'assets//a.mp4', 'assets\\a.mp4', 'C:/assets/a.mp4']) assert.equal(validMediaPath(bad), false, bad);
});

test('a query the Rust hub refuses reaches neither the engine nor the folder', async () => {
  const h = hub(async () => null);
  for (const path of ['media', 'media?kind=task&id=a/t', 'media?kind=task&id=a/t&file=assets/x.png', 'media?kind=task&id=a/t&file=assets/../x.mp4', 'media?kind=board&id=a/t&file=assets/x.mp4']) {
    const r = await h.get(path);
    assert.equal(r.status, 400, path);
    assert.equal((await r.json()).error.code, 'bad_query', path);
  }
  for (const path of ['chapters', 'chapters?id=../x', 'chapters?id=a%2Ft', 'chapters?id=a/t&n=1']) {
    const r = await h.get(path);
    assert.equal(r.status, 400, path);
    assert.equal((await r.json()).error.code, 'bad_id', path);
  }
  assert.deepEqual([h.calls, h.asked], [[], []]);
});

test('a recording comes whole from the folder of its container, and its bytes are read only when they are taken', async () => {
  for (const asBlob of [true, false]) {
    let reads = 0;
    const blob = new Blob(['0123456789']);
    const file = asBlob ? blob : { size: 10, arrayBuffer: () => ((reads += 1), blob.arrayBuffer()) };
    const h = hub(async () => file);
    const r = await h.get('media?kind=task&id=a/t&file=assets/videos/weekly%20call.webm', { headers: { Range: 'bytes=0-' } });
    assert.equal(r.status, 200);
    assert.deepEqual(h.asked, ['a/ROADMAP/tasks/t/assets/videos/weekly call.webm']);
    assert.equal(r.headers.get('content-type'), 'video/webm');
    assert.equal(r.headers.get('content-length'), '10');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(reads, 0, 'nothing read before somebody takes it');
    assert.equal(await r.text(), '0123456789');
  }
});

test('the reader of the page takes it, and one with a limit ends before the bytes are read', async () => {
  let reads = 0;
  const file = { size: 6, arrayBuffer: async () => ((reads += 1), new TextEncoder().encode('sounds').buffer) };
  const h = hub(async () => file);
  const ask = (headers, signal) => h.get('media?kind=task&id=a/t&file=assets/a.mp3', { headers, signal });
  const whole = await readRecording(ask, new AbortController().signal);
  assert.equal(await whole.text(), 'sounds');
  assert.equal(whole.type, 'audio/mpeg');
  const stop = new AbortController();
  await assert.rejects(readRecording(ask, stop.signal, () => stop.abort()));
  assert.equal(reads, 1);
});

test('a recording that is not there is missing, also without a folder to read it from', async () => {
  for (const recording of [async () => null, async () => Promise.reject(new Error('gone')), undefined]) {
    const r = await hub(recording).get('media?kind=task&id=a/t&file=assets/a.mp4');
    assert.equal(r.status, 404);
    assert.equal((await r.json()).error.code, 'no_media');
  }
});

test('the session finds the file by its exact name and reads nothing of it', async () => {
  const disk = fakeDisk({ 'a/MEETINGS/m/m.md': 'x', 'a/MEETINGS/m/assets/videos/w.webm': 'VIDEO' });
  const session = new VaultSession({ handle: disk.root, root: '/vault', client: {} });
  const file = await session.recording('a/MEETINGS/m/assets/videos/w.webm');
  assert.equal(file.size, 5);
  assert.equal(new TextDecoder().decode(await file.arrayBuffer()), 'VIDEO');
  for (const none of ['a/MEETINGS/m/assets/videos/W.webm', 'a/MEETINGS/m/assets/videos', 'a/MEETINGS/m/m.md/x.webm', '../x.webm', 'a//x.webm']) {
    assert.equal(await session.recording(none), null, none);
  }
});

test('the chapters of an item are passed on as the engine wrote them', async () => {
  const doc = '{"kind":"tasks.chapters","id":"a/t","recordings":[]}';
  const h = hub(undefined, { chapters: doc });
  const r = await h.get('chapters?id=a/t');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), doc);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][0], 'chapters');
  assert.match(JSON.stringify(h.calls[0][1]), /"id":"a\/t"/);
});
