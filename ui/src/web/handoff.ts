// Requests of other pages of the same browser for the vault this page has open: casedesk-web (the casedesk page, also
// a single file opened from disk) makes a follow-up task of a case, names a file of the case in a task or a checklist
// entry, adds an entry, and asks which tasks carry the tag of its case. Two pages from disk reach each other only
// through the browser (a BroadcastChannel of the origin `file://`), never through a server.
//
// Every page from disk shares that origin, so a request says nothing about who sent it. Hence: a fixed, small set of
// requests (`judge`), checked field by field; nothing is read before the person allowed it once in this page, and
// nothing is written before the person said yes to that very change, shown in words. The engine writes as for the
// page itself (the hub's `ops`: its locks, its check of the version read, its index).

import type { TimeImportReport } from '../lib/contract';
import { BLOCKS_SCHEMA, MAX_BLOCKS_BYTES, TIME_REASONS } from '../lib/timeEntries';

/** The channel both pages use. */
export const HANDOFF_CHANNEL = 'tasks-web.handoff';
/** The version of the messages. */
export const HANDOFF_SCHEMA = 'tasks-handoff/1';

/** What the page needs of a BroadcastChannel. */
export interface ChannelLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void;
}

export type Op =
  | { op: 'new'; area: string; title: string; fields: { kind: 'task'; tags?: string[]; actor?: string }; body?: string }
  | { op: 'append_note'; id: string; text: string; if_match?: string }
  | { op: 'entry_add'; list: string; title: string; tags?: string[]; body?: string }
  | { op: 'entry_set'; id: string; body: string; if_match?: string }
  | { op: 'time_import'; area: string; doc: BlocksDoc };

/** One entry of a `time-blocks/1` document as this page takes it from another page. */
export interface BlockEntry {
  date: string;
  start?: string;
  end?: string;
  all_day?: boolean;
  type: string;
  reason?: string;
  title?: string;
  tags?: string[];
  note?: string;
  source?: string;
  key: string;
  certainty?: string;
}

/** A `time-blocks/1` document (tasks.nvim `docs/ENGINE.md`, *The exchange document*) as this page takes it. */
export interface BlocksDoc {
  schema: typeof BLOCKS_SCHEMA;
  source: string;
  tz?: string;
  days?: string[];
  entries: BlockEntry[];
}

export type Request =
  | { type: 'hello' }
  | { type: 'read'; what: 'case_tasks'; tag: string }
  | { type: 'read'; what: 'task'; id: string }
  | { type: 'read'; what: 'checklists' }
  | { type: 'read'; what: 'checklist'; list: string }
  | { type: 'ops'; op: Op; remind?: string };

/** A request judged: what it asks, or why it is refused. */
export type Judged = { ok: true; id: string; from: string; request: Request } | { ok: false; id: string | null; reason: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
/** A text of one line without control characters (the engine refuses the rest anyway; the page says why first). */
const line = (v: unknown, max: number): v is string => str(v, max) && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);
/** A Markdown text: line breaks and tabs, no other control character. */
const text = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length <= max && !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/.test(v);
const only = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));
const TAG = /^[a-z0-9][a-z0-9_.-]{0,59}$/;
const CASE_TAG = /^[a-z]{2,10}-\d{1,12}$/;
const AREA = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}\/[a-z0-9][a-z0-9-]{0,119}$/;
const LIST_ID = /^_list-[a-z0-9][a-z0-9-]{0,119}$/;
const ENTRY_ID = /^_list-[a-z0-9][a-z0-9-]{0,119}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/;
const ETAG = (v: unknown) => v === undefined || str(v, 200);
const tags = (v: unknown) => v === undefined || (Array.isArray(v) && v.length <= 20 && v.every((t) => typeof t === 'string' && TAG.test(t)));

/** The most entries one hand-over of calendar entries carries (the engine takes 5000 in a file). */
export const MAX_HANDOFF_ENTRIES = 2000;
/** The longest span of days one hand-over of calendar entries covers, first to last day (what casedesk-web offers). */
export const MAX_HANDOFF_DAYS = 62;
const SOURCE = /^[A-Za-z0-9_.-]{1,40}$/;
/** The form of a type of an entry; which types there are is the engine's word. */
const TYPE = /^[A-Za-z0-9_.-]{1,40}$/;
const BLOCK_KEY = /^[A-Za-z0-9_.:/-]{1,120}$/;
const BLOCK_TAG = /^[A-Za-z0-9_.-]{1,60}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const TZ = /^(UTC|[A-Za-z][A-Za-z_-]{0,29}(\/[A-Za-z0-9_+-]{1,30}){1,2})$/;
const CERTAINTIES = ['measured', 'likely', 'manual'];
const BLOCK_FIELDS = ['date', 'start', 'end', 'all_day', 'type', 'reason', 'title', 'tags', 'note', 'source', 'key', 'certainty'];

/** The day number of `YYYY-MM-DD` when it is a day of the calendar, else null. */
function dayNumber(v: unknown): number | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const ms = Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)));
  return new Date(ms).toISOString().slice(0, 10) === v ? ms / 86_400_000 : null;
}
const minutes = (v: string) => (v === '24:00' ? 1440 : Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5)));

/** A copy of an object without its fields that are null. */
const given = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));

function judgeBlock(e: unknown, source: string): string | null {
  if (!isObj(e) || !only(e, BLOCK_FIELDS)) return 'unknown field';
  if (dayNumber(e['date']) === null) return 'date';
  if (e['all_day'] === true) {
    if (e['start'] !== undefined || e['end'] !== undefined) return 'a day-long entry has no start or end';
  } else {
    if (e['all_day'] !== undefined && e['all_day'] !== false) return 'all_day';
    const s = e['start'];
    const end = e['end'];
    if (!(typeof s === 'string' && HHMM.test(s) && typeof end === 'string' && (HHMM.test(end) || end === '24:00'))) return 'start and end';
    if (minutes(end) <= minutes(s)) return 'the end is not after the start';
  }
  if (!(typeof e['type'] === 'string' && TYPE.test(e['type']))) return 'type';
  if (e['reason'] !== undefined && !(e['type'] === 'absence' && (TIME_REASONS as readonly string[]).includes(e['reason'] as string))) return 'reason';
  // an empty title is none (a break, time away); the engine trims it
  if (e['title'] !== undefined && e['title'] !== '' && !(line(e['title'], 300) && !/[{}]/.test(e['title']) && !/(^|\s)#[A-Za-z0-9_.-]+$/.test(e['title'].trim())))
    return 'title';
  if (e['tags'] !== undefined && !(Array.isArray(e['tags']) && e['tags'].length <= 20 && e['tags'].every((t) => typeof t === 'string' && BLOCK_TAG.test(t))))
    return 'tags';
  // line ends of Windows are taken (the engine makes them plain)
  if (e['note'] !== undefined && !(typeof e['note'] === 'string' && e['note'].length <= 2000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/.test(e['note'])))
    return 'note';
  if (e['source'] !== undefined && e['source'] !== source) return 'source is not the source of the document';
  if (!(typeof e['key'] === 'string' && BLOCK_KEY.test(e['key']))) return 'key';
  if (e['certainty'] !== undefined && !CERTAINTIES.includes(e['certainty'] as string)) return 'certainty';
  return null;
}

/**
 * Whether a `time-blocks/1` document handed in by another page is one, field by field, before the engine sees it: the
 * fields the engine knows (no `sum`: whether an entry was changed by hand is this vault's word), a source, a key per
 * entry and none twice, at most `MAX_HANDOFF_ENTRIES` entries over at most `MAX_HANDOFF_DAYS` days. The engine checks
 * every entry again when it writes.
 */
export function judgeBlocks(value: unknown): BlocksDoc | string {
  if (!isObj(value)) return 'not a time-blocks/1 document';
  // a JSON null is a field not given, as for the engine; what goes on leaves it out
  const doc = given(value);
  if (Array.isArray(doc['entries'])) doc['entries'] = doc['entries'].map((e: unknown) => (isObj(e) ? given(e) : e));
  if (doc['schema'] !== BLOCKS_SCHEMA) return 'not a time-blocks/1 document';
  if (!only(doc, ['schema', 'source', 'tz', 'days', 'entries'])) return 'unknown field of the document';
  const source = doc['source'];
  if (!(typeof source === 'string' && SOURCE.test(source))) return 'source';
  if (doc['tz'] !== undefined && !(typeof doc['tz'] === 'string' && TZ.test(doc['tz']))) return 'tz';
  const entries = doc['entries'];
  if (!Array.isArray(entries)) return 'entries';
  if (entries.length > MAX_HANDOFF_ENTRIES) return `more than ${MAX_HANDOFF_ENTRIES} entries`;
  const days = doc['days'];
  if (days !== undefined && !(Array.isArray(days) && days.length <= MAX_HANDOFF_DAYS && days.every((d) => dayNumber(d) !== null))) return 'days';
  let first = Infinity;
  let last = -Infinity;
  const span = (d: unknown) => {
    const n = dayNumber(d) ?? 0;
    first = Math.min(first, n);
    last = Math.max(last, n);
  };
  for (const d of (days as unknown[] | undefined) ?? []) span(d);
  const keys = new Set<string>();
  for (const [i, e] of entries.entries()) {
    const why = judgeBlock(e, source);
    if (why !== null) return `entries[${i}]: ${why}`;
    const key = (e as BlockEntry).key;
    if (keys.has(key)) return `entries[${i}]: the key is given twice`;
    keys.add(key);
    span((e as BlockEntry).date);
  }
  if (last - first + 1 > MAX_HANDOFF_DAYS) return `more than ${MAX_HANDOFF_DAYS} days`;
  if (keys.size === 0 && days === undefined) return 'no entries and no days';
  if (new TextEncoder().encode(JSON.stringify(doc)).length > MAX_BLOCKS_BYTES) return 'too large';
  return doc as unknown as BlocksDoc;
}

function judgeOp(v: unknown): Op | string {
  if (!isObj(v)) return 'no operation';
  switch (v['op']) {
    case 'new': {
      const f = v['fields'];
      if (!only(v, ['op', 'area', 'title', 'fields', 'body'])) return 'new: unknown field';
      if (!(typeof v['area'] === 'string' && AREA.test(v['area']))) return 'new: no area';
      if (!line(v['title'], 300)) return 'new: no title';
      if (!isObj(f) || !only(f, ['kind', 'tags', 'actor']) || f['kind'] !== 'task') return 'new: fields';
      if (!tags(f['tags']) || !(f['actor'] === undefined || f['actor'] === 'me' || f['actor'] === 'pair')) return 'new: fields';
      if (!(v['body'] === undefined || text(v['body'], 20000))) return 'new: body';
      return v as Op;
    }
    case 'append_note':
      if (!only(v, ['op', 'id', 'text', 'if_match'])) return 'append_note: unknown field';
      if (!(typeof v['id'] === 'string' && TASK_ID.test(v['id'])) || !line(v['text'], 1000) || !ETAG(v['if_match']))
        return 'append_note: fields';
      return v as Op;
    case 'entry_add':
      if (!only(v, ['op', 'list', 'title', 'tags', 'body'])) return 'entry_add: unknown field';
      if (!(typeof v['list'] === 'string' && LIST_ID.test(v['list'])) || !line(v['title'], 1000)) return 'entry_add: fields';
      if (!tags(v['tags']) || !(v['body'] === undefined || text(v['body'], 20000))) return 'entry_add: fields';
      return v as Op;
    case 'entry_set':
      if (!only(v, ['op', 'id', 'body', 'if_match'])) return 'entry_set: unknown field';
      if (!(typeof v['id'] === 'string' && ENTRY_ID.test(v['id'])) || !text(v['body'], 20000) || !ETAG(v['if_match']))
        return 'entry_set: fields';
      return v as Op;
    case 'time_import': {
      if (!only(v, ['op', 'area', 'doc'])) return 'time_import: unknown field';
      if (!(typeof v['area'] === 'string' && AREA.test(v['area']))) return 'time_import: no area';
      const doc = judgeBlocks(v['doc']);
      if (typeof doc === 'string') return `time_import: ${doc}`;
      return { op: 'time_import', area: v['area'], doc };
    }
    default:
      return 'operation not taken';
  }
}

/** Whether a message is a request this page takes, field by field; anything else is refused with a reason. */
export function judge(data: unknown): Judged {
  if (!isObj(data) || data['schema'] !== HANDOFF_SCHEMA || data['to'] !== 'tasks-web') return { ok: false, id: null, reason: 'not for this page' };
  // an answer to a question of this page (web/suppliers.ts takes it there): no request, and never answered back
  if (data['type'] === 'here' || data['type'] === 'answer') return { ok: false, id: null, reason: 'a reply' };
  const id = str(data['id'], 100) ? data['id'] : null;
  if (id === null) return { ok: false, id: null, reason: 'no id' };
  const from = data['from'];
  if (!(typeof from === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(from))) return { ok: false, id, reason: 'no sender' };
  const no = (reason: string): Judged => ({ ok: false, id, reason });
  switch (data['type']) {
    case 'hello':
      return { ok: true, id, from, request: { type: 'hello' } };
    case 'read':
      if (data['what'] === 'case_tasks') {
        const tag = data['tag'];
        return typeof tag === 'string' && CASE_TAG.test(tag) ? { ok: true, id, from, request: { type: 'read', what: 'case_tasks', tag } } : no('no case tag');
      }
      if (data['what'] === 'task') {
        const task = data['task'];
        return typeof task === 'string' && TASK_ID.test(task) ? { ok: true, id, from, request: { type: 'read', what: 'task', id: task } } : no('no task');
      }
      if (data['what'] === 'checklists') return { ok: true, id, from, request: { type: 'read', what: 'checklists' } };
      if (data['what'] === 'checklist') {
        const list = data['list'];
        return typeof list === 'string' && LIST_ID.test(list) ? { ok: true, id, from, request: { type: 'read', what: 'checklist', list } } : no('no list');
      }
      return no('read not taken');
    case 'ops': {
      const op = judgeOp(data['op']);
      if (typeof op === 'string') return no(op);
      const remind = data['remind'];
      if (remind !== undefined && !(op.op === 'new' && typeof remind === 'string' && /^\+\d{1,3}[dw]$/.test(remind))) return no('remind');
      return { ok: true, id, from, request: remind === undefined ? { type: 'ops', op } : { type: 'ops', op, remind } };
    }
    default:
      return no('type not taken');
  }
}

/** The words of the question, by key (`handoff.*` of i18n-en.ts). */
export type Words = (key: string, params?: Record<string, string>) => string;

/** One change in words, for the question. */
export function describe(op: Op, remind: string | undefined, t: Words): { title: string; lines: string[]; body?: string } {
  const tagLine = (tags: string[] | undefined) => (tags?.length ? [t('handoff.tags', { tags: tags.join(', ') })] : []);
  switch (op.op) {
    case 'new':
      return {
        title: t('handoff.new', { area: op.area }),
        lines: [op.title, ...tagLine(op.fields.tags), ...(remind ? [t('handoff.remind', { remind })] : [])],
        ...(op.body !== undefined ? { body: op.body } : {}),
      };
    case 'append_note':
      return { title: t('handoff.note', { id: op.id }), lines: [op.text] };
    case 'entry_add':
      return {
        title: t('handoff.entry_add', { list: op.list }),
        lines: [op.title, ...tagLine(op.tags)],
        ...(op.body !== undefined ? { body: op.body } : {}),
      };
    case 'entry_set':
      return { title: t('handoff.entry_set', { id: op.id }), lines: [], body: op.body };
    case 'time_import': {
      const { doc } = op;
      const days = [...new Set([...(doc.days ?? []), ...doc.entries.map((e) => e.date)])].sort();
      const period = days.length > 1 ? `${days[0]} – ${days.at(-1)}` : (days[0] ?? '');
      const entry = (e: BlockEntry) => {
        const when = e.all_day ? e.date : `${e.date} ${e.start}–${e.end}`;
        const kind = e.reason ? `${e.type} (${e.reason})` : e.type;
        const head = [`${when} ${kind}`, e.title ? `: ${e.title}` : '', e.tags?.length ? ` #${e.tags.join(' #')}` : ''].join('');
        return e.note ? `${head}\n    ${e.note.replace(/\n/g, '\n    ')}` : head;
      };
      const entries = doc.entries.toSorted((a, b) => (a.date + (a.start ?? '')).localeCompare(b.date + (b.start ?? '')));
      return {
        title: t('handoff.time_import', { area: op.area }),
        lines: [
          t('handoff.time_source', { source: doc.source, period }),
          t('handoff.time_counts', { entries: String(doc.entries.length), days: String(days.length) }),
          ...(doc.entries.some((e) => e.note) ? [t('handoff.time_notes')] : []),
        ],
        body: entries.map(entry).join('\n'),
      };
    }
  }
}

/** The dry run of an import in words: what would change, and what stays because it was changed by hand. */
export function describeReport(report: TimeImportReport, t: Words, doc?: BlocksDoc): string[] {
  const n = (v: number) => String(v);
  const lines = [
    t('handoff.time_preview', {
      added: n(report.added),
      replaced: n(report.replaced),
      removed: n(report.removed),
      unchanged: n(report.unchanged),
      kept: n(report.kept),
    }),
  ];
  // the engine names a conflict by the day and the key; the entry of the document with that key says which one it is
  const byKey = new Map((doc?.entries ?? []).map((e) => [e.key, e]));
  const named = (c: TimeImportReport['conflicts'][number]) => {
    const e = byKey.get(c.key);
    if (!e) return `${c.id} (${c.key})`;
    return [e.date, e.all_day ? '' : ` ${e.start}–${e.end}`, e.title ? ` ${e.title}` : ` ${e.type}`].join('');
  };
  if (report.conflicts.length > 0) lines.push(t('handoff.time_conflicts', { entries: report.conflicts.map(named).join('; ') }));
  const failed = report.days.filter((d) => d.outcome === 'failed');
  if (failed.length > 0) lines.push(t('handoff.time_failed', { days: failed.map((d) => `${d.date}: ${d.error ?? d.code ?? ''}`).join('; ') }));
  return lines;
}

/** What the page asks the person. */
export type Question = { kind: 'read'; from: string } | { kind: 'ops'; from: string; change: ReturnType<typeof describe> };

/** The result of the hub's `ops` as far as the answer carries it. */
export interface OpsResult {
  ok: boolean;
  results: { ok?: boolean; id?: string; outcome?: string; report?: TimeImportReport; error?: { code?: string; message?: string } }[];
}

export interface HandoffDeps {
  channel: ChannelLike;
  /** The name of the vault the page has open (shown to the other page and in the question). */
  vault: string;
  readOnly: boolean;
  /** One read of the engine: its document, or a thrown error. */
  call(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** A change through the hub of the page. */
  ops(request: { client_op_id: string; dry_run?: boolean; ops: Record<string, unknown>[] }): Promise<OpsResult>;
  /** Look at the folder again before a preview (a file changed by hand since it was read is read again first). */
  fresh?(): Promise<void>;
  ask(question: Question): Promise<boolean>;
  words: Words;
}

const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);

/**
 * Answer the requests on the channel. Returns the handler (for a test) after it said hello, so a page that waits for
 * this one learns it is there.
 */
export function startHandoff(deps: HandoffDeps): (data: unknown) => Promise<void> {
  let reading: 'unasked' | 'allowed' = 'unasked';
  // one question at a time: a second request waits for the first answer
  let queue: Promise<unknown> = Promise.resolve();
  const reply = (id: string | null, body: Record<string, unknown>) =>
    deps.channel.postMessage({ schema: HANDOFF_SCHEMA, to: 'casedesk-web', from: 'tasks-web', id, ...body });
  const here = (id: string | null) => reply(id, { type: 'here', vault: deps.vault, writable: !deps.readOnly });
  const fail = (id: string | null, code: string, message: string) => reply(id, { type: 'answer', ok: false, error: { code, message } });

  async function read(id: string, from: string, request: Extract<Request, { type: 'read' }>): Promise<void> {
    if (reading !== 'allowed') {
      if (!(await deps.ask({ kind: 'read', from }))) return fail(id, 'forbidden', 'reading was not allowed');
      reading = 'allowed';
    }
    if (request.what === 'case_tasks') {
      const doc = await deps.call('snapshot', {});
      const tasks = list(doc['tasks'])
        .filter((t) => Array.isArray(t['tags']) && t['tags'].includes(request.tag))
        .map((t) => ({ id: t['id'], title: t['title'], status: t['status'], area: t['area'], etag: t['etag'], tags: t['tags'] }));
      return reply(id, { type: 'answer', ok: true, data: { tasks } });
    }
    if (request.what === 'task') {
      // one task with its text, and only one of a case: what `case_tasks` lists, read in full
      const doc = await deps.call('task', { id: request.id });
      const t = isObj(doc['task']) ? doc['task'] : {};
      const tags = Array.isArray(t['tags']) ? t['tags'] : [];
      if (!tags.some((g) => typeof g === 'string' && CASE_TAG.test(g))) return fail(id, 'forbidden', 'only a task of a case is handed out');
      const task = { id: t['id'], title: t['title'], status: t['status'], area: t['area'], etag: t['etag'], tags, body: typeof doc['body'] === 'string' ? doc['body'] : '', body_truncated: doc['body_truncated'] === true };
      return reply(id, { type: 'answer', ok: true, data: { task } });
    }
    if (request.what === 'checklists') {
      const doc = await deps.call('checklists', {});
      const lists = list(doc['items']).map((l) => ({ id: l['id'], title: l['title'], open: l['open'], total: l['total'] }));
      return reply(id, { type: 'answer', ok: true, data: { lists } });
    }
    const doc = await deps.call('checklist', { id: request.list, state: 'open', limit: 100 });
    const entries = list(doc['items']).map((e) => ({ id: e['id'], title: e['title'], text: e['text'], etag: e['etag'], tags: e['tags'] }));
    return reply(id, { type: 'answer', ok: true, data: { entries } });
  }

  async function change(id: string, from: string, request: Extract<Request, { type: 'ops' }>): Promise<void> {
    if (deps.readOnly) return fail(id, 'read_only', 'this page opened the vault read-only');
    const op = request.op as unknown as Record<string, unknown>;
    const failed = (first: OpsResult['results'][number] | undefined) => {
      const message = first?.error?.message ?? 'not written';
      // an area is a folder of the vault and nothing makes one by itself (the engine neither): said so the other page
      // can show it as it is
      const area = /^unknown area: (.+)$/.exec(message)?.[1];
      if (area !== undefined && AREA.test(area)) {
        const words = `the vault ${deps.vault} has no area ${area}: a folder ${area}/ROADMAP/ in it makes one (nothing makes it by itself)`;
        return reply(id, { type: 'answer', ok: false, error: { code: 'unknown_area', message: words } });
      }
      return reply(id, { type: 'answer', ok: false, error: { code: first?.error?.code ?? 'failed', message } });
    };
    const words = describe(request.op, request.remind, deps.words);
    if (request.op.op === 'time_import') {
      // the engine's dry run first: the question shows what the import would add, replace and remove, and which entries
      // stay because they were changed here by hand; nothing to change is said without a question. The folder is looked
      // at first: an entry changed by hand since the page read the day would otherwise be shown as replaced.
      await deps.fresh?.();
      const dry = await deps.ops({ client_op_id: `handoff-${id}-dry`, dry_run: true, ops: [op] });
      const report = dry.results[0]?.report;
      if (!dry.ok || !report || dry.results[0]?.ok === false) return failed(dry.results[0]);
      if (report.added + report.replaced + report.removed === 0) return reply(id, { type: 'answer', ok: true, data: { written: false, report } });
      words.lines.push(...describeReport(report, deps.words, request.op.doc));
    }
    if (!(await deps.ask({ kind: 'ops', from, change: words }))) return fail(id, 'refused', 'the person said no');
    const result = await deps.ops({ client_op_id: `handoff-${id}`, ops: [op] });
    const first = result.results[0];
    if (!result.ok || !first || first.ok === false) return failed(first);
    if (request.op.op === 'time_import') return reply(id, { type: 'answer', ok: true, data: { written: true, report: first.report ?? null } });
    let remindError: string | undefined;
    if (request.remind && request.op.op === 'new' && first.id) {
      const set = await deps.ops({ client_op_id: `handoff-${id}-remind`, ops: [{ op: 'set', id: first.id, patch: { remind: request.remind } }] });
      if (!set.ok) remindError = set.results[0]?.error?.message ?? 'the reminder was not set';
    }
    return reply(id, { type: 'answer', ok: true, data: { id: first.id ?? null, ...(remindError ? { remind_error: remindError } : {}) } });
  }

  const handle = async (data: unknown): Promise<void> => {
    const judged = judge(data);
    if (!judged.ok) {
      // a message not meant for this page gets no answer (the page's own replies come by on the channel too)
      if (judged.id !== null && judged.reason !== 'not for this page') fail(judged.id, 'invalid_argument', judged.reason);
      return;
    }
    const { id, from, request } = judged;
    if (request.type === 'hello') return here(id);
    const run = async () => {
      try {
        if (request.type === 'read') await read(id, from, request);
        else await change(id, from, request);
      } catch (err) {
        fail(id, 'failed', err instanceof Error ? err.message : String(err));
      }
    };
    queue = queue.then(run, run);
    await queue;
  };
  deps.channel.addEventListener('message', (ev) => void handle(ev.data));
  here(null);
  return handle;
}

/**
 * The question as a modal dialog of the page: the change in words, the text it writes, two buttons. Every text is set as
 * text (never as markup: it comes from another page). Escape and the second button say no.
 */
export function dialogAsk(doc: Document, words: Words, vault: string): (question: Question) => Promise<boolean> {
  return (question) =>
    new Promise((resolve) => {
      const el = (tag: string, text?: string) => {
        const node = doc.createElement(tag);
        if (text !== undefined) node.textContent = text;
        return node;
      };
      const dialog = el('dialog') as HTMLDialogElement;
      dialog.className = 'handoff-dialog';
      dialog.setAttribute('aria-labelledby', 'handoff-title');
      Object.assign(dialog.style, { maxWidth: 'min(40rem, 92vw)', padding: '1rem 1.25rem' });
      const heading = el('h2', question.kind === 'read' ? words('handoff.read_title') : words('handoff.ops_title', { from: question.from, vault }));
      heading.id = 'handoff-title';
      Object.assign(heading.style, { fontSize: '1.1rem', margin: '0 0 0.5rem' });
      dialog.append(heading);
      if (question.kind === 'read') {
        dialog.append(el('p', words('handoff.read_text', { from: question.from, vault })));
      } else {
        dialog.append(el('p', words('handoff.ops_text')));
        const what = el('h3', question.change.title);
        Object.assign(what.style, { fontSize: '1rem', margin: '0.75rem 0 0.25rem' });
        dialog.append(what);
        for (const text of question.change.lines) dialog.append(el('p', text));
        if (question.change.body !== undefined) {
          const pre = el('pre', question.change.body);
          Object.assign(pre.style, { maxHeight: '40vh', overflow: 'auto', whiteSpace: 'pre-wrap', border: '1px solid currentColor', padding: '0.5rem' });
          dialog.append(pre);
        }
      }
      const yes = el('button', question.kind === 'read' ? words('handoff.allow') : words('handoff.write')) as HTMLButtonElement;
      const no = el('button', words('handoff.refuse')) as HTMLButtonElement;
      yes.type = 'button';
      no.type = 'button';
      yes.className = 'handoff-yes';
      no.className = 'handoff-no';
      const bar = el('div');
      Object.assign(bar.style, { display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', marginTop: '1rem' });
      bar.append(no, yes);
      dialog.append(bar);
      let answer = false;
      yes.addEventListener('click', () => {
        answer = true;
        dialog.close();
      });
      no.addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => {
        dialog.remove();
        resolve(answer);
      });
      doc.body.append(dialog);
      dialog.showModal();
      no.focus();
    });
}
