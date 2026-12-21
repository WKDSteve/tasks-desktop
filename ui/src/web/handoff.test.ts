import { describe, expect, it } from 'vitest';
import {
  describe as words,
  describeReport,
  HANDOFF_SCHEMA,
  judge,
  judgeBlocks,
  MAX_HANDOFF_DAYS,
  MAX_HANDOFF_ENTRIES,
  startHandoff,
  type HandoffDeps,
  type Question,
} from './handoff';

const msg = (body: Record<string, unknown>) => ({ schema: HANDOFF_SCHEMA, to: 'tasks-web', from: 'casedesk-web', id: 'r1', ...body });
const NEW = { op: 'new', area: 'SAP-Support', title: 'Antwort senden', fields: { kind: 'task', tags: ['sap-1268054', 'p3'], actor: 'pair' }, body: '## Kontext\n\nx\n' };
const t = (key: string, params: Record<string, string> = {}) => `${key}${JSON.stringify(params)}`;
const BLOCK = { date: '2026-12-01', start: '09:00', end: '10:15', type: 'work', title: 'Case 100001', tags: ['sap-100001'], key: 'pc1:2026-12-01:1', certainty: 'likely' };
const DOC = { schema: 'time-blocks/1', source: 'casedesk', tz: 'Europe/Vienna', days: ['2026-12-01', '2026-12-02'], entries: [BLOCK] };
const TIME = { op: 'time_import', area: 'Zeit', doc: DOC };
const REPORT = {
  source: 'casedesk',
  added: 1,
  replaced: 0,
  removed: 0,
  unchanged: 0,
  kept: 1,
  failed: 0,
  conflicts: [{ id: 'Zeit/2026-12-01#2', key: 'k', why: 'edited' }],
  days: [],
};

describe('judge', () => {
  it('takes the requests of the set, field by field', () => {
    expect(judge(msg({ type: 'hello' }))).toMatchObject({ ok: true, request: { type: 'hello' } });
    expect(judge(msg({ type: 'read', what: 'case_tasks', tag: 'sap-1268054' }))).toMatchObject({ ok: true });
    expect(judge(msg({ type: 'read', what: 'checklist', list: '_list-support' }))).toMatchObject({ ok: true });
    expect(judge(msg({ type: 'read', what: 'task', task: 'SAP-Support/a' }))).toMatchObject({ ok: true, request: { what: 'task', id: 'SAP-Support/a' } });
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
    expect(no({ type: 'read', what: 'task' })).toBe(false);
    expect(no({ type: 'read', what: 'task', task: '../x' })).toBe(false);
    expect(no({ type: 'read', what: 'task', task: 'SAP-Support' })).toBe(false);
    expect(judge(msg({ from: 'Bad Name', type: 'hello' })).ok).toBe(false);
  });

  it('takes a time_import of a time-blocks/1 document, field by field', () => {
    expect(judge(msg({ type: 'ops', op: TIME }))).toMatchObject({ ok: true, request: { op: { op: 'time_import', area: 'Zeit' } } });
    const dayLong = { date: '2026-12-02', all_day: true, type: 'absence', reason: 'vacation', key: 'pto:2026-12-02', note: 'a\nb' };
    expect(judgeBlocks({ ...DOC, entries: [BLOCK, dayLong, { ...BLOCK, key: 'k2', end: '24:00', source: 'casedesk' }] })).not.toBeTypeOf('string');
    expect(judgeBlocks({ ...DOC, entries: [], days: ['2026-12-01'] })).not.toBeTypeOf('string');
    // what the engine takes as well: a break without a title, a note with the line ends of Windows
    expect(judgeBlocks({ ...DOC, entries: [{ ...BLOCK, type: 'break', title: '' }] })).not.toBeTypeOf('string');
    expect(judgeBlocks({ ...DOC, entries: [{ ...BLOCK, note: 'first\r\nsecond' }] })).not.toBeTypeOf('string');
    // a type this page does not know is the engine's to judge: a new one needs no change here
    expect(judgeBlocks({ ...DOC, entries: [{ ...BLOCK, type: 'flex_time' }] })).not.toBeTypeOf('string');
    // a JSON null is a field not given, as for the engine; it is left out of what goes on
    expect(judgeBlocks({ ...DOC, tz: null, entries: [{ ...BLOCK, note: null, reason: null }] })).toEqual({
      schema: 'time-blocks/1',
      source: 'casedesk',
      days: DOC.days,
      entries: [BLOCK],
    });
  });

  it('refuses a time_import that is not exactly a time-blocks/1 document', () => {
    const bad = (doc: unknown) => judgeBlocks(doc);
    const entry = (over: Record<string, unknown>) => bad({ ...DOC, entries: [{ ...BLOCK, ...over }] });
    expect(bad({ ...DOC, schema: 'time-blocks/2' })).toBeTypeOf('string');
    expect(bad({ ...DOC, extra: 1 })).toBeTypeOf('string');
    expect(bad({ ...DOC, source: 'case desk' })).toBe('source');
    expect(bad({ ...DOC, tz: 'not a zone' })).toBe('tz');
    expect(bad({ ...DOC, days: ['2026-02-30'] })).toBe('days');
    expect(bad({ ...DOC, entries: 'x' })).toBe('entries');
    expect(bad({ schema: 'time-blocks/1', source: 'casedesk', entries: [] })).toBe('no entries and no days');
    expect(entry({ sum: 'abc' })).toBe('entries[0]: unknown field');
    expect(entry({ date: '2026-13-01' })).toBe('entries[0]: date');
    expect(entry({ end: '09:00' })).toBe('entries[0]: the end is not after the start');
    expect(entry({ start: '9:00' })).toBe('entries[0]: start and end');
    expect(entry({ all_day: true })).toBe('entries[0]: a day-long entry has no start or end');
    expect(entry({ type: 'with blank' })).toBe('entries[0]: type');
    expect(entry({ type: 3 })).toBe('entries[0]: type');
    expect(entry({ reason: 'vacation' })).toBe('entries[0]: reason');
    expect(entry({ title: 'two\nlines' })).toBe('entries[0]: title');
    expect(entry({ title: 'a {b}' })).toBe('entries[0]: title');
    expect(entry({ title: 'ends in #tag' })).toBe('entries[0]: title');
    expect(entry({ tags: ['a b'] })).toBe('entries[0]: tags');
    expect(entry({ note: 'bell\u0007' })).toBe('entries[0]: note');
    expect(entry({ note: 'line\u2028sep' })).toBe('entries[0]: note');
    expect(entry({ note: 'x'.repeat(2001) })).toBe('entries[0]: note');
    expect(entry({ source: 'ics' })).toBe('entries[0]: source is not the source of the document');
    expect(entry({ key: undefined })).toBe('entries[0]: key');
    expect(entry({ key: 'with blank' })).toBe('entries[0]: key');
    expect(entry({ certainty: 'sure' })).toBe('entries[0]: certainty');
    expect(bad({ ...DOC, entries: [BLOCK, BLOCK] })).toBe('entries[1]: the key is given twice');
    const many = Array.from({ length: MAX_HANDOFF_ENTRIES + 1 }, (_, i) => ({ ...BLOCK, key: `k${i}` }));
    expect(bad({ ...DOC, entries: many })).toBe(`more than ${MAX_HANDOFF_ENTRIES} entries`);
    expect(bad({ ...DOC, days: ['2026-01-01'], entries: [{ ...BLOCK, date: '2026-03-04' }] })).toBe(`more than ${MAX_HANDOFF_DAYS} days`);
    const big = Array.from({ length: 130 }, (_, i) => ({ ...BLOCK, key: `n${i}`, note: 'x'.repeat(2000) }));
    expect(bad({ ...DOC, entries: big })).toBe('too large');
    expect(judge(msg({ type: 'ops', op: { ...TIME, extra: 1 } })).ok).toBe(false);
    expect(judge(msg({ type: 'ops', op: { ...TIME, area: '../x' } })).ok).toBe(false);
    expect(judge(msg({ type: 'ops', op: TIME, remind: '+1d' })).ok).toBe(false);
  });

  it('puts an import of calendar entries and its dry run in words', () => {
    const d = words(TIME as never, undefined, t);
    expect(d.title).toBe('handoff.time_import{"area":"Zeit"}');
    expect(d.lines).toEqual(['handoff.time_source{"source":"casedesk","period":"2026-12-01 – 2026-12-02"}', 'handoff.time_counts{"entries":"1","days":"2"}']);
    expect(d.body).toBe('2026-12-01 09:00–10:15 work: Case 100001 #sap-100001');
    const noted = words({ ...TIME, doc: { ...DOC, entries: [{ ...BLOCK, note: 'n1\nn2' }] } } as never, undefined, t);
    expect(noted.lines.at(-1)).toBe('handoff.time_notes{}');
    expect(noted.body).toBe('2026-12-01 09:00–10:15 work: Case 100001 #sap-100001\n    n1\n    n2');
    expect(describeReport(REPORT as never, t)).toEqual([
      'handoff.time_preview{"added":"1","replaced":"0","removed":"0","unchanged":"0","kept":"1"}',
      'handoff.time_conflicts{"entries":"Zeit/2026-12-01#2 (k)"}',
    ]);
    const known = { ...REPORT, conflicts: [{ id: 'Zeit/2026-12-01', key: BLOCK.key, why: 'edited' }] };
    expect(describeReport(known as never, t, DOC as never)[1]).toBe('handoff.time_conflicts{"entries":"2026-12-01 09:00–10:15 Case 100001"}');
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
    call: async (method, params) => {
      if (method === 'snapshot')
        return { tasks: [{ id: 'SAP-Support/a', title: 'A', status: 'open', area: 'SAP-Support', etag: 'e', tags: ['sap-1268054'], summary: 'secret' }, { id: 'X/b', tags: ['other'] }] };
      if (method === 'checklists') return { items: [{ id: '_list-support', title: 'Support', open: 2, total: 3, etag: 'x' }] };
      if (method === 'task' && params['id'] === 'SAP-Support/a')
        return { task: { id: 'SAP-Support/a', title: 'A', status: 'open', area: 'SAP-Support', etag: 'e', tags: ['sap-1268054'], summary: 'secret' }, body: '## Kontext\n\nLog lesen.\n', body_truncated: false, steps: [] };
      if (method === 'task') return { task: { id: 'X/b', title: 'B', tags: ['other'] }, body: 'private' };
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

  it('hands out one task with its text, only a task of a case', async () => {
    const h = harness();
    await h.handle(msg({ type: 'read', what: 'task', task: 'SAP-Support/a' }));
    expect(h.sent.at(-1)).toMatchObject({
      id: 'r1',
      ok: true,
      data: { task: { id: 'SAP-Support/a', title: 'A', status: 'open', etag: 'e', tags: ['sap-1268054'], body: '## Kontext\n\nLog lesen.\n', body_truncated: false } },
    });
    expect(JSON.stringify(h.sent.at(-1))).not.toContain('secret');
    await h.handle(msg({ id: 'r2', type: 'read', what: 'task', task: 'X/b' }));
    expect(h.sent.at(-1)).toMatchObject({ id: 'r2', ok: false, error: { code: 'forbidden' } });
    expect(JSON.stringify(h.sent.at(-1))).not.toContain('private');
    // asked once, as every read
    expect(h.asked.map((q) => q.kind)).toEqual(['read']);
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

  it('imports calendar entries after a yes to the dry run, and asks nothing when nothing would change', async () => {
    const calls: { dry_run?: boolean }[] = [];
    let report: Record<string, unknown> = REPORT;
    const h = harness({
      answers: [false, true],
      fresh: async () => {
        calls.push({ client_op_id: 'fresh' } as never);
      },
      ops: async (request) => {
        calls.push(request);
        return { ok: true, results: [{ ok: true, report: report as never }] };
      },
    });
    await h.handle(msg({ type: 'ops', op: TIME }));
    expect(calls).toEqual([{ client_op_id: 'fresh' }, { client_op_id: 'handoff-r1-dry', dry_run: true, ops: [TIME] }]);
    expect(h.asked[0]).toMatchObject({ kind: 'ops', change: { title: 'handoff.time_import{"area":"Zeit"}' } });
    expect((h.asked[0] as Extract<Question, { kind: 'ops' }>).change.lines).toContain('handoff.time_conflicts{"entries":"Zeit/2026-12-01#2 (k)"}');
    expect(h.sent.at(-1)).toMatchObject({ ok: false, error: { code: 'refused' } });
    await h.handle(msg({ id: 'r2', type: 'ops', op: TIME }));
    expect(calls.slice(2)).toEqual([
      { client_op_id: 'fresh' },
      { client_op_id: 'handoff-r2-dry', dry_run: true, ops: [TIME] },
      { client_op_id: 'handoff-r2', ops: [TIME] },
    ]);
    expect(h.sent.at(-1)).toMatchObject({ id: 'r2', ok: true, data: { written: true, report: { added: 1 } } });
    report = { ...REPORT, added: 0, kept: 0, unchanged: 1, conflicts: [] };
    await h.handle(msg({ id: 'r3', type: 'ops', op: TIME }));
    expect(h.asked).toHaveLength(2);
    expect(h.sent.at(-1)).toMatchObject({ id: 'r3', ok: true, data: { written: false, report: { unchanged: 1 } } });
    const refused = harness({ ops: async () => ({ ok: false, results: [{ ok: false, error: { code: 'invalid_argument', message: 'entries[1]: bad' } }] }) });
    await refused.handle(msg({ type: 'ops', op: TIME }));
    expect(refused.asked).toEqual([]);
    expect(refused.sent.at(-1)).toMatchObject({ ok: false, error: { code: 'invalid_argument', message: 'entries[1]: bad' } });
    // an area the vault does not have is said in words the other page can show as they are
    const noArea = harness({ ops: async () => ({ ok: false, results: [{ ok: false, error: { code: 'invalid_argument', message: 'unknown area: Zeit' } }] }) });
    await noArea.handle(msg({ type: 'ops', op: TIME }));
    expect(noArea.sent.at(-1)).toMatchObject({
      ok: false,
      error: { code: 'unknown_area', message: 'the vault tricentis-vault has no area Zeit: a folder Zeit/ROADMAP/ in it makes one (nothing makes it by itself)' },
    });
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
    // the answers of a supplier to this page's own questions (web/suppliers.ts) are no requests either
    await h.handle(msg({ type: 'here', supplies: 'time-entries', name: 'casedesk' }));
    await h.handle(msg({ type: 'answer', ok: true, data: {} }));
    expect(h.sent.length).toBe(before);
  });
});
