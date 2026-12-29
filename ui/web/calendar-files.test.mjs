// The calendars of other programs in the web variant: the files the person chose, kept as handles per folder, read when
// they are asked for, and the two routes of the web hub over them. Fake handles, no browser; the engine is a stand-in
// (that the real one reads an .ics as nvim does is in engine.test.mjs).
//
//   node --experimental-strip-types --test web/calendar-files.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarChange, CalendarFiles, eventsQuery, forgetCalendars, MAX_ICS_BYTES, MAX_SOURCES } from '../src/web/calendar-files.ts';
import { createWebHub } from '../src/web/hub.ts';

const domError = (name) => Object.assign(new Error(name), { name });
const WRITTEN = Date.UTC(2026, 10, 20, 8, 0, 0);

function file(name, text = 'BEGIN:VCALENDAR', { perm = 'granted', onRequest = 'granted', fails, size } = {}) {
  const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
  const h = {
    kind: 'file',
    name,
    perm,
    asked: 0,
    reads: 0,
    queryPermission: async () => h.perm,
    requestPermission: async () => {
      h.asked += 1;
      return (h.perm = onRequest);
    },
    getFile: async () => {
      if (fails) throw domError(fails);
      h.reads += 1;
      return { size: size ?? bytes.length, lastModified: WRITTEN, arrayBuffer: async () => bytes.buffer };
    },
  };
  return h;
}

/** A store of the browser that lives as long as the test. */
function store() {
  const map = new Map();
  return { map, get: async (key) => map.get(key), put: async (key, value) => void map.set(key, value) };
}

function made({ picks = [], folder = 'f1', kv = store(), resolve = async () => null } = {}) {
  let n = 0;
  const options = [];
  const files = new CalendarFiles({
    win: {
      showOpenFilePicker: async (o) => {
        options.push(o);
        const next = picks.shift();
        if (next === undefined) throw domError('AbortError');
        return [next];
      },
    },
    kv,
    folder,
    vault: { resolve },
    newId: () => `id${(n += 1)}`,
  });
  return { files, kv, options };
}

const code = (promise) => promise.then(() => 'no refusal', (e) => e.code);

test('a chosen file is kept for its folder, found again by the next page, and gone when it is removed or the folder forgotten', async () => {
  const kv = store();
  const { files, options } = made({ kv, picks: [file('outlook.ics'), file('Club.ICS')] });
  await files.add(' Outlook ', 'outlook');
  await files.add('Club', 'general');
  assert.deepEqual(options[0].types, [{ description: 'iCalendar', accept: { 'text/calendar': ['.ics'] } }]);
  // another page of the same browser on the same folder
  const again = made({ kv }).files;
  assert.deepEqual(await again.list(), [
    { id: 'id1', name: 'Outlook', kind: 'file', path: 'outlook.ics', icon: 'outlook' },
    { id: 'id2', name: 'Club', kind: 'file', path: 'Club.ICS', icon: 'general' },
  ]);
  // another folder has its own
  assert.deepEqual(await made({ kv, folder: 'f2' }).files.list(), []);
  await again.setIcon('id2', 'zoom');
  await again.remove('id1');
  assert.deepEqual((await files.list()).map((s) => [s.id, s.icon]), [['id2', 'zoom']]);
  assert.equal(await code(files.remove('id1')), 'not_found');
  await forgetCalendars(kv, 'f1');
  assert.deepEqual(await files.list(), []);
});

test('a file inside the open folder is refused, and so is one whose place is not known', async () => {
  const inside = made({ picks: [file('a.ics')], resolve: async () => ['notes', 'a.ics'] });
  assert.equal(await code(inside.files.add('A', 'general')), 'in_vault');
  assert.deepEqual(await inside.files.list(), []);
  const unknown = made({ picks: [file('a.ics')], resolve: async () => Promise.reject(domError('InvalidStateError')) });
  assert.equal(await code(unknown.files.add('A', 'general')), 'place_unknown');
  // a browser that has no word for it cannot be asked either
  const mute = made({ picks: [file('a.ics')], resolve: undefined });
  mute.files.deps.vault = {};
  assert.equal(await code(mute.files.add('A', 'general')), 'place_unknown');
});

test('what is no calendar, no name or one too many is refused before anything is kept', async () => {
  const { files } = made({ picks: [file('notes.txt')] });
  assert.equal(await code(files.add('', 'general')), 'bad_request');
  assert.equal(await code(files.add('x'.repeat(61), 'general')), 'bad_request');
  assert.equal(await code(files.add('Notes', 'general')), 'not_ics');
  assert.equal(await code(files.add('Closed', 'general')), 'cancelled');
  assert.deepEqual(await files.list(), []);
  const full = made({ picks: Array.from({ length: MAX_SOURCES + 1 }, (_, i) => file(`${i}.ics`)) });
  for (let i = 0; i < MAX_SOURCES; i += 1) await full.files.add(`C${i}`, 'general');
  assert.equal(await code(full.files.add('one more', 'general')), 'too_many');
  assert.equal(full.options.length, MAX_SOURCES, 'the choice is not even opened');
});

test('two changes at once are both kept', async () => {
  const { files } = made({ picks: [file('a.ics'), file('b.ics')] });
  await Promise.all([files.add('A', 'general'), files.add('B', 'general')]);
  assert.equal((await files.list()).length, 2);
});

test('a folder without an id keeps its calendars as long as the page', async () => {
  const kv = store();
  const { files } = made({ kv, folder: null, picks: [file('a.ics')] });
  await files.add('A', 'general');
  assert.equal((await files.list()).length, 1);
  assert.equal(kv.map.size, 0);
});

test('the browser is asked for a file again only on a click, and the source says so until then', async () => {
  const h = file('a.ics', 'BEGIN:VCALENDAR', { perm: 'prompt' });
  const { files } = made({ picks: [h] });
  await files.add('A', 'general');
  const [before] = await files.texts(false);
  assert.deepEqual([before.access, before.text, h.asked, h.reads], [true, null, 0, 0]);
  const [after] = await files.texts(true);
  assert.deepEqual([after.access, after.text, after.error, h.asked], [false, 'BEGIN:VCALENDAR', null, 1]);
  assert.equal(after.fileAt, new Date(WRITTEN).toISOString());
});

test('a file the person refused is not promised by another click', async () => {
  const { files } = made({ picks: [file('a.ics', 'BEGIN:VCALENDAR', { perm: 'denied' })] });
  await files.add('A', 'general');
  const [read] = await files.texts(true);
  assert.deepEqual([read.access, read.text], [false, null]);
  assert.match(read.error, /choose the file again/);
});

test('a file that cannot be read says why, and the others are read', async () => {
  const picks = [
    file('gone.ics', '', { fails: 'NotFoundError' }),
    file('big.ics', '', { size: MAX_ICS_BYTES + 1 }),
    file('latin.ics', new Uint8Array([0x42, 0xe4, 0x42])),
    file('taken.ics', '', { fails: 'NotAllowedError' }),
    file('good.ics'),
  ];
  const { files } = made({ picks: [...picks] });
  for (const p of picks) await files.add(p.name, 'general');
  const read = await files.texts(false);
  assert.match(read[0].error, /not there/);
  assert.match(read[1].error, /larger than 240000 bytes/);
  assert.equal(read[1].fileAt, new Date(WRITTEN).toISOString());
  assert.match(read[2].error, /UTF-8/);
  assert.equal(read[3].access, true);
  assert.deepEqual([read[4].error, read[4].text], [null, 'BEGIN:VCALENDAR']);
});

test('the requests are judged as the Rust hub judges them', () => {
  assert.deepEqual(eventsQuery('from=2026-03-01&to=2026-03-31&tz=Europe%2FBerlin&refresh=1'), { from: '2026-03-01', to: '2026-03-31', tz: 'Europe/Berlin', refresh: true });
  for (const bad of ['from=2026-03-01', 'from=2026-03-02&to=2026-03-01', 'from=2025-01-01&to=2026-06-01', 'from=2026-02-30&to=2026-03-01', 'from=2026-03-01&to=2026-03-02&tz=Berlin', 'from=2026-03-01&to=2026-03-02&tz=a%2F%3Cb', 'from=2026-03-01&to=2026-03-02&x=1', 'from=2026-03-01&from=2026-03-01&to=2026-03-02']) {
    assert.equal(typeof eventsQuery(bad), 'string', bad);
  }
  assert.deepEqual(calendarChange('{"name":"A","pick":true,"icon":"zoom"}'), { add: 'A', icon: 'zoom' });
  assert.deepEqual(calendarChange('{"set":"i","icon":"zoom"}'), { set: 'i', icon: 'zoom' });
  assert.deepEqual(calendarChange('{"remove":"i"}'), { remove: 'i' });
  for (const bad of ['', '[]', '{}', '{"name":"A","path":"C:/a.ics","icon":"zoom"}', '{"name":"A","link":"https://a.example/a.ics","icon":"zoom"}', '{"name":"A","pick":true,"icon":"x"}', '{"remove":"i","set":"i"}']) {
    assert.equal(calendarChange(bad), null, bad);
  }
});

function hub(files, answer = () => ({ text: '{}', code: null })) {
  const calls = [];
  const api = createWebHub({
    version: '9.9.9',
    build: 'abc',
    pinned: { engine: 'e1', lib: 'l1' },
    call: async (method, request) => {
      calls.push([method, request === null ? null : JSON.parse(request).params]);
      return method === 'hello' ? { text: '{"capabilities":["time_read_ics"]}', code: null } : answer(JSON.parse(request).params);
    },
    ...(files ? { calendars: files } : {}),
  });
  return {
    calls,
    get: (path) => api.fetch(`/api/tasks/${path}`),
    post: (body) => api.fetch('/api/tasks/calendars', { method: 'POST', body: JSON.stringify(body) }),
  };
}

test('the hub offers calendars only where the browser keeps a file', async () => {
  const none = hub(undefined);
  assert.deepEqual((await (await none.get('hello')).json()).engine.capabilities, ['time_read_ics']);
  for (const r of [await none.get('calendars'), await none.get('calendar_events?from=2026-03-01&to=2026-03-02'), await none.post({ remove: 'a' })]) assert.equal(r.status, 404);
  const some = hub(made().files);
  assert.ok((await (await some.get('hello')).json()).engine.capabilities.includes('calendar_files'));
  assert.deepEqual(await (await some.get('calendars')).json(), { kind: 'hub.calendars', keyring: false, reader: true, pick: true, sources: [] });
});

test('the events of each file come from the engine, and a refusal stays with its file', async () => {
  const { files } = made({ picks: [file('a.ics', 'GOOD'), file('b.ics', 'BAD'), file('c.ics', 'x', { perm: 'prompt' })] });
  const w = hub(files, ({ text }) =>
    text === 'GOOD'
      ? { text: '{"blocks":{"entries":[{"key":"k","date":"2026-03-02"}]},"report":{"messages":["event 2: left out"]}}', code: null }
      : { text: '{"code":"invalid_argument","message":"text: no calendar"}', code: 'invalid_argument' },
  );
  for (const name of ['A', 'B', 'C']) assert.equal((await w.post({ name, pick: true, icon: 'general' })).status, 200);
  const doc = await (await w.get('calendar_events?from=2026-03-01&to=2026-03-07&tz=Europe%2FBerlin')).json();
  assert.deepEqual([doc.kind, doc.from, doc.to], ['hub.calendar_events', '2026-03-01', '2026-03-07']);
  assert.deepEqual(w.calls.at(0), ['time_read_ics', { text: 'GOOD', from: '2026-03-01', to: '2026-03-07', tz: 'Europe/Berlin' }]);
  const [a, b, c] = doc.sources;
  assert.deepEqual([a.ok, a.error, a.blocks.entries.length, a.report.messages.length, a.file_at], [true, null, 1, 1, new Date(WRITTEN).toISOString()]);
  assert.deepEqual([b.ok, b.error, b.blocks], [false, 'text: no calendar', null]);
  assert.deepEqual([c.access, c.blocks], [true, null]);
  assert.equal((await w.get('calendar_events?from=x&to=y')).status, 400);
  const refused = await w.post({ name: 'D', pick: true, icon: 'general' });
  assert.deepEqual([refused.status, (await refused.json()).error.code], [400, 'cancelled']);
});
