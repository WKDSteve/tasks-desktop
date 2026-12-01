// The learning tree of a task in the web variant (`GET /api/tasks/task_tree`, as the Rust hub answers it): the query is
// checked before anything is asked, and the engine's document is passed on as it is.
//
//   node --experimental-strip-types --test web/hub-task-tree.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWebHub } from '../src/web/hub.ts';

const DOC = JSON.stringify({
  kind: 'tasks.task_tree',
  id: 'a/t',
  title: 'A task',
  etag: 'sha256:1',
  has_tree: true,
  nodes: [],
});

function hub() {
  const calls = [];
  const api = createWebHub({
    version: '9.9.9',
    build: null,
    pinned: { engine: null, lib: null },
    async call(method, request) {
      calls.push([method, request === null ? null : JSON.parse(request)]);
      if (method === 'task_tree') return { text: DOC, code: null };
      return { text: JSON.stringify({ code: 'not_found', message: 'no' }), code: 'not_found' };
    },
  });
  return { calls, get: (path) => api.fetch(`/api/tasks/${path}`) };
}

test('the tree of a task is the engine document, passed on as it is', async () => {
  const h = hub();
  const answer = await h.get('task_tree?id=a/t');
  assert.equal(answer.status, 200);
  const doc = await answer.json();
  assert.equal(doc.kind, 'tasks.task_tree');
  assert.equal(doc.etag, 'sha256:1');
  assert.deepEqual(h.calls, [['task_tree', { params: { id: 'a/t' } }]]);
});

test('a query the Rust hub refuses never reaches the engine', async () => {
  const h = hub();
  for (const path of ['task_tree', 'task_tree?id=../x', 'task_tree?id=a/t&id=b/u', 'task_tree?id=a/t&x=1']) {
    assert.equal((await h.get(path)).status, 400, path);
  }
  assert.deepEqual(h.calls, []);
});
