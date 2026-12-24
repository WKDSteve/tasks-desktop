// The claims in the page as a whole: a claimed task shows as doing (shownStatus) on the board, in the counts and the
// filter, while every write keeps the file's status.

import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { make, snapshot } from './appDouble';
import type { TaskEntry } from './contract';
import { task } from './fixtures';

const until = '2099-01-01T00:00:00Z';
const claim = (by: string, expired = false) => ({
  by,
  since: '2026-01-01T00:00:00Z',
  until: expired ? '2026-01-02T00:00:00Z' : until,
  expired,
});

async function ready(tasks: TaskEntry[], capabilities: string[] | null = null) {
  const m = make({ token: 't' });
  m.hub.capabilities = capabilities;
  m.hub.doc = snapshot(tasks);
  await m.app.start(null);
  expect(m.app.phase).toBe('ready');
  m.app.stop();
  return m;
}

const card = (id: string, status: TaskEntry['status'], extra: Partial<TaskEntry> = {}) =>
  task(id, { etag: `e-${id}`, status, group: `${String(status)}|1`, ...extra } as Partial<TaskEntry>);

describe('a claimed task on the board', () => {
  it('stands in the doing column though its file says open, and goes back when the claim ran out', async () => {
    const { app } = await ready([card('pub/held', 'open', { claim: claim('cdx:abc') }), card('pub/ran', 'open', { claim: claim('cdx:abc', true) })]);
    expect(app.board.doing.map((t) => t.id)).toEqual(['pub/held']);
    expect(app.board.open.map((t) => t.id)).toEqual(['pub/ran']);
  });

  it('is not moved to another column while the claim holds: nothing is written, the holder is named', async () => {
    const { app, hub } = await ready([card('pub/held', 'open', { title: 'Held', claim: claim('cdx:abc') })]);
    await app.dropOnColumn('pub/held', 'open');
    await app.dropOnColumn('pub/held', 'parked');
    // Left of doing there is no column.
    await app.shiftColumn('pub/held', -1);
    expect(hub.sent).toHaveLength(0);
    expect(app.toast).toMatchObject({ kind: 'error' });
    expect(app.toast?.text).toContain('cdx:abc');
    // To doing it already stands: nothing to say, nothing to write.
    app.dismissToast();
    await app.dropOnColumn('pub/held', 'doing');
    expect(hub.sent).toHaveLength(0);
    expect(app.toast).toBeNull();
  });

  it('can still go to decision (the one status a claim does not cover), with the file status written', async () => {
    const { app, hub } = await ready([card('pub/held', 'open', { claim: claim('cdx:abc') })]);
    // The key L goes from doing (where the claim shows it) to the column right of it, decision.
    await app.shiftColumn('pub/held', 1);
    expect(hub.sent[0]?.ops).toEqual([{ op: 'set', id: 'pub/held', patch: { status: 'decision' }, if_match: 'e-pub/held' }]);
  });

  it('moves freely once the claim ran out', async () => {
    const { app, hub } = await ready([card('pub/ran', 'open', { claim: claim('cdx:abc', true) })]);
    await app.dropOnColumn('pub/ran', 'parked');
    expect(hub.sent[0]?.ops[0]).toMatchObject({ patch: { status: 'parked' } });
  });
});

describe('a write on a claimed task', () => {
  it('says the name of this browser on a task it holds itself, else the engine takes the claim for a foreign one', async () => {
    const { app, hub } = await ready([card('pub/mine', 'open', { claim: claim('me@pc') }), card('pub/free', 'open')]);
    app.setClaimName('me@pc');
    await app.write([
      { op: 'set', id: 'pub/mine', patch: { prio: 1 } },
      { op: 'set', id: 'pub/free', patch: { prio: 1 } },
    ]);
    expect(hub.sent[0]?.ops).toEqual([
      { op: 'set', id: 'pub/mine', patch: { prio: 1 }, by: 'me@pc' },
      { op: 'set', id: 'pub/free', patch: { prio: 1 } },
    ]);
  });

  it('says no name on a claim of somebody else, on one that ran out, and without a name', async () => {
    const { app, hub } = await ready([card('pub/theirs', 'open', { claim: claim('cdx:abc') }), card('pub/ran', 'open', { claim: claim('me@pc', true) }), card('pub/mine', 'open', { claim: claim('me@pc') })]);
    app.setClaimName('me@pc');
    await app.write([{ op: 'append_note', id: 'pub/theirs', text: 'n' }, { op: 'append_note', id: 'pub/ran', text: 'n' }]);
    app.setClaimName('');
    await app.write([{ op: 'append_note', id: 'pub/mine', text: 'n' }]);
    expect(hub.sent).toHaveLength(2);
    expect(hub.sent.flatMap((r) => r.ops).filter((op) => 'by' in op)).toEqual([]);
  });
});

describe('finishing a claimed task', () => {
  it('asks under the own name for a task this browser holds, so that the engine lets it be finished', async () => {
    const { app, hub } = await ready([card('pub/mine', 'open', { claim: claim('me@pc') }), card('pub/free', 'open'), card('pub/theirs', 'open', { claim: claim('cdx:abc') })]);
    app.setClaimName('me@pc');
    for (const id of ['pub/mine', 'pub/free', 'pub/theirs']) await app.startFinish(id);
    expect(hub.previewsAsked).toEqual([{ id: 'pub/mine', by: 'me@pc' }, { id: 'pub/free', by: '' }, { id: 'pub/theirs', by: '' }]);
  });

  it('names the holder when the engine refuses a task somebody else holds, and only then', async () => {
    const { app, hub } = await ready([card('pub/theirs', 'open', { claim: claim('cdx:abc') }), card('pub/free', 'open')]);
    app.setClaimName('me@pc');
    hub.previewError = new ApiError(409, 'conflict', 'claimed');
    await app.startFinish('pub/theirs');
    expect(app.finishing).toBeNull();
    expect(app.toast?.text).toContain('cdx:abc');
    await app.startFinish('pub/free');
    expect(app.toast?.text).toContain('conflict');
  });
});

describe('renewing a claim', () => {
  it('sends the own claim again with renew, and nothing for one that is not (or no longer) the own', async () => {
    const { app, hub } = await ready([
      card('pub/mine', 'open', { claim: claim('me@pc') }),
      card('pub/ran', 'open', { claim: claim('me@pc', true) }),
      card('pub/theirs', 'open', { claim: claim('cdx:abc') }),
      card('pub/free', 'open'),
    ]);
    app.setClaimName('me@pc');
    for (const id of ['pub/ran', 'pub/theirs', 'pub/free', 'pub/mine']) await app.renewClaim(id);
    expect(hub.sent.map((r) => r.ops)).toEqual([[{ op: 'claim', id: 'pub/mine', by: 'me@pc', renew: true }]]);
  });
});

describe('the action claim', () => {
  it('takes a free task under the name of this browser, and one whose claim ran out', async () => {
    const { app, hub } = await ready([card('pub/free', 'open'), card('pub/ran', 'open', { claim: claim('cdx:abc', true) })]);
    app.setClaimName('me@pc');
    await app.toggleClaim('pub/free');
    await app.toggleClaim('pub/ran');
    expect(hub.sent.map((r) => r.ops)).toEqual([[{ op: 'claim', id: 'pub/free', by: 'me@pc' }], [{ op: 'claim', id: 'pub/ran', by: 'me@pc' }]]);
  });

  it('gives back a claim of this name', async () => {
    const { app, hub } = await ready([card('pub/mine', 'open', { claim: claim('me@pc') })]);
    app.setClaimName('me@pc');
    await app.toggleClaim('pub/mine');
    expect(hub.sent[0]?.ops).toEqual([{ op: 'release', id: 'pub/mine', by: 'me@pc' }]);
  });

  it('does not pass over a claim of somebody else: nothing is sent, the holder and the end are named', async () => {
    const { app, hub } = await ready([card('pub/theirs', 'open', { title: 'Theirs', claim: claim('cdx:abc') })]);
    app.setClaimName('me@pc');
    await app.toggleClaim('pub/theirs');
    expect(hub.sent).toHaveLength(0);
    expect(app.toast?.kind).toBe('error');
    expect(app.toast?.text).toContain('cdx:abc');
    expect(app.toast?.text).toContain(until);
  });

  it('without a name says where it is set, and sends nothing', async () => {
    const { app, hub } = await ready([card('pub/free', 'open')]);
    await app.toggleClaim('pub/free');
    expect(hub.sent).toHaveLength(0);
    // The page speaks German unless told otherwise: the words of the options, as the field there is named.
    expect(app.toast?.text).toContain('Mein Name für Claims');
  });

  it('is not there when the engine keeps no claims', async () => {
    const { app, hub } = await ready([card('pub/free', 'open')], ['reorder']);
    app.setClaimName('me@pc');
    expect(app.canClaim).toBe(false);
    await app.toggleClaim('pub/free');
    expect(hub.sent).toHaveLength(0);
  });
});
