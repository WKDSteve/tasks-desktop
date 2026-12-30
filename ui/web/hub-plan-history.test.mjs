// How a plan grew in the web variant (`GET /api/tasks/plan_history`, as the Rust hub answers it): the query is
// checked before anything is asked, and the engine's document is passed on as it is.
//
//   node --experimental-strip-types --test web/hub-plan-history.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWebHub } from '../src/web/hub.ts';

const DOC = JSON.stringify({
  kind: 'tasks.plan_history',
  id: 'a/p',
  basis: 'created',
  points: [{ day: '2026-01-01', total: 2, done: 1 }],
});

function hub() {
  const calls = [];
  const api = createWebHub({
    version: '9.9.9',
    build: null,
    pinned: { engine: null, lib: null },
    async call(method, request) {
      calls.push([method, request === null ? null : JSON.parse(request)]);
      if (method === 'plan_history') return { text: DOC, code: null };
      return { text: JSON.stringify({ code: 'not_found', message: 'no' }), code: 'not_found' };
    },
  });
  return { calls, get: (path) => api.fetch(`/api/tasks/${path}`) };
}

test('the history of a plan is the engine document, passed on as it is', async () => {
  const h = hub();
  const answer = await h.get('plan_history?id=a/p');
  assert.equal(answer.status, 200);
  const doc = await answer.json();
  assert.equal(doc.kind, 'tasks.plan_history');
  assert.deepEqual(doc.points, [{ day: '2026-01-01', total: 2, done: 1 }]);
  assert.deepEqual(h.calls, [['plan_history', { params: { id: 'a/p' } }]]);
});

test('a query the Rust hub refuses never reaches the engine', async () => {
  const h = hub();
  for (const path of ['plan_history', 'plan_history?id=../x', 'plan_history?id=a/p&id=b/u', 'plan_history?id=a/p&x=1']) {
    assert.equal((await h.get(path)).status, 400, path);
  }
  assert.deepEqual(h.calls, []);
});
