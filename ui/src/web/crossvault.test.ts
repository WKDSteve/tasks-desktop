// An entry made a task of another folder in the web variant (crossvault.ts): the cases of the hub's
// `crates/hub-testkit/tests/it/promote_across.rs`, each failing step against scripted sides, plus the route of the web
// hub (`promote_across`, `promote_targets`, `promote_allow`) and the other folders (other-folders.ts).

import { describe, expect, it } from 'vitest';
import type { CallResult } from 'appkit-web/lua-vm';
import { kindOf, promoteAcross, textWithLink, validEntryId, type SourceSide, type TargetSide } from './crossvault.ts';
import { createWebHub, promoteAcrossRequest, type AssetRead, type HubDeps, type OpsOutcome } from './hub.ts';
import { OtherFolders, otherFoldersFor, type FolderEngine } from './other-folders.ts';
import type { DirHandle, Recent } from './folder.ts';

const ID = '_list-support/20261203-130044-copy-paste';
const ETAG = 'sha256:entry';
const FILE = `_list-support/20261203-130044-copy-paste/20261203-130044-copy-paste.md`;
const SHOT = '_list-support/20261203-130044-copy-paste/assets/screenshots/s.png';

type Op = Record<string, unknown>;
type Script = Partial<Record<string, OpsOutcome | ((op: Op) => OpsOutcome)>>;

const done = (entry: Record<string, unknown>): OpsOutcome => ({ kind: 'done', text: JSON.stringify({ results: [{ ok: true, ...entry }] }) });
const refused = (code: string): OpsOutcome => ({ kind: 'refused', result: { code, text: JSON.stringify({ code, message: `refused: ${code}` }) } });

function entryDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    etag: ETAG,
    title: 'Copy paste',
    text: 'Some text',
    tags: ['tag1'],
    created: '2026-12-03T13:00:44Z',
    rank: 3,
    file: FILE,
    assets: ['assets/screenshots/s.png'],
    ...over,
  };
}

/** The folder read now: one entry, its files, a record of every write and dry run, failures by `op` (dry runs `dry:op`). */
function source(entry = entryDoc(), script: Script = {}) {
  const files = new Map<string, Uint8Array>([
    [FILE, new Uint8Array([1])],
    [SHOT, new Uint8Array([137, 80, 78, 71])],
  ]);
  const writes: Op[] = [];
  const side: SourceSide = {
    call: async (method, request): Promise<CallResult> => {
      expect(method).toBe('checklist');
      const params = (JSON.parse(request as string) as { params: { id: string; offset: number } }).params;
      expect(params.id).toBe('_list-support');
      // two pages: the entry on the second
      if (params.offset === 0) return { code: null, text: JSON.stringify({ items: [{ id: '_list-support/other' }], next_offset: 1 }) };
      return { code: null, text: JSON.stringify({ items: [entry] }) };
    },
    ops: async (request) => {
      const req = JSON.parse(request) as { dry_run?: boolean; ops: Op[] };
      const op = req.ops[0] as Op;
      const key = `${req.dry_run ? 'dry:' : ''}${String(op['op'])}`;
      writes.push({ ...op, ...(req.dry_run ? { dry_run: true } : {}) });
      const scripted = script[key];
      if (scripted) return typeof scripted === 'function' ? scripted(op) : scripted;
      if (key === 'entry_delete') {
        files.delete(FILE);
        files.delete(SHOT);
      }
      return done({ changed_ids: req.dry_run ? [] : [ID] });
    },
    read: async (path, maxBytes, head): Promise<AssetRead> => {
      const bytes = files.get(path);
      if (!bytes) return 'missing';
      if (!head && bytes.byteLength > maxBytes) return 'too_large';
      return { bytes: head ? bytes.slice(0, maxBytes) : bytes };
    },
  };
  return { side, writes, files };
}

/** The other folder: the task it makes is `ALL/copy-paste`, each write moves its version on. */
function target(script: Script = {}) {
  const writes: Op[] = [];
  const uploads: Array<{ names: string[]; bytes: number[]; dir: unknown }> = [];
  let version = 0;
  const answer = (dry: boolean, op: Op): OpsOutcome => {
    const key = `${dry ? 'dry:' : ''}${String(op['op'])}`;
    const scripted = script[key];
    if (scripted) return typeof scripted === 'function' ? scripted(op) : scripted;
    // a dry run makes nothing: no version
    if (dry) return done({});
    version += 1;
    return done({ id: op['op'] === 'new' ? 'ALL/copy-paste' : op['id'], etag_after: `sha256:t${version}` });
  };
  const side: TargetSide = {
    ops: async (request) => {
      const req = JSON.parse(request) as { dry_run?: boolean; ops: Op[] };
      const op = req.ops[0] as Op;
      writes.push({ ...op, ...(req.dry_run ? { dry_run: true } : {}) });
      return answer(req.dry_run === true, op);
    },
    upload: async (files, request) => {
      const req = JSON.parse(request) as { ops: Op[]; upload_dir?: unknown };
      const op = req.ops[0] as Op;
      writes.push(op);
      uploads.push({ names: [...files.keys()], bytes: [...(files.values().next().value ?? [])], dir: req.upload_dir });
      expect(files.has(String(op['upload']))).toBe(true);
      return answer(false, op);
    },
  };
  return { side, writes, uploads };
}

const REQ = { id: ID, ifMatch: ETAG, vault: 'werkzeug-vault', area: 'ALL' };
const TODAY = '2026-12-19';
const names = (writes: Op[]) => writes.map((w) => `${w['dry_run'] ? 'dry:' : ''}${String(w['op'])}`);

describe('the plain rules (crossvault.rs)', () => {
  it('an entry id is a list and a slug', () => {
    expect(validEntryId('_list-templist/20261202-140434-a-b')).toBe(true);
    for (const bad of ['', '_list-/a', '_list-x/', 'list-x/a', '_list-x/a/b', '_list-x/../a', '_list-X/a', '_list-x/a b', 'ALL/a', '_list--x/a', '_list-x-/a', '_list-x/-a']) {
      expect(validEntryId(bad), bad).toBe(false);
    }
  });

  it('an attachment keeps the folder of its kind', () => {
    expect(kindOf('assets/a.png')).toEqual({ kind: null, name: 'a.png' });
    expect(kindOf('assets/screenshots/s.png')).toEqual({ kind: 'screenshot', name: 's.png' });
    expect(kindOf('assets/boards/b.json')).toEqual({ kind: 'board', name: 'b.json' });
    expect(kindOf('assets/other/x.png')).toBeUndefined();
    expect(kindOf('assets/images/deep/x.png')).toBeUndefined();
    expect(kindOf('notes.md')).toBeUndefined();
  });

  it('the text ends with the id of the task', () => {
    expect(textWithLink('', 'tasks', 'a/b')).toBe('→ `tasks:a/b`');
    expect(textWithLink('Line\n\n', 'tasks', 'a/b')).toBe('Line\n\n→ `tasks:a/b`');
  });
});

describe('an entry made a task of another folder', () => {
  it('makes the task in the other folder with the files, and the entry stays, done, with its id', async () => {
    const s = source();
    const t = target();
    const came = await promoteAcross(s.side, t.side, REQ, TODAY);
    expect(came).toEqual({ kind: 'done', task: 'ALL/copy-paste', moved: 1 });
    // everything that can be told is told before the first write
    expect(names(t.writes)).toEqual(['dry:new', 'new', 'attach']);
    expect(names(s.writes)).toEqual(['dry:entry_delete', 'entry_delete', 'entry_add']);
    expect(t.writes[1]).toEqual({ op: 'new', area: 'ALL', title: 'Copy paste', fields: { tags: ['tag1'] }, body: 'Some text' });
    expect(t.writes[2]).toMatchObject({ op: 'attach', id: 'ALL/copy-paste', from: 'upload', name: 's.png', exact: true, kind: 'screenshot' });
    expect(t.uploads).toEqual([{ names: [t.writes[2]!['upload']], bytes: [137, 80, 78, 71], dir: '/home/web/upload' }]);
    expect(s.writes[2]).toEqual({
      op: 'entry_add',
      list: '_list-support',
      id: ID,
      title: 'Copy paste',
      tags: ['tag1'],
      body: 'Some text\n\n→ `werkzeug-vault:ALL/copy-paste`',
      fields: { done: TODAY, created: '2026-12-03T13:00:44Z', rank: 3 },
    });
  });

  it('leaves an entry alone that changed since it was shown', async () => {
    const s = source(entryDoc({ etag: 'sha256:newer' }));
    const t = target();
    expect(await promoteAcross(s.side, t.side, REQ, TODAY)).toMatchObject({ kind: 'nothing', code: 'conflict' });
    expect(t.writes).toEqual([]);
    expect(s.writes).toEqual([]);
  });

  it('says not_found for an entry that is not in its list', async () => {
    const s = source(entryDoc({ id: '_list-support/else' }));
    expect(await promoteAcross(s.side, target().side, REQ, TODAY)).toMatchObject({ kind: 'nothing', code: 'not_found' });
  });

  it('writes nothing for an area the other folder does not have (the dry run of new refuses)', async () => {
    const t = target({ 'dry:new': refused('invalid_argument') });
    const s = source();
    expect(await promoteAcross(s.side, t.side, REQ, TODAY)).toMatchObject({ kind: 'nothing', code: 'invalid_argument' });
    expect(names(t.writes)).toEqual(['dry:new']);
    expect(s.writes).toEqual([]);
  });

  it('writes nothing when the dry run of the delete refuses', async () => {
    const s = source(entryDoc(), { 'dry:entry_delete': refused('conflict') });
    const t = target();
    expect(await promoteAcross(s.side, t.side, REQ, TODAY)).toMatchObject({ kind: 'nothing', code: 'conflict' });
    expect(names(t.writes)).toEqual(['dry:new']);
  });

  it('writes nothing for an attachment the other folder cannot take where it lies', async () => {
    for (const assets of [['assets/other/x.png'], ['assets/images/deep/x.png'], ['../x.png']]) {
      const t = target();
      expect(await promoteAcross(source(entryDoc({ assets })).side, t.side, REQ, TODAY)).toMatchObject({ kind: 'nothing', code: 'not_movable' });
      expect(t.writes).toEqual([]);
    }
  });

  it('writes nothing for more attachments than one request moves, or a file of the entry that is no plain path', async () => {
    expect(await promoteAcross(source(entryDoc({ assets_truncated: true })).side, target().side, REQ, TODAY)).toMatchObject({ code: 'not_movable' });
    expect(await promoteAcross(source(entryDoc({ file: '../x.md' })).side, target().side, REQ, TODAY)).toMatchObject({ code: 'not_movable' });
  });

  it('writes nothing for an attachment that is not there', async () => {
    const s = source();
    s.files.delete(SHOT);
    const t = target();
    expect(await promoteAcross(s.side, t.side, REQ, TODAY)).toMatchObject({ kind: 'nothing', code: 'not_movable' });
    expect(t.writes).toEqual([]);
  });

  it('writes nothing when the task cannot be made', async () => {
    const t = target({ new: { kind: 'failed', code: 'io', message: 'disk full' } });
    const s = source();
    expect(await promoteAcross(s.side, t.side, REQ, TODAY)).toEqual({ kind: 'nothing', code: 'io', message: 'disk full' });
    expect(names(s.writes)).toEqual(['dry:entry_delete']);
  });

  it('takes the task back when a file cannot be attached, and the entry keeps its files', async () => {
    const t = target({ attach: refused('exists') });
    const s = source();
    const came = await promoteAcross(s.side, t.side, REQ, TODAY);
    expect(came).toMatchObject({ kind: 'nothing', code: 'exists' });
    expect((came as { message: string }).message).toContain('taken back');
    expect(t.writes.at(-1)).toEqual({ op: 'task_delete', id: 'ALL/copy-paste', if_match: 'sha256:t1' });
    expect(names(s.writes)).toEqual(['dry:entry_delete']);
    expect(s.files.has(SHOT)).toBe(true);
  });

  it('takes the task back when a file cannot be read on its way', async () => {
    const s = source();
    const real = s.side.read;
    s.side.read = async (path, max, head) => (head ? real(path, max, head) : 'missing');
    const t = target();
    expect(await promoteAcross(s.side, t.side, REQ, TODAY)).toMatchObject({ kind: 'nothing', code: 'io' });
    expect(names(t.writes)).toEqual(['dry:new', 'new', 'task_delete']);
  });

  it('lets the task stand when it cannot be taken back, and says so', async () => {
    const t = target({ attach: refused('exists'), task_delete: refused('conflict') });
    const came = await promoteAcross(source().side, t.side, REQ, TODAY);
    expect(came).toMatchObject({ kind: 'partly', task: 'ALL/copy-paste', step: 'attach', entryGone: false });
    expect((came as { message: string }).message).toContain('taking the task back failed');
  });

  it('takes the task back on the version the last attach left when the entry cannot be deleted', async () => {
    const s = source(entryDoc(), { entry_delete: refused('conflict') });
    const t = target();
    expect(await promoteAcross(s.side, t.side, REQ, TODAY)).toMatchObject({ kind: 'nothing', code: 'conflict' });
    expect(t.writes.at(-1)).toEqual({ op: 'task_delete', id: 'ALL/copy-paste', if_match: 'sha256:t2' });
    expect(names(s.writes)).toEqual(['dry:entry_delete', 'entry_delete']);
  });

  it('lets the task with the only copy stand when the delete of the entry stops half way', async () => {
    const s = source(entryDoc(), {
      entry_delete: () => {
        s.files.delete(SHOT);
        return { kind: 'failed', code: 'io', message: 'the text could not be removed' };
      },
    });
    const t = target();
    const came = await promoteAcross(s.side, t.side, REQ, TODAY);
    expect(came).toMatchObject({ kind: 'partly', task: 'ALL/copy-paste', step: 'entry_delete', entryGone: false });
    expect(names(t.writes)).not.toContain('task_delete');
  });

  it('says the entry is gone and the task holds it when it cannot be made again', async () => {
    const s = source(entryDoc(), { entry_add: refused('invalid_argument') });
    expect(await promoteAcross(s.side, target().side, REQ, TODAY)).toMatchObject({
      kind: 'partly',
      task: 'ALL/copy-paste',
      step: 'entry_add',
      entryGone: true,
    });
  });

  it('makes a task without a body, tags or files from an entry without them', async () => {
    const s = source(entryDoc({ text: '  ', tags: [], assets: undefined, rank: undefined, created: '' }));
    const t = target();
    expect(await promoteAcross(s.side, t.side, REQ, TODAY)).toEqual({ kind: 'done', task: 'ALL/copy-paste', moved: 0 });
    expect(t.writes[1]).toEqual({ op: 'new', area: 'ALL', title: 'Copy paste', fields: {} });
    expect(s.writes[2]).toMatchObject({ body: '→ `werkzeug-vault:ALL/copy-paste`', fields: { done: TODAY } });
  });
});

/** A stored folder whose permission the test sets. */
function folder(id: string, name: string): Recent & { access: string } {
  return { id, name, handle: { kind: 'directory', name } as unknown as DirHandle, lastUsed: 0, access: 'granted' };
}

function folders(list: Array<Recent & { access: string }>, areasOf: Record<string, string[] | Error> = {}) {
  const opened: string[] = [];
  const closed: string[] = [];
  const granted: string[] = [];
  const t = target();
  const others = new OtherFolders({
    recent: { list: async () => list },
    active: 'here',
    permissionOf: async (handle) => (list.find((f) => f.handle === handle)?.access ?? 'gone') as never,
    grantAccess: async (handle) => {
      const f = list.find((x) => x.handle === handle) as { access: string; name: string };
      granted.push(f.name);
      f.access = 'granted';
      return 'granted';
    },
    open: async (handle): Promise<FolderEngine> => {
      const name = (handle as unknown as { name: string }).name;
      opened.push(name);
      const areas = areasOf[name] ?? ['ALL'];
      if (areas instanceof Error) throw areas;
      return {
        call: async (method) => {
          expect(method).toBe('areas');
          return { code: null, text: JSON.stringify({ areas: areas.map((a) => ({ name: a })) }) };
        },
        ops: t.side.ops,
        upload: t.side.upload,
        close: () => void closed.push(name),
      };
    },
  });
  return { others, opened, closed, granted, t };
}

describe('the other folders of the web variant', () => {
  it('names the areas of each other folder, not the one read now, and why one has none', async () => {
    const list = [folder('here', 'tasks-vault'), folder('id-a', 'werkzeug-vault'), folder('id-b', 'tricentis-vault'), folder('id-c', 'alt'), folder('id-d', 'kaputt')];
    list[2]!.access = 'prompt';
    list[3]!.access = 'gone';
    const f = folders(list, { 'werkzeug-vault': ['ALL', 'tools'], kaputt: new Error('no areas below it') });
    expect(await f.others.targets()).toEqual({
      vaults: [
        { name: 'id-a', label: 'werkzeug-vault', areas: ['ALL', 'tools'] },
        { name: 'id-b', label: 'tricentis-vault', access: 'prompt' },
        { name: 'id-c', label: 'alt', error: 'the folder is gone' },
        { name: 'id-d', label: 'kaputt', error: 'no areas below it' },
      ],
    });
    // one engine per folder read, each closed again; nothing of a folder without access is read
    expect(f.opened).toEqual(['werkzeug-vault', 'kaputt']);
    expect(f.closed).toEqual(['werkzeug-vault']);
    // the areas are kept: a second look reads only what failed
    await f.others.targets();
    expect(f.opened).toEqual(['werkzeug-vault', 'kaputt', 'kaputt']);
  });

  it('asks the browser for a folder that wants to be asked, and for no other', async () => {
    const list = [folder('here', 'tasks-vault'), folder('id-b', 'tricentis-vault')];
    list[1]!.access = 'prompt';
    const f = folders(list);
    expect(await f.others.allow('id-b')).toBe('granted');
    expect(f.granted).toEqual(['tricentis-vault']);
    expect(await f.others.allow('id-b')).toBe('granted');
    expect(f.granted).toEqual(['tricentis-vault']);
    expect(await f.others.allow('here')).toBe('gone');
    expect(await f.others.allow('nope')).toBe('gone');
  });

  it('makes the task in a folder read fresh for it, links it by the folder name, and closes the engine', async () => {
    const f = folders([folder('here', 'tasks-vault'), folder('id-a', 'werkzeug-vault')]);
    const s = source();
    const came = await f.others.promote({ ...REQ, vault: 'id-a' }, s.side, TODAY);
    expect(came).toEqual({ kind: 'done', task: 'ALL/copy-paste', moved: 1, label: 'werkzeug-vault' });
    expect(s.writes.at(-1)?.['body']).toBe('Some text\n\n→ `werkzeug-vault:ALL/copy-paste`');
    expect(f.closed).toEqual(['werkzeug-vault']);
  });

  it('refuses the folder read now, an unknown one, and one without access, before any engine', async () => {
    const list = [folder('here', 'tasks-vault'), folder('id-b', 'tricentis-vault')];
    list[1]!.access = 'prompt';
    const f = folders(list);
    expect(await f.others.promote({ ...REQ, vault: 'here' }, source().side, TODAY)).toEqual({ kind: 'unknown_vault' });
    expect(await f.others.promote({ ...REQ, vault: 'x' }, source().side, TODAY)).toEqual({ kind: 'unknown_vault' });
    expect(await f.others.promote({ ...REQ, vault: 'id-b' }, source().side, TODAY)).toMatchObject({ kind: 'unavailable' });
    expect(f.opened).toEqual([]);
  });

  it('offers no other folder where the folder was read through an input (Firefox, Safari)', () => {
    const deps = { recent: { list: async () => [] }, active: null, open: async () => ({}) as FolderEngine };
    expect(otherFoldersFor(true, deps)).toBeUndefined();
    expect(otherFoldersFor(false, deps)).toBeInstanceOf(OtherFolders);
  });

  it('closes the engine when the flow fails', async () => {
    const f = folders([folder('here', 'tasks-vault'), folder('id-a', 'werkzeug-vault')]);
    const s = source(entryDoc({ etag: 'sha256:newer' }));
    expect(await f.others.promote({ ...REQ, vault: 'id-a' }, s.side, TODAY)).toMatchObject({ kind: 'nothing', code: 'conflict' });
    expect(f.closed).toEqual(['werkzeug-vault']);
  });
});

describe('the routes of the web hub', () => {
  const body = (over: Record<string, unknown> = {}) => JSON.stringify({ id: ID, if_match: ETAG, vault: 'id-a', area: 'ALL', ...over });

  it('judges the request as the hub does', () => {
    expect(promoteAcrossRequest(body())).toEqual({ ok: true, id: ID, ifMatch: ETAG, vault: 'id-a', area: 'ALL' });
    expect(promoteAcrossRequest('[]')).toMatchObject({ ok: false, code: 'bad_request' });
    expect(promoteAcrossRequest(body({ more: 1 }))).toMatchObject({ ok: false, code: 'bad_request' });
    expect(promoteAcrossRequest(JSON.stringify({ id: ID, if_match: ETAG, vault: 'id-a' }))).toMatchObject({ ok: false, code: 'bad_request' });
    expect(promoteAcrossRequest(body({ vault: 'v'.repeat(129) }))).toMatchObject({ ok: false, code: 'bad_request' });
    expect(promoteAcrossRequest(body({ id: 'ALL/a' }))).toMatchObject({ ok: false, code: 'bad_id' });
    expect(promoteAcrossRequest(body({ area: '_list-x' }))).toMatchObject({ ok: false, code: 'bad_request' });
    expect(promoteAcrossRequest(body({ area: 'a/b' }))).toMatchObject({ ok: false, code: 'bad_request' });
  });

  function hub(others?: HubDeps['otherVaults']) {
    const s = source();
    let resyncs = 0;
    const web = createWebHub({
      call: s.side.call,
      ops: s.side.ops,
      asset: s.side.read,
      version: '0',
      build: null,
      pinned: { engine: null, lib: null },
      otherVaults: others,
      today: () => TODAY,
    });
    const post = (name: string, text: string) => web.fetch(`/api/tasks/${name}`, { method: 'POST', body: text });
    const countResyncs = async () => {
      const reader = (await web.fetch('/api/tasks/events')).body!.getReader();
      void (async () => {
        const dec = new TextDecoder();
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) return;
          if (dec.decode(value).includes('resync')) resyncs += 1;
        }
      })();
    };
    return { web, post, s, countResyncs, resyncs: () => resyncs };
  }

  it('has no such routes without other folders (a folder read only, Firefox, Safari)', async () => {
    const h = hub();
    expect((await h.web.fetch('/api/tasks/promote_targets')).status).toBe(404);
    expect((await h.post('promote_across', body())).status).toBe(404);
    expect((await h.post('promote_allow', JSON.stringify({ vault: 'id-a' }))).status).toBe(404);
  });

  it('answers as the hub: the task made with the name of the folder, or the code of why not', async () => {
    const f = folders([folder('here', 'tasks-vault'), folder('id-a', 'werkzeug-vault')]);
    const h = hub(f.others);
    await h.countResyncs();
    expect(await (await h.web.fetch('/api/tasks/promote_targets')).json()).toEqual({ vaults: [{ name: 'id-a', label: 'werkzeug-vault', areas: ['ALL'] }] });
    expect((await h.web.fetch('/api/tasks/promote_targets?x=1')).status).toBe(400);

    const ok = await h.post('promote_across', body());
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ task: 'ALL/copy-paste', moved: 1, vault: 'werkzeug-vault' });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.resyncs()).toBe(1);

    expect((await h.post('promote_across', body({ vault: 'here' }))).status).toBe(400);
    expect((await h.post('promote_across', body({ id: 'ALL/x' }))).status).toBe(400);
    // the entry is done now, its version moved on: a conflict
    const again = await h.post('promote_across', body({ if_match: 'sha256:old' }));
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { code: 'conflict' } });
    expect(await (await h.post('promote_allow', JSON.stringify({ vault: 'id-a' }))).json()).toEqual({ access: 'granted' });
    expect((await h.post('promote_allow', JSON.stringify({ vault: 'id-a', x: 1 }))).status).toBe(400);
  });

  it('tells a task made before a later step failed as partly_done, with the task, the step and the folder', async () => {
    const f = folders([folder('here', 'tasks-vault'), folder('id-a', 'werkzeug-vault')]);
    const h = hub({
      targets: () => f.others.targets(),
      allow: (n) => f.others.allow(n),
      promote: async () => ({ kind: 'partly', task: 'ALL/x', step: 'entry_add', message: 'no', entryGone: true, label: 'werkzeug-vault' }),
    });
    const r = await h.post('promote_across', body());
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({
      error: { code: 'partly_done', message: 'no', task: 'ALL/x', vault: 'werkzeug-vault', step: 'entry_add', entry_gone: true },
    });
  });

  it('maps a failure that wrote nothing to the status of the hub', async () => {
    const cases: Array<[string, number]> = [['not_found', 404], ['exists', 409], ['invalid_argument', 400], ['not_movable', 422], ['engine_unavailable', 503], ['io', 502]];
    for (const [code, status] of cases) {
      const h = hub({ targets: async () => ({ vaults: [] }), allow: async () => 'granted', promote: async () => ({ kind: 'nothing', code, message: code }) });
      expect((await h.post('promote_across', body())).status, code).toBe(status);
    }
    const h = hub({ targets: async () => ({ vaults: [] }), allow: async () => 'granted', promote: async () => ({ kind: 'unavailable', message: 'x' }) });
    expect((await h.post('promote_across', body())).status).toBe(503);
  });
});
