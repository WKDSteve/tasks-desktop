import { describe, expect, it } from 'vitest';
import type { MilestoneEntry } from './contract';
import { emptyMilestone, formOfMilestone, memberOptions, milestoneDirty, milestoneOp, refusalOf, saidOf } from './milestoneForm';

const entry = {
  id: 'a/m',
  area: 'a',
  slug: 'm',
  title: 'Release',
  status: 'doing',
  due: '2026-05-01',
  close: 'auto',
  includes: ['a/t1', 'a/p1'],
  progress: { members: 2, members_done: 0, done: 0, total: 2 },
  complete: false,
  overdue: false,
  summary: 'What it is for',
  file: 'a/ROADMAP/milestones/m.md',
  etag: 'sha256:1',
  valid: true,
  problems: [],
} as MilestoneEntry;

describe('what the form of a milestone sends', () => {
  it('is a new milestone with the keys that are set', () => {
    const form = { ...emptyMilestone('a'), title: '  Release ' };
    expect(milestoneOp(form, emptyMilestone('a'))).toEqual({ op: 'milestone_new', area: 'a', title: 'Release', status: 'doing', close: 'auto' });
    expect(milestoneOp({ ...form, due: '2026-05-01', includes: ['a/t1'], summary: ' why ', status: 'planning', close: 'manual' }, emptyMilestone('a'))).toEqual({
      op: 'milestone_new',
      area: 'a',
      title: 'Release',
      status: 'planning',
      close: 'manual',
      due: '2026-05-01',
      includes: ['a/t1'],
      summary: 'why',
    });
  });

  it('is only what was changed, on the version that was read; an emptied key is taken away', () => {
    const was = formOfMilestone(entry);
    expect(milestoneOp({ ...was, title: ' Release ' }, was)).toBeNull();
    expect(milestoneOp({ ...was, due: '', summary: ' ', includes: [] }, was)).toEqual({ op: 'milestone_set', id: 'a/m', patch: { due: null, summary: null, includes: null }, if_match: 'sha256:1' });
    expect(milestoneOp({ ...was, includes: ['a/p1', 'a/t1'], status: 'parked' }, was)).toEqual({ op: 'milestone_set', id: 'a/m', patch: { status: 'parked', includes: ['a/p1', 'a/t1'] }, if_match: 'sha256:1' });
  });

  it('knows a form that was touched', () => {
    const was = formOfMilestone(entry);
    expect(milestoneDirty({ ...was, includes: [...was.includes] }, was)).toBe(false);
    for (const change of [{ title: 'x' }, { due: '' }, { status: 'parked' as const }, { close: 'manual' as const }, { summary: '' }, { includes: ['a/t1'] }, { area: 'b' }]) {
      expect(milestoneDirty({ ...was, ...change }, was), JSON.stringify(change)).toBe(true);
    }
  });
});

describe('what the engine refuses', () => {
  const refused = (details: Record<string, unknown> | undefined, message = 'no') => refusalOf({ ok: false, error: { code: 'invalid_argument', message, retryable: false, ...(details ? { details } : {}) } } as never);
  it('is said at the members, at the state, or for the whole form', () => {
    expect(refused({ problems: [{ code: 'milestone-include-unknown', target: 'a/x', message: 'a/x exists nowhere' }] })).toEqual({ field: 'includes', message: 'a/x exists nowhere', ids: ['a/x'] });
    expect(refused({ holding: ['a/t1'] }, 'still has 1')).toEqual({ field: 'status', message: 'still has 1', ids: ['a/t1'] });
    expect(refused({ hint: 'set close: manual to keep it open' }, 'reached again')).toEqual({ field: 'status', message: 'reached again (set close: manual to keep it open)', ids: [] });
    expect(refused(undefined, 'title is too long')).toEqual({ field: null, message: 'title is too long', ids: [] });
  });
  it('is nothing when it went through', () => {
    expect(refusalOf({ ok: true } as never)).toBeNull();
    expect(refusalOf(undefined)).toBeNull();
  });
});

describe('the choice of members', () => {
  it('names what each is, those of the area first, each id once', () => {
    const options = memberOptions(
      [
        { id: 'b/p', title: 'Plan', kind: 'Plan' },
        { id: 'a/t', title: '', kind: 'Task', area: 'a' },
        { id: 'b/p', title: 'Again', kind: 'Task' },
      ],
      'a',
    );
    expect(options).toEqual([
      { value: 'b/p', label: 'Plan', detail: 'Plan · b/p' },
      { value: 'a/t', label: 'a/t', detail: 'Task · a/t', near: true },
    ]);
  });
});

describe('the words of a refusal', () => {
  const said = (message: string, id: string | undefined, title: string) => saidOf({ field: null, message, ids: [] }, id, title);
  it('name the milestone by its title, and no other one', () => {
    expect(said('a/x still has 1 member, a/x-2 and a/x/y and b/a/x and a/x.y have none; close a/x.', 'a/x', 'Release $& 1')).toBe(
      '"Release $& 1" still has 1 member, a/x-2 and a/x/y and b/a/x and a/x.y have none; close "Release $& 1".',
    );
    expect(said('axb and a.b', 'a.b', 'T')).toBe('axb and "T"');
  });
  it('stay as they are for a milestone that has no id or no title yet', () => {
    expect(said('a/x is taken', undefined, 'T')).toBe('a/x is taken');
    expect(said('a/x is taken', 'a/x', ' ')).toBe('a/x is taken');
  });
});
