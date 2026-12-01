// The places in code of a task in the web variant (`GET /api/tasks/code`, as the Rust hub answers it): the query is
// checked before anything is asked, and the engine's document is passed on as it is (the browser holds no repos and
// opens nothing: no place gets `open`).
//
//   node --experimental-strip-types --test web/hub-code.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWebHub } from '../src/web/hub.ts';

const DOC = JSON.stringify({
  kind: 'tasks.code_places',
  id: 'a/t',
  places: [{ place: 'lua/x.lua', repo: 'a', path: 'lua/x.lua', docmap: 'no_map', github: 'https://github.com/o/a' }],
});

function hub() {
  const calls = [];
  const api = createWebHub({
    version: '9.9.9',
    build: null,
    pinned: { engine: null, lib: null },
    async call(method, request) {
      calls.push([method, request === null ? null : JSON.parse(request)]);
      if (method === 'code_places') return { text: DOC, code: null };
      return { text: JSON.stringify({ code: 'not_found', message: 'no' }), code: 'not_found' };
    },
  });
  return { calls, get: (path) => api.fetch(`/api/tasks/${path}`) };
}

test('the places of a task are the engine document, passed on as it is', async () => {
  const h = hub();
  const answer = await h.get('code?id=a/t');
  assert.equal(answer.status, 200);
  const doc = await answer.json();
  assert.equal(doc.kind, 'tasks.code_places');
  assert.equal(doc.places[0].open, undefined, 'the browser opens nothing');
  assert.deepEqual(h.calls, [['code_places', { params: { id: 'a/t' } }]]);
});

test('a query the Rust hub refuses never reaches the engine', async () => {
  const h = hub();
  for (const path of ['code', 'code?id=../x', 'code?id=a/t&id=b/u', 'code?id=a/t&x=1']) {
    assert.equal((await h.get(path)).status, 400, path);
  }
  assert.deepEqual(h.calls, []);
});

test('there is no way to open a place in the browser', async () => {
  const h = hub();
  const answer = await h.get('code_open');
  assert.notEqual(answer.status, 200);
  assert.deepEqual(h.calls, []);
});
