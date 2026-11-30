// Requests of other pages of the same browser for the vault this page has open: casedesk-web (the casedesk page, also
// a single file opened from disk) makes a follow-up task of a case, names a file of the case in a task or a checklist
// entry, adds an entry, and asks which tasks carry the tag of its case. Two pages from disk reach each other only
// through the browser (a BroadcastChannel of the origin `file://`), never through a server.
//
// Every page from disk shares that origin, so a request says nothing about who sent it. Hence: a fixed, small set of
// requests (`judge`), checked field by field; nothing is read before the person allowed it once in this page, and
// nothing is written before the person said yes to that very change, shown in words. The engine writes as for the
// page itself (the hub's `ops`: its locks, its check of the version read, its index).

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
  | { op: 'entry_set'; id: string; body: string; if_match?: string };

export type Request =
  | { type: 'hello' }
  | { type: 'read'; what: 'case_tasks'; tag: string }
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
    default:
      return 'operation not taken';
  }
}

/** Whether a message is a request this page takes, field by field; anything else is refused with a reason. */
export function judge(data: unknown): Judged {
  if (!isObj(data) || data['schema'] !== HANDOFF_SCHEMA || data['to'] !== 'tasks-web') return { ok: false, id: null, reason: 'not for this page' };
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
  }
}

/** What the page asks the person. */
export type Question = { kind: 'read'; from: string } | { kind: 'ops'; from: string; change: ReturnType<typeof describe> };

/** The result of the hub's `ops` as far as the answer carries it. */
export interface OpsResult {
  ok: boolean;
  results: { ok?: boolean; id?: string; outcome?: string; error?: { code?: string; message?: string } }[];
}

export interface HandoffDeps {
  channel: ChannelLike;
  /** The name of the vault the page has open (shown to the other page and in the question). */
  vault: string;
  readOnly: boolean;
  /** One read of the engine: its document, or a thrown error. */
  call(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** A change through the hub of the page. */
  ops(request: { client_op_id: string; ops: Record<string, unknown>[] }): Promise<OpsResult>;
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
    if (!(await deps.ask({ kind: 'ops', from, change: describe(request.op, request.remind, deps.words) }))) return fail(id, 'refused', 'the person said no');
    const result = await deps.ops({ client_op_id: `handoff-${id}`, ops: [request.op as unknown as Record<string, unknown>] });
    const first = result.results[0];
    if (!result.ok || !first || first.ok === false) {
      return reply(id, { type: 'answer', ok: false, error: { code: first?.error?.code ?? 'failed', message: first?.error?.message ?? 'not written' } });
    }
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
