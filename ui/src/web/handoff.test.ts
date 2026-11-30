import { describe, expect, it } from 'vitest';
import { describe as words, HANDOFF_SCHEMA, judge, startHandoff, type HandoffDeps, type Question } from './handoff';

const msg = (body: Record<string, unknown>) => ({ schema: HANDOFF_SCHEMA, to: 'tasks-web', from: 'casedesk-web', id: 'r1', ...body });
const NEW = { op: 'new', area: 'SAP-Support', title: 'Antwort senden', fields: { kind: 'task', tags: ['sap-1268054', 'p3'], actor: 'pair' }, body: '## Kontext\n\nx\n' };
const t = (key: string, params: Record<string, string> = {}) => `${key}${JSON.stringify(params)}`;

describe('judge', () => {
  it('takes the requests of the set, field by field', () => {
    expect(judge(msg({ type: 'hello' }))).toMatchObject({ ok: true, request: { type: 'hello' } });
    expect(judge(msg({ type: 'read', what: 'case_tasks', tag: 'sap-1268054' }))).toMatchObject({ ok: true });
    expect(judge(msg({ type: 'read', what: 'checklist', list: '_list-support' }))).toMatchObject({ ok: true });
    expect(judge(msg({ type: 'ops', op: NEW, remind: '+5d' }))).toMatchObject({ ok: true, request: { remind: '+5d' } });
    expect(judge(msg({ type: 'ops', op: { op: 'append_note', id: 'SAP-Support/antwort-senden', text: 'Datei im Fall', if_match: 'e1' } }))).toMatchObject({ ok: true });
    expect(judge(msg({ type: 'ops', op: { op: 'entry_add', list: '_list-support', title: 'Ticket', tags: ['sap-1'], body: 'a\n' } }))).toMatchObject({ ok: true });
    expect(judge(msg({ type: 'ops', op: { op: 'entry_set', id: '_list-support/20261130-x', body: 'a\n\n- b\n' } }))).toMatchObject({ ok: true });
  });

  it('refuses everything else, and says why to a request with an id', () => {
    expect(judge({ type: 'hello' })).toEqual({ ok: false, id: null, reason: 'not for this page' });
    expect(judge(msg({ to: 'casedesk-web', type: 'hello' }))).toMatchObject({ ok: false, reason: 'not for this page' });
    const no = (body: Record<string, unknown>) => judge(msg(body)).ok;
    expect(no({ type: 'ops', op: { op: 'done', id: 'SAP-Support/x', confirm: 'x' } })).toBe(false);
    expect(no({ type: 'ops', op: { ...NEW, fields: { kind: 'task', status: 'done' } } })).toBe(false);
    expect(no({ type: 'ops', op: { ...NEW, fields: { kind: 'bug' } } })).toBe(false);
    expect(no({ type: 'ops', op: { ...NEW, title: 'two\nlines' } })).toBe(false);
    expect(no({ type: 'ops', op: { ...NEW, title: 'sep\u2028arated' } })).toBe(false);
    expect(no({ type: 'ops', op: { ...NEW, extra: 1 } })).toBe(false);
    expect(no({ type: 'ops', op: NEW, remind: 'tomorrow' })).toBe(false);
    expect(no({ type: 'ops', op: { op: 'append_note', id: '../x', text: 'a' } })).toBe(false);
    expect(no({ type: 'ops', op: { op: 'entry_add', list: 'support', title: 'a' } })).toBe(false);
    expect(no({ type: 'ops', op: { op: 'entry_set', id: '_list-a/b', body: 'a', title: 'x' } })).toBe(false);
    expect(no({ type: 'ops', op: { op: 'append_note', id: 'A/b', text: 'a' }, remind: '+1d' })).toBe(false);
    expect(no({ type: 'read', what: 'case_tasks', tag: 'anything' })).toBe(false);
    expect(no({ type: 'read', what: 'snapshot' })).toBe(false);
    expect(judge(msg({ from: 'Bad Name', type: 'hello' })).ok).toBe(false);
  });

  it('puts a change in words', () => {
    const d = words(NEW as never, '+5d', t);
    expect(d.title).toBe('handoff.new{"area":"SAP-Support"}');
    expect(d.lines).toEqual(['Antwort senden', 'handoff.tags{"tags":"sap-1268054, p3"}', 'handoff.remind{"remind":"+5d"}']);
    expect(d.body).toBe(NEW.body);
  });
});

function harness(over: Partial<HandoffDeps> & { answers?: boolean[] } = {}) {
  const sent: Record<string, unknown>[] = [];
  const asked: Question[] = [];
  const ops: { client_op_id: string; ops: Record<string, unknown>[] }[] = [];
  const answers = over.answers ?? [];
  const deps: HandoffDeps = {
    channel: { postMessage: (m) => sent.push(m as Record<string, unknown>), addEventListener: () => {} },
    vault: 'tricentis-vault',
    readOnly: false,
    call: async (method) => {
      if (method === 'snapshot')
        return { tasks: [{ id: 'SAP-Support/a', title: 'A', status: 'open', area: 'SAP-Support', etag: 'e', tags: ['sap-1268054'], summary: 'secret' }, { id: 'X/b', tags: ['other'] }] };
      if (method === 'checklists') return { items: [{ id: '_list-support', title: 'Support', open: 2, total: 3, etag: 'x' }] };
      return { items: [{ id: '_list-support/e', title: 'E', text: 'body', etag: 'e1', tags: [], file: 'f' }] };
    },
    ops: async (request) => {
      ops.push(request);
      return { ok: true, results: [{ ok: true, id: 'SAP-Support/antwort-senden' }] };
    },
    ask: async (q) => {
      asked.push(q);
      return answers.shift() ?? true;
    },
    words: t,
    ...over,
  };
  const handle = startHandoff(deps);
  return { handle, sent, asked, ops };
}

describe('startHandoff', () => {
  it('says hello on start and to a hello', async () => {
    const h = harness();
    expect(h.sent[0]).toMatchObject({ type: 'here', vault: 'tricentis-vault', writable: true, to: 'casedesk-web', id: null });
    await h.handle(msg({ type: 'hello' }));
    expect(h.sent[1]).toMatchObject({ type: 'here', id: 'r1' });
  });

  it('reads only after the person allowed it, once, and hands out only the tasks of the case', async () => {
    const h = harness({ answers: [false, true] });
    await h.handle(msg({ type: 'read', what: 'case_tasks', tag: 'sap-1268054' }));
    expect(h.sent.at(-1)).toMatchObject({ type: 'answer', ok: false, error: { code: 'forbidden' } });
    await h.handle(msg({ id: 'r2', type: 'read', what: 'case_tasks', tag: 'sap-1268054' }));
    expect(h.sent.at(-1)).toMatchObject({ id: 'r2', ok: true, data: { tasks: [{ id: 'SAP-Support/a', etag: 'e' }] } });
    expect(JSON.stringify(h.sent.at(-1))).not.toContain('secret');
    await h.handle(msg({ id: 'r3', type: 'read', what: 'checklist', list: '_list-support' }));
    expect(h.sent.at(-1)).toMatchObject({ id: 'r3', data: { entries: [{ id: '_list-support/e', text: 'body', etag: 'e1' }] } });
    expect(h.asked.map((q) => q.kind)).toEqual(['read', 'read']);
  });

  it('writes a change only after a yes, then sets the reminder of a new task', async () => {
    const h = harness({ answers: [false, true] });
    await h.handle(msg({ type: 'ops', op: NEW, remind: '+5d' }));
    expect(h.ops).toEqual([]);
    expect(h.sent.at(-1)).toMatchObject({ ok: false, error: { code: 'refused' } });
    await h.handle(msg({ id: 'r2', type: 'ops', op: NEW, remind: '+5d' }));
    expect(h.ops).toEqual([
      { client_op_id: 'handoff-r2', ops: [NEW] },
      { client_op_id: 'handoff-r2-remind', ops: [{ op: 'set', id: 'SAP-Support/antwort-senden', patch: { remind: '+5d' } }] },
    ]);
    expect(h.sent.at(-1)).toMatchObject({ id: 'r2', ok: true, data: { id: 'SAP-Support/antwort-senden' } });
  });

  it('refuses to write into a vault opened read-only, and passes on what the engine refused', async () => {
    const ro = harness({ readOnly: true });
    await ro.handle(msg({ type: 'ops', op: NEW }));
    expect(ro.sent.at(-1)).toMatchObject({ ok: false, error: { code: 'read_only' } });
    expect(ro.asked).toEqual([]);
    const refused = harness({ ops: async () => ({ ok: false, results: [{ ok: false, error: { code: 'conflict', message: 'changed' } }] }) });
    await refused.handle(msg({ type: 'ops', op: { op: 'append_note', id: 'A/b', text: 'x', if_match: 'old' } }));
    expect(refused.sent.at(-1)).toMatchObject({ ok: false, error: { code: 'conflict', message: 'changed' } });
  });

  it('answers a request it does not take with the reason, and nothing at all to a message for another page', async () => {
    const h = harness();
    await h.handle(msg({ type: 'ops', op: { op: 'done', id: 'A/b' } }));
    expect(h.sent.at(-1)).toMatchObject({ ok: false, error: { code: 'invalid_argument', message: 'operation not taken' } });
    const before = h.sent.length;
    await h.handle({ schema: HANDOFF_SCHEMA, to: 'casedesk-web', id: 'z', type: 'answer' });
    expect(h.sent.length).toBe(before);
  });
});
