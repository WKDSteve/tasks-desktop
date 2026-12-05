import { describe, expect, it } from 'vitest';
import type { FinishedItem, TaskEntry } from './contract';
import { task } from './fixtures';
import { actualBars, actualRows } from './timelineActual';

const TODAY = '2026-11-18';
const open = (id: string, over: Partial<TaskEntry> = {}): TaskEntry => task(id, { title: id, ...over }) as TaskEntry;
const done = (id: string, over: Partial<FinishedItem> = {}): FinishedItem => ({
  id,
  area: id.split('/')[0]!,
  slug: id.split('/')[1]!,
  title: id,
  tags: [],
  file: `${id}.md`,
  ...over,
});

describe('actualBars', () => {
  it('runs a finished task from made to finished and an open one from made to today', () => {
    const { bars, missing } = actualBars(
      [open('a/open', { created: '2026-11-08T09:00:00Z', start: '2026-11-10', due: '2026-11-12' })],
      [done('a/done', { created: '2026-11-01', done: '2026-11-04' })],
      'both',
      TODAY,
    );
    expect(missing).toBe(0);
    expect(bars.map((b) => [b.id, b.from, b.to, b.days, b.done])).toEqual([
      ['a/open', '2026-11-08', TODAY, 10, false],
      ['a/done', '2026-11-01', '2026-11-04', 3, true],
    ]);
    // the plan above the open one, and its due day has passed
    expect(bars[0]!.planned).toEqual({ from: '2026-11-10', to: '2026-11-12' });
    expect(bars[0]!.late).toBe(true);
    expect(bars[1]!.planned).toBeUndefined();
  });

  it('keeps to the span chosen and counts what has no day it was made', () => {
    const open1 = [open('a/o'), open('a/p', { created: '2026-11-01' })];
    const finished1 = [done('a/d', { created: '2026-11-01', done: '2026-11-02' }), done('a/e', { done: '2026-11-02' })];
    expect(actualBars(open1, finished1, 'open', TODAY).bars.map((b) => b.id)).toEqual(['a/p']);
    expect(actualBars(open1, finished1, 'open', TODAY).missing).toBe(1);
    expect(actualBars(open1, finished1, 'finished', TODAY).bars.map((b) => b.id)).toEqual(['a/d']);
    expect(actualBars(open1, finished1, 'both', TODAY).missing).toBe(2);
  });

  it('never runs a bar backwards, and a parked task is not late', () => {
    const { bars } = actualBars(
      [open('a/future', { created: '2026-12-01' }), open('a/parked', { created: '2026-11-01', due: '2026-11-02', status: 'parked' })],
      [done('a/odd', { created: '2026-11-05', done: '2026-11-03' })],
      'both',
      TODAY,
    );
    expect(bars.map((b) => [b.id, b.from, b.to, b.days])).toEqual([
      ['a/future', '2026-12-01', '2026-12-01', 0],
      ['a/parked', '2026-11-01', TODAY, 17],
      ['a/odd', '2026-11-05', '2026-11-05', 0],
    ]);
    expect(bars[1]!.late).toBe(false);
  });
});

describe('actualBars from the day begun (started)', () => {
  it('begins a bar on the day begun, and counts the tasks never begun instead of drawing them', () => {
    const { bars, missing, unstarted } = actualBars(
      [open('a/doing', { created: '2026-11-01', started: '2026-11-10' }), open('a/waiting', { created: '2026-11-02' })],
      [done('a/done', { created: '2026-10-01', started: '2026-10-20', done: '2026-10-25' }), done('a/old', { created: '2026-10-01', done: '2026-10-05' })],
      'both',
      TODAY,
      'started',
    );
    expect(bars.map((b) => [b.id, b.from, b.to, b.days])).toEqual([
      ['a/doing', '2026-11-10', TODAY, 8],
      ['a/done', '2026-10-20', '2026-10-25', 5],
    ]);
    expect([missing, unstarted]).toEqual([0, 2]);
    // by the day made the same tasks all have a bar, from the day made
    const made = actualBars(
      [open('a/doing', { created: '2026-11-01', started: '2026-11-10' })],
      [done('a/done', { created: '2026-10-01', started: '2026-10-20', done: '2026-10-25' })],
      'both',
      TODAY,
    );
    expect(made.bars.map((b) => b.from)).toEqual(['2026-11-01', '2026-10-01']);
    expect(made.unstarted).toBe(0);
  });
  it('draws the plan above a finished task too, late when it was finished after its due day', () => {
    const { bars } = actualBars(
      [],
      [
        done('a/late', { created: '2026-10-01', done: '2026-10-25', start: '2026-10-05', due: '2026-10-20' }),
        done('a/kept', { created: '2026-10-01', done: '2026-10-15', due: '2026-10-20' }),
      ],
      'finished',
      TODAY,
    );
    expect(bars.map((b) => [b.id, b.planned, b.late])).toEqual([
      ['a/late', { from: '2026-10-05', to: '2026-10-20' }, true],
      ['a/kept', { from: '2026-10-20', to: '2026-10-20' }, false],
    ]);
  });
});

describe('actualRows', () => {
  it('groups by plan (without a plan last) or by area, the earlier made first', () => {
    const { bars } = actualBars(
      [open('b/x', { created: '2026-11-05', plan: 'b/p' }), open('a/y', { created: '2026-11-03' })],
      [done('a/z', { created: '2026-11-01', done: '2026-11-02', plan: 'b/p' })],
      'both',
      TODAY,
    );
    const byPlan = actualRows(bars, 'plan', 'No plan');
    expect(byPlan.map((r) => (r.type === 'group' ? `[${r.label} ${r.count}]` : r.bar.id))).toEqual(['[b/p 2]', 'a/z', 'b/x', '[No plan 1]', 'a/y']);
    const byArea = actualRows(bars, 'area', 'No plan');
    expect(byArea.map((r) => (r.type === 'group' ? `[${r.label}]` : r.bar.id))).toEqual(['[a]', 'a/z', 'a/y', '[b]', 'b/x']);
  });
});
