// The files of a report in the web variant (`GET /api/tasks/report_file`, as the Rust hub answers it): the query is
// checked before anything is asked, the engine's report says which files are its own (the folders beside it, its links
// to files), the file is read from the folder itself (a text only its first part), sealed, an HTML file as plain text.
//
//   node --experimental-strip-types --test web/hub-report-file.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createWebHub,
  MAX_REPORT_TEXT_BYTES,
  plainRelative,
  reportFileQuery,
  reportFileShape,
  reportNames,
  splitSearch,
} from '../src/web/hub.ts';
import { cutAtCharacter, readFileAt } from 'appkit-web/folder-files';
import { fakeDisk } from './fake-folder.mjs';

const REPORT = 'a/ROADMAP/reports/2026-01-01_r.md';
const DOC = JSON.stringify({
  kind: 'tasks.report',
  report: { id: 'a/2026-01-01_r', file: REPORT, files: ['2026-01-01_r-data/a.csv', '2026-01-01_r-data/page.html'] },
  text: '# r',
  refs: [
    { raw: 'm', kind: 'file', target: 'ALL/rohdaten/m.json' },
    { raw: 't', kind: 'task', target: 'a/t' },
  ],
});

function hub(disk, doc = DOC) {
  const calls = [];
  const reads = [];
  const api = createWebHub({
    version: '9.9.9',
    build: null,
    pinned: { engine: null, lib: null },
    async call(method, request) {
      calls.push([method, request === null ? null : JSON.parse(request)]);
      if (method !== 'report' || doc === null) {
        return { text: JSON.stringify({ code: 'not_found', message: 'no such report' }), code: 'not_found' };
      }
      return { text: doc, code: null };
    },
    asset: (path, max, head) => {
      reads.push(path);
      return readFileAt(disk.root, path, max, head);
    },
  });
  return { calls, reads, get: (path) => api.fetch(`/api/tasks/${path}`) };
}

const enc = (path) => encodeURIComponent(path).replace(/%2F/gi, '/');

test('what the query of a file of a report may be', () => {
  assert.deepEqual(reportFileQuery('id=a/r&file=a/x.csv'), { id: 'a/r', file: 'a/x.csv' });
  assert.deepEqual(reportFileQuery('id=ALL/ref/x&file=ALL/mein%20bild%281%29.png'), {
    id: 'ALL/ref/x',
    file: 'ALL/mein bild(1).png',
  });
  for (const bad of [
    '',
    'id=a/r',
    'file=a/x.csv',
    'id=../r&file=a/x.csv',
    'id=a/r&file=/a/x.csv',
    'id=a/r&file=a/../b/x.csv',
    'id=a/r&file=a%2f..%2fx.csv',
    'id=a/r&file=a/x%0a.csv',
    'id=a/r&file=C%3a/x.csv',
    'id=a/r&file=a/x.csv&file=a/y.csv',
    'id=a/r&file=a/x.csv&url=https://x',
  ]) {
    assert.equal(typeof reportFileQuery(bad), 'string', bad);
  }
  assert.equal(plainRelative('a/b.csv'), true);
  for (const bad of ['', '/a', 'a//b', 'a/./b', 'a/../b', 'C:/a', 'a\\b', 'a/b\u0085']) {
    assert.equal(plainRelative(bad), false, JSON.stringify(bad));
  }
});

test('a report owns the files beside it and the files its links lead to', () => {
  const doc = JSON.parse(DOC);
  assert.equal(reportNames(doc, 'a/ROADMAP/reports/2026-01-01_r-data/a.csv'), true);
  assert.equal(reportNames(doc, 'ALL/rohdaten/m.json'), true);
  for (const other of ['2026-01-01_r-data/a.csv', REPORT, 'a/t', 'a/ROADMAP/reports2026-01-01_r-data/a.csv', '']) {
    assert.equal(reportNames(doc, other), false, other);
  }
  assert.equal(reportNames({ report: { file: 'r.md', files: ['r-x/a.csv'] }, refs: [] }, 'r-x/a.csv'), true);
  assert.equal(reportNames(null, 'r-x/a.csv'), false);
});

test('the kind of a file says how it is handed on', () => {
  assert.equal(reportFileShape('x/p.PNG').type, 'image/png');
  assert.equal(reportFileShape('x/a.pdf').type, 'application/pdf');
  assert.equal(reportFileShape('x/a.HTM').type, 'text/plain; charset=utf-8');
  assert.equal(reportFileShape('x/a.htm').head, false);
  assert.deepEqual(reportFileShape('x/a.csv'), { type: 'text/plain; charset=utf-8', limit: MAX_REPORT_TEXT_BYTES, head: true });
});

test('a file the report names is read from the folder and sealed; an HTML file as plain text', async () => {
  const disk = fakeDisk({
    'a/ROADMAP/reports/2026-01-01_r-data/a.csv': 'x,y\n',
    'a/ROADMAP/reports/2026-01-01_r-data/page.html': '<script>alert(1)</script>',
    'ALL/rohdaten/m.json': '{}',
  });
  const h = hub(disk);
  const csv = await h.get(`report_file?id=a/2026-01-01_r&file=${enc('a/ROADMAP/reports/2026-01-01_r-data/a.csv')}`);
  assert.equal(csv.status, 200);
  assert.equal(await csv.text(), 'x,y\n');
  assert.equal(csv.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(csv.headers.get('x-content-type-options'), 'nosniff');
  assert.match(csv.headers.get('content-security-policy') ?? '', /sandbox/);
  assert.equal(csv.headers.get('x-truncated'), null);
  const html = await h.get(`report_file?id=a/2026-01-01_r&file=${enc('a/ROADMAP/reports/2026-01-01_r-data/page.html')}`);
  assert.equal(html.headers.get('content-type'), 'text/plain; charset=utf-8');
  const json = await h.get(`report_file?id=a/2026-01-01_r&file=${enc('ALL/rohdaten/m.json')}`);
  assert.equal(await json.text(), '{}');
  assert.deepEqual(h.calls.map(([m]) => m), ['report', 'report', 'report']);
});

test('a file the report does not name, or no report, is missing, and nothing is read', async () => {
  const disk = fakeDisk({ 'a/ROADMAP/reports/2026-01-01_r.md': '# r', 'a/secret.txt': 'x' });
  const h = hub(disk);
  for (const file of ['a/secret.txt', REPORT, 'a/ROADMAP/reports/2026-01-01_r-data/none.csv']) {
    const answer = await h.get(`report_file?id=a/2026-01-01_r&file=${enc(file)}`);
    assert.equal(answer.status, 404, file);
    assert.equal((await answer.json()).error.code, 'no_file');
  }
  assert.deepEqual(h.reads, []);
  // Named by the report, but not in the folder: read and missing.
  const gone = await h.get(`report_file?id=a/2026-01-01_r&file=${enc('a/ROADMAP/reports/2026-01-01_r-data/a.csv')}`);
  assert.equal(gone.status, 404);
  assert.deepEqual(h.reads, ['a/ROADMAP/reports/2026-01-01_r-data/a.csv']);
  const none = hub(disk, null);
  assert.equal((await none.get(`report_file?id=a/none&file=${enc('a/secret.txt')}`)).status, 404);
  assert.deepEqual(none.reads, []);
});

test('a query the Rust hub refuses never reaches the engine or the folder', async () => {
  const h = hub(fakeDisk({ 'a/x.csv': 'x' }));
  for (const path of ['report_file', 'report_file?id=a/r', 'report_file?id=a/r&file=a/../x.csv', 'report_file?id=a/r&file=/a/x.csv']) {
    assert.equal((await h.get(path)).status, 400, path);
  }
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.reads, []);
});

test('a long text gives its first part, cut at the end of a character; a large page is refused', async () => {
  const long = 'ä'.repeat(MAX_REPORT_TEXT_BYTES);
  const doc = JSON.stringify({ report: { file: 'a/r.md', files: ['r-x/long.txt', 'r-x/big.html'] }, refs: [] });
  const disk = fakeDisk({ 'a/r-x/long.txt': `x${long}`, 'a/r-x/big.html': '<'.repeat(5 * 1024 * 1024 + 1) });
  const h = hub(disk, doc);
  const text = await h.get(`report_file?id=a/r&file=${enc('a/r-x/long.txt')}`);
  assert.equal(text.headers.get('x-truncated'), '1');
  const bytes = new Uint8Array(await text.arrayBuffer());
  assert.equal(bytes.length, MAX_REPORT_TEXT_BYTES - 1);
  assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  assert.equal((await h.get(`report_file?id=a/r&file=${enc('a/r-x/big.html')}`)).status, 413);
});

test('cutAtCharacter drops only a character the cut split', () => {
  const ae = [0xc3, 0xa4];
  const euro = [0xe2, 0x82, 0xac];
  const face = [0xf0, 0x9f, 0x98, 0x80];
  const cases = [
    [[0x61], [0x61]],
    [[0x61, ...ae], [0x61, ...ae]],
    [[0x61, ae[0]], [0x61]],
    [[0x61, ...euro], [0x61, ...euro]],
    [[0x61, euro[0], euro[1]], [0x61]],
    [[0x61, ...face], [0x61, ...face]],
    [[0x61, face[0], face[1], face[2]], [0x61]],
    [[0x80, 0x80], [0x80, 0x80]],
    [[], []],
    // no UTF-8 before the end (Latin-1): left as it is, like `cut_at_character` of the hub
    [[0xff, 0x61, 0xc3], [0xff, 0x61, 0xc3]],
  ];
  for (const [input, want] of cases) {
    assert.deepEqual([...cutAtCharacter(new Uint8Array(input))], want, JSON.stringify(input));
  }
});

test('the words of a search are decoded, the other query parts left as they are, as the Rust hub does', () => {
  assert.deepEqual(splitSearch('kind=report&search=%C3%9Cber%20a%2Bb%26c'), { rest: 'kind=report', search: 'Über a+b&c' });
  assert.deepEqual(splitSearch(''), { rest: '' });
  for (const bad of ['search=', 'search=%20', 'search=a%0Ab', 'search=%zz', 'search=%FF', 'search=a&search=b', `search=${'a'.repeat(201)}`]) {
    assert.equal(typeof splitSearch(bad), 'string', bad);
  }
});
