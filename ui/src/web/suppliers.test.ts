import { describe, expect, it } from 'vitest';
import { HANDOFF_SCHEMA, MAX_HANDOFF_DAYS } from './handoff';
import { FETCH_MS, FIND_MS, judgeHere, judgeSupplied, spanDays, timeSuppliers, type TimeQuery, type TimeSupplier } from './suppliers';

const HERE = {
  schema: HANDOFF_SCHEMA,
  from: 'casedesk-web',
  to: 'tasks-web',
  type: 'here',
  supplies: 'time-entries',
  name: 'casedesk',
  since: '2026-11-01',
  options: { modes: ['merged', 'exact'], away: true, breaks: true, notes: true },
};
const QUERY: TimeQuery = { since: '2026-12-01', until: '2026-12-02', mode: 'merged', away: false, breaks: false, notes: false };
const BLOCK = { date: '2026-12-01', start: '09:00', end: '10:15', type: 'work', title: 'Case 100001', tags: ['sap-100001'], key: 'pc1:2026-12-01:1' };
const DOC = { schema: 'time-blocks/1', source: 'casedesk', tz: 'Europe/Vienna', days: ['2026-12-01', '2026-12-02'], entries: [BLOCK] };

describe('spanDays', () => {
  it('lists the days of a span, both ends included, and refuses what is none', () => {
    expect(spanDays('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(spanDays('2026-12-01', '2026-12-01')).toEqual(['2026-12-01']);
    expect(spanDays('2026-12-02', '2026-12-01')).toBeNull();
    expect(spanDays('2026-02-30', '2026-03-01')).toBeNull();
    expect(spanDays('', '2026-03-01')).toBeNull();
    expect(spanDays('2026-01-01', '2026-03-03')).toHaveLength(MAX_HANDOFF_DAYS);
    expect(spanDays('2026-01-01', '2026-03-04')).toBeNull();
  });
});

describe('judgeHere', () => {
  it('takes the answer of a supplier of calendar entries, field by field', () => {
    expect(judgeHere(HERE)).toEqual({
      from: 'casedesk-web',
      name: 'casedesk',
      since: '2026-11-01',
      options: { modes: ['merged', 'exact'], away: true, breaks: true, notes: true },
    });
    expect(judgeHere({ ...HERE, since: undefined, options: { modes: ['exact'] } })).toMatchObject({ since: null, options: { modes: ['exact'], away: false } });
  });

  it('refuses anything else', () => {
    const no = (over: Record<string, unknown>) => judgeHere({ ...HERE, ...over });
    expect(no({ supplies: 'tasks' })).toBeNull();
    expect(no({ type: 'answer' })).toBeNull();
    expect(no({ from: 'tasks-web' })).toBeNull();
    expect(no({ from: 'Bad Page' })).toBeNull();
    expect(no({ name: '<b>x</b>' })).toBeNull();
    expect(no({ name: 'x'.repeat(41) })).toBeNull();
    expect(no({ since: 'yesterday' })).toBeNull();
    expect(no({ options: { modes: [] } })).toBeNull();
    expect(no({ options: { modes: ['merged', 'merged'] } })).toBeNull();
    expect(no({ options: { modes: ['all'] } })).toBeNull();
    expect(no({ options: { modes: ['merged'], notes: 'yes' } })).toBeNull();
  });
});

describe('judgeSupplied', () => {
  it('takes a document of the days asked for with only what was asked', () => {
    expect(judgeSupplied(DOC, QUERY)).toMatchObject({ source: 'casedesk', entries: [BLOCK] });
    const away = { ...BLOCK, key: 'a', type: 'away', note: 'n' };
    expect(judgeSupplied({ ...DOC, entries: [away] }, { ...QUERY, away: true, notes: true })).not.toBeTypeOf('string');
  });

  it('refuses more than was asked, and what is no document', () => {
    expect(judgeSupplied({ ...DOC, entries: [{ ...BLOCK, date: '2026-12-03' }] }, QUERY)).toBe('entries[0]: a day not asked for');
    expect(judgeSupplied({ ...DOC, days: ['2026-11-30'] }, QUERY)).toBe('a day not asked for: 2026-11-30');
    expect(judgeSupplied({ ...DOC, entries: [{ ...BLOCK, type: 'away' }] }, QUERY)).toBe('entries[0]: time away was not asked for');
    expect(judgeSupplied({ ...DOC, entries: [{ ...BLOCK, type: 'break' }] }, QUERY)).toBe('entries[0]: breaks were not asked for');
    expect(judgeSupplied({ ...DOC, entries: [{ ...BLOCK, note: 'by hand' }] }, QUERY)).toBe('entries[0]: notes were not asked for');
    expect(judgeSupplied({ ...DOC, entries: [{ ...BLOCK, sum: 'ab' }] }, QUERY)).toBe('entries[0]: unknown field');
    expect(judgeSupplied(undefined, QUERY)).toBeTypeOf('string');
  });
});

/** A channel of the test, timers by hand, ids counted. */
function rig() {
  const sent: Record<string, unknown>[] = [];
  const listeners: ((ev: { data: unknown }) => void)[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  let ids = 0;
  const suppliers = timeSuppliers({
    channel: { postMessage: (m) => sent.push(m as Record<string, unknown>), addEventListener: (_t, l) => listeners.push(l) },
    newId: () => `id${++ids}`,
    setTimer: (fn, ms) => {
      timers.set(++next, { fn, ms });
      return next;
    },
    clearTimer: (h) => timers.delete(h as number),
  });
  const deliver = (data: unknown) => listeners.forEach((l) => l({ data }));
  const fire = (ms: number) => [...timers.entries()].filter(([, t]) => t.ms === ms).forEach(([h, t]) => (timers.delete(h), t.fn()));
  return { suppliers, sent, deliver, fire, timers };
}

const CASEDESK: TimeSupplier = { from: 'casedesk-web', name: 'casedesk', since: null, options: { modes: ['merged'], away: false, breaks: false, notes: false } };

describe('timeSuppliers', () => {
  it('asks who supplies calendar entries and takes the answers to its own question within the wait, one per page', async () => {
    const r = rig();
    const found = r.suppliers.find();
    expect(r.sent).toEqual([{ schema: HANDOFF_SCHEMA, from: 'tasks-web', to: '*', id: 'id1', type: 'hello', want: 'time-entries' }]);
    r.deliver({ ...HERE, id: 'id1' });
    r.deliver({ ...HERE, id: 'id1', name: 'second' });
    r.deliver({ ...HERE, id: 'other', from: 'evil-page' });
    r.deliver({ ...HERE, id: 'id1', to: 'casedesk-web', from: 'other-page' });
    r.fire(FIND_MS);
    expect(await found).toEqual([{ from: 'casedesk-web', name: 'casedesk', since: '2026-11-01', options: HERE.options }]);
    // an answer after the wait is not taken
    r.deliver({ ...HERE, id: 'id1', from: 'late-page' });
    expect(r.timers.size).toBe(0);
  });

  it('finds none when no page answers', async () => {
    const r = rig();
    const found = r.suppliers.find();
    r.fire(FIND_MS);
    expect(await found).toEqual([]);
  });

  it('reads the entries of a span from the page it asked, and checks them', async () => {
    const r = rig();
    const got = r.suppliers.fetch(CASEDESK, QUERY);
    expect(r.sent.at(-1)).toEqual({ schema: HANDOFF_SCHEMA, from: 'tasks-web', to: 'casedesk-web', id: 'id1', type: 'read', what: 'time-entries', ...QUERY });
    // the answer of another page, or to another question, is not taken
    r.deliver({ schema: HANDOFF_SCHEMA, to: 'tasks-web', from: 'evil-page', id: 'id1', type: 'answer', ok: true, data: { doc: DOC } });
    r.deliver({ schema: HANDOFF_SCHEMA, to: 'tasks-web', from: 'casedesk-web', id: 'id9', type: 'answer', ok: false, error: { code: 'refused' } });
    r.deliver({ schema: HANDOFF_SCHEMA, to: 'tasks-web', from: 'casedesk-web', id: 'id1', type: 'answer', ok: true, data: { doc: DOC } });
    expect(await got).toMatchObject({ ok: true, doc: { source: 'casedesk', entries: [BLOCK] } });
    expect(r.timers.size).toBe(0);
  });

  it('says why nothing came: a no there, an answer that is more than was asked, no answer, a cancel here', async () => {
    const r = rig();
    const refused = r.suppliers.fetch(CASEDESK, QUERY);
    r.deliver({ schema: HANDOFF_SCHEMA, to: 'tasks-web', from: 'casedesk-web', id: 'id1', type: 'answer', ok: false, error: { code: 'refused', message: 'no' } });
    expect(await refused).toEqual({ ok: false, code: 'refused', message: 'no' });

    const more = r.suppliers.fetch(CASEDESK, QUERY);
    r.deliver({ schema: HANDOFF_SCHEMA, to: 'tasks-web', from: 'casedesk-web', id: 'id2', type: 'answer', ok: true, data: { doc: { ...DOC, entries: [{ ...BLOCK, note: 'x' }] } } });
    expect(await more).toEqual({ ok: false, code: 'invalid_answer', message: 'entries[0]: notes were not asked for' });

    const silent = r.suppliers.fetch(CASEDESK, QUERY);
    r.fire(FETCH_MS);
    expect(await silent).toMatchObject({ ok: false, code: 'timeout' });

    const abort = new AbortController();
    const cancelled = r.suppliers.fetch(CASEDESK, QUERY, abort.signal);
    abort.abort();
    expect(await cancelled).toMatchObject({ ok: false, code: 'aborted' });
    expect(r.timers.size).toBe(0);

    const sent = r.sent.length;
    expect(await r.suppliers.fetch(CASEDESK, { ...QUERY, since: '2026-12-03' })).toMatchObject({ ok: false, code: 'invalid_argument' });
    expect(r.sent.length).toBe(sent);
  });
});
