import { describe, expect, it } from 'vitest';
import { ApiError, type Op } from './api';
import { make, snapshot } from './appDouble';
import type { Result, TaskEntry } from './contract';

// What the page does for the working order beside showing it: the dry run of a move (how many files, or the engine's
// reason), the write with its way back for every file, and a way back of which one file changed meanwhile.

const task = (slug: string): TaskEntry => ({ id: `pub/${slug}`, area: 'pub', slug, title: slug, status: 'open', etag: `e-${slug}` }) as unknown as TaskEntry;
const MOVE: Op = { op: 'reorder', id: 'pub/a', after: 'pub/b', basis: 'work_order', area: 'pub', if_match: 'e-a' };

async function ready(readOnly = false) {
  const m = make({ token: 't', ...(readOnly ? { readOnly: true } : {}) });
  m.hub.capabilities = ['ops', 'reorder', 'work_order', 'reorder_basis', 'reorder_area'];
  m.hub.doc = snapshot([task('a'), task('b'), task('c')], 'rev:1');
  await m.app.start(null);
  m.app.setLang('en');
  return m;
}

const answer = (results: Record<string, unknown>[], dry = false): Result =>
  ({ kind: 'tasks.result', ok: results.every((r) => r['ok'] !== false), dry_run: dry, results: results.map((r, i) => ({ n: i + 1, ok: true, ...r })) }) as unknown as Result;

describe('the working order in the page', () => {
  it('asks a move as a dry run and tells how many files it would write', async () => {
    const m = await ready();
    m.hub.next_ops = answer([{ op: 'reorder', id: 'pub/a', outcome: 'would_change', writes: 23 }], true);
    expect(await m.app.previewOrderMove(MOVE)).toEqual({ ok: true, writes: 23 });
    expect(m.hub.sent.at(-1)).toMatchObject({ dry_run: true, ops: [MOVE] });
    m.app.stop();
  });

  it('tells the reason of the engine when the place cannot be taken', async () => {
    const m = await ready();
    m.hub.next_ops = answer([{ op: 'reorder', ok: false, outcome: 'failed', error: { code: 'invalid_argument', message: 'pub/a waits for pub/b', retryable: false } }], true);
    expect(await m.app.previewOrderMove(MOVE)).toEqual({ ok: false, message: 'pub/a waits for pub/b' });
    m.app.stop();
  });

  it('asks nothing in a vault that is read only, and says so', async () => {
    const m = await ready(true);
    const before = m.hub.sent.length;
    expect(await m.app.previewOrderMove(MOVE)).toBeNull();
    expect(await m.app.moveInOrder(MOVE)).toBeNull();
    expect(m.hub.sent.length).toBe(before);
    expect(m.app.toast?.kind).toBe('error');
    m.app.stop();
  });

  it('says a hub that does not answer the dry run, and gives no answer', async () => {
    const m = await ready();
    m.hub.next_ops = new ApiError(503, 'engine_unavailable', 'no engine');
    expect(await m.app.previewOrderMove(MOVE)).toBeNull();
    expect(m.app.toast?.kind).toBe('error');
    m.app.stop();
  });

  it('takes a move that numbered its neighbours back file by file', async () => {
    const m = await ready();
    m.hub.next_ops = answer([
      {
        op: 'reorder',
        id: 'pub/a',
        outcome: 'changed',
        writes: 3,
        restore: [
          { op: 'set', id: 'pub/a', patch: { order: null }, if_match: 'n-a' },
          { op: 'set', id: 'pub/b', patch: { order: null }, if_match: 'n-b' },
          { op: 'set', id: 'pub/c', patch: { order: 7 }, if_match: 'n-c' },
        ],
      },
    ]);
    await m.app.moveInOrder(MOVE);
    expect(m.app.toast?.undo?.map((o) => (o.op === 'set' ? o.id : ''))).toHaveLength(3);
    // one of the three changed meanwhile: the engine takes the two others back and refuses the one
    m.hub.next_ops = answer([
      { op: 'set', id: 'pub/c', outcome: 'changed' },
      { op: 'set', id: 'pub/b', ok: false, outcome: 'failed', error: { code: 'conflict', message: 'changed', retryable: false } },
      { op: 'set', id: 'pub/a', outcome: 'changed' },
    ]);
    await m.app.undo();
    expect(m.hub.sent.at(-1)!.ops).toHaveLength(3);
    expect(m.app.toast?.kind).toBe('error');
    expect(m.app.toast?.text).toBe('Undone for 2. Changed meanwhile and left as it is: pub/b.');
    m.app.stop();
  });

  it('keeps the plain words when the one file of a way back changed', async () => {
    const m = await ready();
    m.hub.next_ops = answer([{ op: 'set', id: 'pub/a', outcome: 'changed', inverse: { op: 'set', id: 'pub/a', patch: { prio: null }, if_match: 'n-a' } }]);
    await m.app.write([{ op: 'set', id: 'pub/a', patch: { prio: 1 } }]);
    m.hub.next_ops = answer([{ op: 'set', id: 'pub/a', ok: false, outcome: 'failed', error: { code: 'conflict', message: 'changed', retryable: false } }]);
    await m.app.undo();
    expect(m.app.toast?.text).toContain('changed meanwhile');
    expect(m.app.toast?.text).not.toContain('Undone for');
    m.app.stop();
  });
});
