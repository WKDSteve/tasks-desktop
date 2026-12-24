// An entry of a checklist made a task of an area of ANOTHER folder, in the web variant ("Make it a task", tab "Lists"):
// the page's counterpart of `crates/tasks-hub/src/crossvault.rs`, step for step.
//
// The engine's `entry_promote` works inside one vault. Across two folders the page strings together what the engine of
// each folder does on its own (the page reads and writes no task file itself, every write goes through the engine and the
// write-back of its folder):
//
// 1. the entry is read from the folder that is read now (`checklist`), on the version the page saw (`if_match`);
// 2. everything that can be told before a write is told: the attachments are plain files in a folder the target's
//    `attach` knows (`assets/`, `assets/<kind folder>/`), at most a page of them, and each is there; a dry run of `new`
//    in the target and of `entry_delete` in the folder read now;
// 3. `new` in the target: the task with the entry's title, text and tags;
// 4. each attachment is read from the folder and handed to the target's engine (its upload folder) and attached to the
//    new task (`attach`, `from: upload`, under its own name and in the folder of its kind);
// 5. the entry is deleted (with its attachments, which the target has now) and made again under its own id, done today,
//    its text followed by the id of the task in the other folder (`<vault>:<area>/<slug>`).
//
// Not all-or-nothing, as in the hub: when 4 or the delete of 5 fails, the task made in 3 is taken back (`task_delete` on
// the version the last write left) and nothing stands; when that fails too, the task stands and the failure says so
// (`partly`). After a failed delete the task is taken back only when the entry still has its text and every attachment;
// should 5 fail between its two writes, the entry is gone while the task holds all of it (`entryGone`).

import type { CallResult } from 'appkit-web/lua-vm';
import { plainRelative, type AssetRead, type OpsOutcome } from './hub.ts';
import { WEB_UPLOAD_MAX_BYTES } from './uploads.ts';
import { UPLOAD_DIR } from './vault-files.ts';

/** The folders below `assets/` the target's `attach` puts a file of a kind into (`KIND_DIRS` of the hub). */
const KIND_DIRS: ReadonlyArray<readonly [string, string]> = [
  ['videos', 'video'],
  ['images', 'image'],
  ['screenshots', 'screenshot'],
  ['audio', 'audio'],
  ['boards', 'board'],
  ['transcripts', 'transcript'],
];

/** The most pages of a list read to find the entry asked for, and the entries of a page (`MAX_PAGES`, `LIST_PAGE`). */
const MAX_PAGES = 100;
const LIST_PAGE = 100;

/** The folder read now: its engine, its write path and its files. */
export interface SourceSide {
  /** One method of the engine (`deps.call` of the hub: `{ params }` in, the engine's document out). */
  call(method: string, request: string | null): Promise<CallResult>;
  /** A request of `ops` through the engine into the folder (`VaultSession.ops`). */
  ops(request: string): Promise<OpsOutcome>;
  /** A file of the folder, relative to the vault (`VaultSession.asset`); `head`: only whether it is there. */
  read(path: string, maxBytes: number, head?: boolean): Promise<AssetRead>;
}

/** The other folder: its engine's write path, with and without files for its upload folder. */
export interface TargetSide {
  ops(request: string): Promise<OpsOutcome>;
  upload(files: Map<string, Uint8Array>, request: string): Promise<OpsOutcome>;
}

/** What the page asks: the entry (on the version it saw), the other folder (its name in the link) and the area. */
export interface PromoteRequest {
  id: string;
  ifMatch: string;
  /** The name the task is known by from this folder: `<vault>:<area>/<slug>` in the entry's text. */
  vault: string;
  area: string;
}

export type Failure =
  /** Nothing was written; `code` is the engine's or this module's (`not_movable`, `protocol`, `io`). */
  | { kind: 'nothing'; code: string; message: string }
  /** The task was made in the other folder, then `step` failed: what was done stands. */
  | { kind: 'partly'; task: string; step: string; message: string; entryGone: boolean };

export type Promoted = { kind: 'done'; task: string; moved: number } | Failure;

const nothing = (code: string, message: string): Failure => ({ kind: 'nothing', code, message });

/** An entry of a checklist id: `_list-<list>/<slug>`, both plain (`valid_entry_id` of the hub). */
export function validEntryId(id: string): boolean {
  const plain = (s: string) => s.length > 0 && s.length <= 128 && /^[a-z0-9-]+$/.test(s) && !s.startsWith('-') && !s.endsWith('-');
  const parts = id.split('/');
  if (parts.length !== 2) return false;
  const [list = '', slug = ''] = parts;
  return list.startsWith('_list-') && plain(list.slice('_list-'.length)) && plain(slug);
}

/**
 * Where the attachment `rel` (`assets/...` as the engine lists it) goes: its kind (`null`: the folder `assets/` itself)
 * and its name; `undefined` when the target's `attach` cannot take it where it is (a folder of no kind, a deeper path).
 */
export function kindOf(rel: string): { kind: string | null; name: string } | undefined {
  if (!rel.startsWith('assets/')) return undefined;
  const rest = rel.slice('assets/'.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return { kind: null, name: rest };
  const dir = rest.slice(0, slash);
  const name = rest.slice(slash + 1);
  if (name.includes('/')) return undefined;
  const found = KIND_DIRS.find(([d]) => d === dir);
  return found ? { kind: found[1], name } : undefined;
}

/** The text of the entry as it stays: its own, then the id of its task in the other folder (`text_with_link`). */
export function textWithLink(text: string, vault: string, task: string): string {
  const link = `→ \`${vault}:${task}\``;
  return text.trim() === '' ? link : `${text.trimEnd()}\n\n${link}`;
}

type Entry = Record<string, unknown>;
type Written = { ok: true; entry: Entry } | { ok: false; code: string; message: string };

/** The one result of a request of one operation (`one_result` of the hub). */
function oneResult(text: string): Written {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { ok: false, code: 'protocol', message: "the engine's answer is not JSON" };
  }
  const entry = (doc as { results?: unknown[] } | null)?.results?.[0];
  if (typeof entry !== 'object' || entry === null) return { ok: false, code: 'protocol', message: "the engine's answer holds no result" };
  const result = entry as Entry;
  const error = result['error'] as { code?: unknown; message?: unknown } | undefined;
  if (error) {
    return {
      ok: false,
      code: typeof error.code === 'string' ? error.code : 'failed',
      message: typeof error.message === 'string' ? error.message : 'the write failed',
    };
  }
  if (result['outcome'] === 'failed' || result['ok'] === false) return { ok: false, code: 'failed', message: 'the write failed' };
  return { ok: true, entry: result };
}

/** How a request of `ops` ended, as one result: the engine's refusal and a write-back that failed are failures. */
function written(outcome: OpsOutcome): Written {
  switch (outcome.kind) {
    case 'done':
      return oneResult(outcome.text);
    case 'refused': {
      let message = 'the engine refused the request';
      try {
        const doc = JSON.parse(outcome.result.text) as { message?: unknown; error?: { message?: unknown } };
        const told = doc.error?.message ?? doc.message;
        if (typeof told === 'string') message = told;
      } catch {
        // the code alone
      }
      return { ok: false, code: outcome.result.code ?? 'failed', message };
    }
    case 'conflict':
      return { ok: false, code: 'conflict', message: outcome.message };
    case 'failed':
      return { ok: false, code: outcome.code, message: outcome.message };
  }
}

/** One write (or its dry run) of one operation through `side`; a throw of the write path is a failure too. */
async function write(side: Pick<TargetSide, 'ops'>, op: Entry, dry: boolean): Promise<Written> {
  const request: Entry = { schema: 1, ops: [op] };
  if (dry) request['dry_run'] = true;
  try {
    return written(await side.ops(JSON.stringify(request)));
  } catch (error) {
    return { ok: false, code: 'engine_failed', message: String(error) };
  }
}

/** The entry `id` of the folder read now, from the pages of its list. */
async function readEntry(source: SourceSide, id: string): Promise<Entry | Failure> {
  const list = id.split('/')[0] ?? id;
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let result: CallResult;
    try {
      result = await source.call('checklist', JSON.stringify({ params: { id: list, state: 'all', limit: LIST_PAGE, offset } }));
    } catch (error) {
      return nothing('engine_failed', String(error));
    }
    let doc: { items?: Entry[]; next_offset?: unknown; message?: unknown };
    try {
      doc = JSON.parse(result.text) as typeof doc;
    } catch {
      return nothing('protocol', "the engine's answer is not JSON");
    }
    if (result.code !== null) return nothing(result.code, typeof doc.message === 'string' ? doc.message : 'the list could not be read');
    const found = Array.isArray(doc.items) ? doc.items.find((e) => e['id'] === id) : undefined;
    if (found) return found;
    const next = doc.next_offset;
    if (typeof next === 'number' && next > offset) offset = next;
    else break;
  }
  return nothing('not_found', 'the entry is not in its list');
}

/** An attachment of the entry as it goes: its path in the folder, its name and the kind of its folder. */
interface Attachment {
  path: string;
  name: string;
  kind: string | null;
}

const isFailure = (value: unknown): value is Failure =>
  typeof value === 'object' && value !== null && ((value as Failure).kind === 'nothing' || (value as Failure).kind === 'partly');

/** Whether a file of the folder is there (its first byte read). */
async function present(source: SourceSide, path: string): Promise<boolean> {
  try {
    return typeof (await source.read(path, 1, true)) === 'object';
  } catch {
    return false;
  }
}

/** The attachments of `entry`, checked: each a plain file of the entry's own folder that is there. */
async function attachments(source: SourceSide, entry: Entry): Promise<Attachment[] | Failure> {
  if (entry['assets_truncated'] === true) return nothing('not_movable', 'the entry has more attachments than one request moves');
  const list = entry['assets'];
  if (!Array.isArray(list)) return [];
  const file = typeof entry['file'] === 'string' ? entry['file'] : '';
  if (!plainRelative(file)) return nothing('not_movable', 'the file of the entry is not a plain path');
  const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
  const out: Attachment[] = [];
  for (const item of list) {
    const rel = typeof item === 'string' ? item : '';
    const where = plainRelative(rel) ? kindOf(rel) : undefined;
    if (!where) return nothing('not_movable', `the attachment ${rel} lies where the other vault cannot take it`);
    const path = folder === '' ? rel : `${folder}/${rel}`;
    if (!(await present(source, path))) return nothing('not_movable', `the attachment ${rel} is no plain file of the entry`);
    out.push({ path, name: where.name, kind: where.kind });
  }
  return out;
}

/** Whether the entry still has its text and every attachment, after a delete of it failed. */
async function untouched(source: SourceSide, entry: Entry, files: Attachment[]): Promise<boolean> {
  const text = typeof entry['file'] === 'string' ? entry['file'] : '';
  if (!plainRelative(text) || !(await present(source, text))) return false;
  for (const f of files) if (!(await present(source, f.path))) return false;
  return true;
}

let uploads = 0;
/** A name in the target's upload folder no other upload of this page has (a plain name, nothing of the entry in it). */
const uploadName = (): string => `across-${Date.now().toString(36)}-${++uploads}`;

/**
 * `step` failed after the task `task` was made: the task is taken back (`task_delete` on `version`). Taken back, nothing
 * stands and the failure is the step's own; else the task stands and the failure says so.
 */
async function takeBack(
  target: TargetSide,
  task: string,
  version: string | null,
  step: string,
  code: string,
  message: string,
): Promise<Failure> {
  let why = 'the engine named no version of the task';
  if (version !== null) {
    const back = await write(target, { op: 'task_delete', id: task, if_match: version }, false);
    if (back.ok) return nothing(code, `${message} (the task made in the other vault was taken back)`);
    why = back.message;
  }
  return { kind: 'partly', task, step, message: `${message}; taking the task back failed: ${why}`, entryGone: false };
}

/**
 * Make the entry `req.id` of the folder read now a task of `req.area` in the other folder (see the top of the file).
 * `today` is the day the entry is done (`YYYY-MM-DD`).
 */
export async function promoteAcross(source: SourceSide, target: TargetSide, req: PromoteRequest, today: string): Promise<Promoted> {
  // 1: the entry, on the version the page saw
  const entry = await readEntry(source, req.id);
  if (isFailure(entry)) return entry;
  if (entry['etag'] !== req.ifMatch) return nothing('conflict', 'the entry changed since it was shown');

  // 2: what can be told before a write
  const files = await attachments(source, entry);
  if (isFailure(files)) return files;
  const title = typeof entry['title'] === 'string' ? entry['title'] : '';
  const text = typeof entry['text'] === 'string' ? entry['text'] : '';
  const tags = Array.isArray(entry['tags']) ? entry['tags'] : [];
  const newOp: Entry = { op: 'new', area: req.area, title, fields: tags.length > 0 ? { tags } : {} };
  if (text.trim() !== '') newOp['body'] = text;
  const deleteOp: Entry = { op: 'entry_delete', id: req.id, if_match: req.ifMatch };
  const dryNew = await write(target, newOp, true);
  if (!dryNew.ok) return nothing(dryNew.code, dryNew.message);
  const dryDelete = await write(source, deleteOp, true);
  if (!dryDelete.ok) return nothing(dryDelete.code, dryDelete.message);

  // 3: the task
  const made = await write(target, newOp, false);
  if (!made.ok) return nothing(made.code, made.message);
  const task = made.entry['id'];
  if (typeof task !== 'string') return nothing('protocol', 'the engine named no task it made');
  // the version of the task as the last write left it: what `task_delete` takes it back on
  let version = typeof made.entry['etag_after'] === 'string' ? made.entry['etag_after'] : null;

  // 4: the attachments, one by one, each through the target's upload folder
  for (const file of files) {
    let bytes: Uint8Array;
    try {
      const read = await source.read(file.path, WEB_UPLOAD_MAX_BYTES);
      if (typeof read !== 'object') throw new Error(read === 'too_large' ? 'it is larger than the page takes' : 'it is gone');
      bytes = read.bytes;
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      return takeBack(target, task, version, 'attach', 'io', `the attachment ${file.name} could not be read: ${why}`);
    }
    const upload = uploadName();
    const op: Entry = { op: 'attach', id: task, from: 'upload', upload, name: file.name, exact: true };
    if (file.kind !== null) op['kind'] = file.kind;
    let attached: Written;
    try {
      attached = written(await target.upload(new Map([[upload, bytes]]), JSON.stringify({ schema: 1, ops: [op], upload_dir: UPLOAD_DIR })));
    } catch (error) {
      attached = { ok: false, code: 'engine_failed', message: String(error) };
    }
    if (!attached.ok) return takeBack(target, task, version, 'attach', attached.code, attached.message);
    if (typeof attached.entry['etag_after'] === 'string') version = attached.entry['etag_after'];
  }

  // 5: the entry: gone with its attachments, made again under its id, done, with the id of the task
  const deleted = await write(source, deleteOp, false);
  if (!deleted.ok) {
    // The entry may have lost files the task now holds the only copy of: taken back only when it still has them all.
    if (!(await untouched(source, entry, files))) {
      return {
        kind: 'partly',
        task,
        step: 'entry_delete',
        message: `${deleted.message}; the entry lost some of its files on the way, the task holds them all and stays`,
        entryGone: false,
      };
    }
    return takeBack(target, task, version, 'entry_delete', deleted.code, deleted.message);
  }
  const keep: Entry = { done: today };
  if (typeof entry['created'] === 'string' && entry['created'] !== '') keep['created'] = entry['created'];
  if (typeof entry['rank'] === 'number') keep['rank'] = entry['rank'];
  const list = req.id.split('/')[0] ?? '';
  const added = await write(
    source,
    { op: 'entry_add', list, id: req.id, title, tags, body: textWithLink(text, req.vault, task), fields: keep },
    false,
  );
  if (!added.ok) return { kind: 'partly', task, step: 'entry_add', message: added.message, entryGone: true };
  return { kind: 'done', task, moved: files.length };
}
