// The calendar entries that are no meetings in the web variant without an engine: the query of `time_entries` judged as
// the Rust hub judges it (`time_request`), and the operations `time_add`, `time_set`, `time_remove`, `time_import` let
// through as operations of `ops`.
//
//   node --experimental-strip-types --test web/time-web.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkOpsRequest, createWebHub, parseQuery, timeEntriesParams, timeStatsQuery } from '../src/web/hub.ts';

/** The answer of the web hub to a query string, as the hub would give it. */
function judge(query) {
  const q = parseQuery(query, ['since', 'until', 'area', 'type', 'tag', 'source', 'calendar']);
  return typeof q === 'string' ? q : timeEntriesParams(q);
}

test('the query of time_entries is judged as the hub judges it', () => {
  assert.deepEqual(judge('since=2026-12-01&until=2026-12-07&area=Zeit&type=absence&tag=sap-1&source=casedesk'), {
    since: '2026-12-01',
    until: '2026-12-07',
    area: 'Zeit',
    type: 'absence',
    tag: 'sap-1',
    source: 'casedesk',
  });
  assert.deepEqual(judge('since=2026-12-01&until=2026-12-01'), { since: '2026-12-01', until: '2026-12-01' });
  assert.equal(judge(''), 'since and until are needed, days YYYY-MM-DD');
  assert.equal(judge('since=2026-12-01'), 'since and until are needed, days YYYY-MM-DD');
  assert.equal(judge('since=2026-12-01&until=1.12.'), 'since and until are days, YYYY-MM-DD');
  assert.equal(judge('since=2026-12-02&until=2026-12-01'), 'since is after until');
  assert.equal(judge('since=2025-01-01&until=2026-12-01'), 'a window holds 400 days at most');
  assert.deepEqual(judge('since=2025-11-01&until=2026-12-04'), { since: '2025-11-01', until: '2026-12-04' }, '399 days');
  // a type the page does not know goes to the engine, which refuses it or (a new one) answers
  assert.equal(judge('since=2026-12-01&until=2026-12-01&type=flex_time').type, 'flex_time');
  for (const bad of ['type=a/b', `type=${'a'.repeat(41)}`]) {
    assert.equal(judge(`since=2026-12-01&until=2026-12-01&${bad}`), 'type holds letters, digits, _ . - only', bad);
  }
  for (const type of ['meeting', 'customer_call', 'internal_call', 'online_meeting', 'lunch_break', 'pto', 'vacation', 'paid_absence', 'unpaid']) {
    assert.equal(typeof judge(`since=2026-12-01&until=2026-12-01&type=${type}`), 'object', type);
  }
  assert.equal(judge(`since=2026-12-01&until=2026-12-01&tag=${'a'.repeat(61)}`), 'tag holds letters, digits, _ . - only');
  assert.equal(judge('since=2026-12-01&until=2026-12-01&area=..'), 'area is not a name');
  assert.equal(typeof judge('since=2026-12-01&until=2026-12-01&limit=5'), 'string', 'an unknown key');
  // the private study time is asked for by its name, and only the two calendars of the engine are
  for (const calendar of ['work', 'study']) {
    assert.deepEqual(judge(`since=2026-12-01&until=2026-12-01&calendar=${calendar}`), { since: '2026-12-01', until: '2026-12-01', calendar });
  }
  for (const bad of ['calendar=meetings', 'calendar=Study']) {
    assert.equal(judge(`since=2026-12-01&until=2026-12-01&${bad}`), 'calendar is work or study', bad);
  }
});

test('the query of time_stats is a window and an area, judged as the hub judges it', () => {
  assert.deepEqual(timeStatsQuery('since=2026-01-01&until=2026-12-31&area=Zeit'), { since: '2026-01-01', until: '2026-12-31', area: 'Zeit' });
  assert.deepEqual(timeStatsQuery('until=2026-12-31&since=2026-12-01'), { since: '2026-12-01', until: '2026-12-31' });
  assert.equal(timeStatsQuery('since=2026-12-01'), 'since and until are needed, days YYYY-MM-DD');
  assert.equal(timeStatsQuery('since=2025-01-01&until=2026-12-01'), 'a window holds 400 days at most');
  assert.equal(timeStatsQuery('since=2026-12-01&until=2026-12-01&area=../x'), 'area is not a name');
  assert.equal(timeStatsQuery('since=2026-12-01&until=2026-12-01&area=..'), 'area is not a name');
  // the filters of the entries are no keys of the figures
  assert.equal(timeStatsQuery('since=2026-12-01&until=2026-12-01&type=work'), 'unknown query parameter');
  assert.equal(timeStatsQuery('since=2026-12-01&until=2026-12-01&calendar=study'), 'unknown query parameter');
  assert.equal(timeStatsQuery('since=2026-12-01%26type%3Dwork&until=2026-12-01'), 'a query value is not plain text');
});

test('the study time is read from the engine through the route of the entries', async () => {
  const calls = [];
  const api = createWebHub({
    version: '9.9.9',
    build: null,
    pinned: { engine: null, lib: null },
    async call(method, request) {
      calls.push([method, request === null ? null : JSON.parse(request)]);
      return { text: JSON.stringify({ kind: 'tasks.time_entries', calendar: 'study', items: [] }), code: null };
    },
  });
  const answer = await api.fetch('/api/tasks/time_entries?since=2026-12-01&until=2026-12-01&calendar=study');
  assert.equal(answer.status, 200);
  assert.deepEqual(calls, [['time_entries', { params: { since: '2026-12-01', until: '2026-12-01', calendar: 'study' } }]]);
  assert.equal((await api.fetch('/api/tasks/time_entries?since=2026-12-01&until=2026-12-01&calendar=x')).status, 400);
  assert.equal(calls.length, 1);
});

test('the time per learning path is asked with the window of time_stats and passed on as the engine gave it', async () => {
  const calls = [];
  const api = createWebHub({
    version: '9.9.9',
    build: null,
    pinned: { engine: null, lib: null },
    async call(method, request) {
      calls.push([method, request === null ? null : JSON.parse(request)]);
      return { text: JSON.stringify({ kind: 'tasks.time_by_path', paths: [] }), code: null };
    },
  });
  const answer = await api.fetch('/api/tasks/time_by_path?since=2026-01-01&until=2026-12-31');
  assert.equal(answer.status, 200);
  assert.equal((await answer.json()).kind, 'tasks.time_by_path');
  assert.deepEqual(calls, [['time_by_path', { params: { since: '2026-01-01', until: '2026-12-31' } }]]);
  for (const query of ['', '?since=2026-01-01', '?since=2025-01-01&until=2026-12-31', '?since=2026-01-01&until=2026-01-02&type=work']) {
    assert.equal((await api.fetch(`/api/tasks/time_by_path${query}`)).status, 400, query);
  }
  assert.equal(calls.length, 1);
});

test('the types of the calendar entries are a read without parameters', async () => {
  const calls = [];
  const api = createWebHub({
    version: '9.9.9',
    build: null,
    pinned: { engine: null, lib: null },
    async call(method, request) {
      calls.push([method, request === null ? null : JSON.parse(request)]);
      return { text: JSON.stringify({ kind: 'tasks.time_type_list', time_types: [] }), code: null };
    },
  });
  const answer = await api.fetch('/api/tasks/time_type_list');
  assert.equal(answer.status, 200);
  assert.equal((await answer.json()).kind, 'tasks.time_type_list');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'time_type_list');
  assert.equal((await api.fetch('/api/tasks/time_type_list?since=2026-12-01')).status, 400);
  assert.equal(calls.length, 1);
});

test('the time operations pass the shape check of ops', () => {
  for (const op of ['time_add', 'time_set', 'time_remove', 'time_log', 'time_import']) {
    const checked = checkOpsRequest(JSON.stringify({ schema: 1, ops: [{ op }] }));
    assert.equal(typeof checked, 'object', `${op}: ${String(checked)}`);
  }
});
