import { describe, expect, it } from 'vitest';
import type { PathDocument, PathLevel, PathNode } from './contract';
import { readXp, sameLevel, samePoint, xpOpOf, xpRows } from './pathXp';

const node = (index: number, more: Partial<PathNode> = {}): PathNode =>
  ({ index, line: index, depth: 0, children: 0, mark: ' ', derived: 'open', closed: false, label: `Punkt ${index}`, ...more }) as unknown as PathNode;
const level = (ref: string, more: Partial<PathLevel> = {}): PathLevel => ({ ref, line: 1, kind: 'xp', threshold: 50, given: false, reached: false, ...more }) as PathLevel;
const doc = (nodes: PathNode[], levels: PathLevel[] = [], etag = 'e1') => ({ nodes, levels, path: { id: 'a/p', etag } }) as unknown as PathDocument;

describe('readXp', () => {
  it('keeps whole XP with their reason and one-line rewards, each once, and leaves out the rest', () => {
    expect(
      readXp({
        points: [
          { point: '2', xp: 15, why: ' Kurz. ' },
          { point: '2', xp: 20 },
          { point: '3', xp: 5, why: 'a\nb' },
          { point: '4', xp: 1.5 },
          { point: '5', xp: -1 },
          { point: '6', xp: '7' },
          { point: 7, xp: 7 },
          { point: '#8', xp: 7 },
          null,
        ],
        rewards: [{ level: '1', reward: ' Eis ' }, { level: '1', reward: 'Kino' }, { level: 'done', reward: 'a\nb' }, { level: 2, reward: 'x' }, 'x'],
      }),
    ).toEqual({ points: [{ index: 2, xp: 15, why: 'Kurz.' }, { index: 3, xp: 5 }], rewards: [{ ref: '1', reward: 'Eis' }] });
    for (const bad of [undefined, null, {}, [], { points: 'x', rewards: 5 }, { points: [{}] }]) expect(readXp(bad)).toBeNull();
  });
});

describe('xpRows', () => {
  it('fills the values in unticked, in the order of the path, without what the path does not have', () => {
    const d = doc([node(1), node(2)], [level('1'), level('done', { kind: 'done' })]);
    const rows = xpRows(d, {
      points: [{ index: 9, xp: 1 }, { index: 2, xp: 20, why: 'Lang.' }, { index: 1, xp: 5 }],
      rewards: [{ ref: 'done', reward: 'Kino' }, { ref: '7', reward: 'x' }],
    });
    expect(rows.points.map((r) => [r.target.index, r.value, r.on, r.why])).toEqual([
      [1, '5', false, undefined],
      [2, '20', false, 'Lang.'],
    ]);
    expect(rows.rewards.map((r) => [r.target.ref, r.value, r.on])).toEqual([['done', 'Kino', false]]);
  });
});

describe('xpRows, what the engine would refuse', () => {
  it('offers nothing for a point with children, a point that is a task, or a reward that is granted', () => {
    const d = doc([node(1, { children: 1 }), node(2, { promoted: 'a/t' }), node(3)], [level('1', { given: true }), level('2')]);
    const rows = xpRows(d, {
      points: [1, 2, 3].map((index) => ({ index, xp: 5 })),
      rewards: [{ ref: '1', reward: 'x' }, { ref: '2', reward: 'y' }],
    });
    expect(rows.points.map((r) => r.target.index)).toEqual([3]);
    expect(rows.rewards.map((r) => r.target.ref)).toEqual(['2']);
  });
});

describe('the point and the level of a row, once the path was read again', () => {
  it('finds a point by its key wherever it stands now, one without a key only at its place with its text', () => {
    const keyed = node(1, { key: 'k' });
    expect(samePoint([node(1), node(2, { key: 'k', label: 'neu' })], keyed)?.index).toBe(2);
    expect(samePoint([node(1)], keyed)).toBeUndefined();
    expect(samePoint([node(1), node(2)], node(2))?.index).toBe(2);
    expect(samePoint([node(1), node(2, { label: 'ein anderer' })], node(2))).toBeUndefined();
    expect(samePoint([node(1, { children: 2 })], node(1))).toBeUndefined();
    expect(samePoint([node(1, { promoted: 'a/t' })], node(1))).toBeUndefined();
  });

  it('finds a level by its place and threshold while its reward is not granted', () => {
    expect(sameLevel([level('1')], level('1'))).toBeDefined();
    expect(sameLevel([level('1', { threshold: 60 })], level('1'))).toBeUndefined();
    expect(sameLevel([level('1', { given: true })], level('1'))).toBeUndefined();
    expect(sameLevel(undefined, level('1'))).toBeUndefined();
  });
});

describe('xpOpOf', () => {
  const nodes = [node(1, { key: 'a' }), node(2), node(3)];
  const levels = [level('1'), level('done', { kind: 'done' })];
  const rows = () => xpRows(doc(nodes, levels), { points: [1, 2, 3].map((index) => ({ index, xp: index * 5 })), rewards: [{ ref: '1', reward: 'Eis' }, { ref: 'done', reward: 'Kino' }] });

  it('writes the ticked values as typed, in one operation on the version read last', () => {
    const { points, rewards } = rows();
    points[0]!.on = true;
    points[1]!.on = true;
    points[1]!.value = ' 12 ';
    rewards[1]!.on = true;
    expect(xpOpOf(doc(nodes, levels, 'e2'), points, rewards)).toEqual({
      op: 'path_xp',
      id: 'a/p',
      points: { a: 5, '#2': 12 },
      rewards: { done: 'Kino' },
      if_match: 'e2',
    });
  });

  it('names the first ticked value that cannot be written, and does not mind an unticked one', () => {
    const { points, rewards } = rows();
    points[0]!.value = 'viel';
    points[2]!.value = '';
    points[2]!.on = true;
    expect(xpOpOf(doc(nodes, levels), points, rewards)).toEqual({ invalid: { list: 'points', row: 2 } });
    points[2]!.on = false;
    rewards[0]!.on = true;
    rewards[0]!.value = '  ';
    expect(xpOpOf(doc(nodes, levels), points, rewards)).toEqual({ invalid: { list: 'rewards', row: 0 } });
  });

  it('leaves out what is gone; nothing left is no operation', () => {
    const { points, rewards } = rows();
    expect(xpOpOf(doc(nodes, levels), points, rewards)).toBeNull();
    points[1]!.on = true;
    points[1]!.value = 'egal';
    rewards[0]!.on = true;
    expect(xpOpOf(doc([nodes[0]!], [level('1', { given: true })]), points, rewards)).toBeNull();
  });
});
