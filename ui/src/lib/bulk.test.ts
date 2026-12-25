import { describe, expect, it } from 'vitest';
import type { TaskEntry } from './contract';
import {
  BULK_MAX,
  bulkMoveOps,
  bulkSetOps,
  classChange,
  editedTags,
  followMoves,
  isApplyKey,
  markAll,
  marksKeyOf,
  moveChecks,
  moveOrder,
  carryVersions,
  moveUndo,
  pruneMarks,
  toggleMark,
  unmarkAll,
  packetsOf,
  rangeOf,
  MOVE_MAX,
} from './bulk';

const task = (id: string, etag?: string) => ({ id, ...(etag ? { etag } : {}) }) as unknown as TaskEntry;

describe('marks', () => {
  it('toggles and keeps the order', () => {
    expect(toggleMark(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleMark(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('has no limit: a copy or an export takes as many as there are', () => {
    const many = Array.from({ length: BULK_MAX * 3 }, (_, i) => `t${i}`);
    expect(toggleMark(many, 'one-more')).toHaveLength(BULK_MAX * 3 + 1);
    expect(markAll([], many)).toEqual(many);
    expect(markAll(['a'], ['a', 'b'])).toEqual(['a', 'b']);
    expect(unmarkAll(['a', 'b', 'c'], ['b', 'x'])).toEqual(['a', 'c']);
  });

  it('forgets a task that is gone', () => {
    expect(pruneMarks(['a', 'gone', 'b'], [task('a'), task('b')])).toEqual(['a', 'b']);
  });
});

describe('isApplyKey', () => {
  it('is Enter, and not the Enter that confirms an input method', () => {
    expect(isApplyKey({ key: 'Enter' })).toBe(true);
    expect(isApplyKey({ key: 'Enter', isComposing: false })).toBe(true);
    expect(isApplyKey({ key: 'Enter', isComposing: true })).toBe(false);
    expect(isApplyKey({ key: 'a' })).toBe(false);
  });
});

describe('bulkSetOps', () => {
  it('is one set per marked task, each with its own version', () => {
    const ops = bulkSetOps([task('a', 'e1'), task('b'), task('c', 'e3')], ['c', 'a', 'b', 'gone'], {
      status: 'doing',
    });
    expect(ops).toEqual([
      { op: 'set', id: 'c', patch: { status: 'doing' }, if_match: 'e3' },
      { op: 'set', id: 'a', patch: { status: 'doing' }, if_match: 'e1' },
      { op: 'set', id: 'b', patch: { status: 'doing' } },
    ]);
  });

  it('works the tags out for each task from the tags it has', () => {
    const tagged = (id: string, tags: string[], etag: string) => ({ id, tags, etag }) as unknown as TaskEntry;
    const ops = bulkSetOps(
      [tagged('a', ['x', 'y'], 'e1'), tagged('b', ['y'], 'e2'), tagged('c', [], 'e3'), tagged('d', ['z'], 'e4')],
      ['a', 'b', 'c', 'd'],
      { effort: 'S' },
      { add: ['n'], remove: ['y'] },
    );
    expect(ops.map((o) => o.patch)).toEqual([
      { effort: 'S', tags: ['x', 'n'] },
      { effort: 'S', tags: ['n'] },
      { effort: 'S', tags: ['n'] },
      { effort: 'S', tags: ['z', 'n'] },
    ]);
  });

  it('takes the key away when no tag is left, and leaves out a task that has what was asked for', () => {
    const tagged = (id: string, tags: string[]) => ({ id, tags }) as unknown as TaskEntry;
    const ops = bulkSetOps([tagged('a', ['y']), tagged('b', ['n', 'm'])], ['a', 'b'], {}, { add: ['n'], remove: ['y'] });
    // b has n already and no y: nothing to write for it.
    expect(ops).toEqual([{ op: 'set', id: 'a', patch: { tags: ['n'] } }]);
    expect(bulkSetOps([tagged('a', ['y'])], ['a'], {}, { add: [], remove: ['y'] })[0]?.patch).toEqual({ tags: null });
    expect(editedTags(undefined, { add: [], remove: ['q'] })).toBeNull();
    // Removed first, then added: a tag in both stays.
    expect(editedTags(['t'], { add: ['t'], remove: ['t'] })).toBeNull();
  });

  it('does not share the patch between the operations', () => {
    const ops = bulkSetOps([task('a'), task('b')], ['a', 'b'], { tags: ['x'] });
    expect(ops[0]?.patch).not.toBe(ops[1]?.patch);
  });
});

describe('moving the marked tasks', () => {
  const at = (id: string, area: string, etag?: string, status = 'open') =>
    ({ id, area, status, ...(etag ? { etag } : {}) }) as unknown as TaskEntry;
  const tasks = [at('a/one', 'a', 'e1'), at('b/two', 'b', 'e2'), at('a/three', 'a'), at('a/four', 'a', 'e4', 'done')];

  it('is one move_area for each marked task with the version that was shown, in the order of the marks', () => {
    expect(bulkMoveOps(tasks, ['a/three', 'a/one'], 'c')).toEqual([
      { op: 'move_area', id: 'a/three', to_area: 'c' },
      { op: 'move_area', id: 'a/one', to_area: 'c', if_match: 'e1' },
    ]);
  });

  it('leaves out a task in that area already, a finished one and a mark with no task', () => {
    expect(bulkMoveOps(tasks, ['b/two', 'a/four', 'gone/x', 'a/one'], 'b')).toEqual([
      { op: 'move_area', id: 'a/one', to_area: 'b', if_match: 'e1' },
    ]);
  });

  it('reads the dry run per move: the new id, the reasons, the places that follow, a refusal', () => {
    const ops = bulkMoveOps(tasks, ['a/one', 'a/three', 'b/two'], 'c');
    expect(
      moveChecks(ops, [
        { n: 1, move: { new_id: 'c/one', conflicts: [], references: [{ id: 'b/two' }, { path: 'doc.md' }] } },
        { n: 2, move: { new_id: 'c/three', conflicts: [{ message: 'c/three is an open task already' }], references: [] } },
        { n: 3, error: { message: 'unknown area: c' } },
      ]),
    ).toEqual([
      { id: 'a/one', newId: 'c/one', reasons: [], references: 2, namedBy: ['b/two'] },
      { id: 'a/three', newId: 'c/three', reasons: ['c/three is an open task already'], references: 0, namedBy: [] },
      { id: 'b/two', newId: '', reasons: ['unknown area: c'], references: 0, namedBy: [] },
    ]);
  });

  it('refuses the second of two moves to the same new id: asked in two requests, the engine saw only one of them each', () => {
    const ops = ['a/one', 'b/one', 'd/one'].map((id) => ({ op: 'move_area' as const, id, to_area: 'c' }));
    const free = (n: number) => ({ n, move: { new_id: 'c/one', conflicts: [], references: [] } });
    const blocked = { n: 1, move: { new_id: 'c/one', conflicts: [{ message: 'no' }], references: [] } };
    const why = (from: string) => `c/one is the target of another move of this request (${from})`;
    expect(moveChecks(ops, [free(1), free(2), free(3)]).map((c) => c.reasons)).toEqual([[], [why('a/one')], [why('a/one')]]);
    // A move that is not made takes nothing.
    expect(moveChecks(ops, [blocked, free(2), free(3)]).map((c) => c.reasons)).toEqual([['no'], [], [why('b/one')]]);
  });

  it('moves a task that names another marked one before it (its version would be gone otherwise)', () => {
    const check = (id: string, namedBy: string[]) => ({ id, newId: `c/${id}`, reasons: [], references: 0, namedBy });
    const ops = [{ id: 'two' }, { id: 'one' }, { id: 'three' }];
    // one names two (after: [two]): moving two rewrites one, so one goes first
    expect(moveOrder(ops, [check('two', ['one', 'plan/x']), check('one', []), check('three', [])]).map((o) => o.id)).toEqual([
      'one',
      'two',
      'three',
    ]);
    // a chain: three names two, two names one
    expect(
      moveOrder([{ id: 'one' }, { id: 'two' }, { id: 'three' }], [check('one', ['two']), check('two', ['three']), check('three', [])]).map(
        (o) => o.id,
      ),
    ).toEqual(['three', 'two', 'one']);
    // nothing names anything: the order stays; a circle keeps the order too and ends
    expect(moveOrder(ops, [check('two', []), check('one', []), check('three', [])])).toEqual(ops);
    expect(moveOrder(ops, [check('two', ['one']), check('one', ['two']), check('three', [])]).map((o) => o.id)).toEqual([
      'three',
      'two',
      'one',
    ]);
  });

  it('takes a batch of moves back in an order that works, without a version a later move of the batch made stale', () => {
    // one names two; one moved first, then two (which rewrote one's file)
    const back = moveUndo([
      { n: 1, ok: true, outcome: 'moved', inverse: { op: 'move_area', id: 'c/one', to_area: 'a', if_match: 'e1' }, rewritten: [] },
      {
        n: 2,
        ok: true,
        outcome: 'moved',
        inverse: { op: 'move_area', id: 'c/two', to_area: 'a', if_match: 'e2' },
        rewritten: [{ id: 'c/one' }],
      },
      { n: 3, ok: false },
    ]);
    // one goes back first (it names two), and without the version its own move left (two's move changed the file)
    expect(back).toEqual([
      { op: 'move_area', id: 'c/one', to_area: 'a' },
      { op: 'move_area', id: 'c/two', to_area: 'a', if_match: 'e2' },
    ]);
    // nothing rewritten in between: every inverse keeps its version
    expect(
      moveUndo([{ n: 1, ok: true, outcome: 'moved', inverse: { op: 'move_area', id: 'c/x', to_area: 'a', if_match: 'ex' } }]),
    ).toEqual([{ op: 'move_area', id: 'c/x', to_area: 'a', if_match: 'ex' }]);
    // a move without a way back: no undo at all rather than half of one
    expect(moveUndo([{ n: 1, ok: true, outcome: 'moved' }])).toBeUndefined();
    expect(moveUndo([{ n: 1, ok: false }])).toBeUndefined();
  });

  const wrote = (n: number, id: string, etag_before: string, etag_after: string) => ({ n, versions: [{ id, etag_before, etag_after }] });

  it('carries the versions earlier requests left into later operations, and only those the engine wrote over', () => {
    const ops = [
      { op: 'move_area' as const, id: 'a/one', to_area: 'c', if_match: 'e1' },
      { op: 'move_area' as const, id: 'a/two', to_area: 'c', if_match: 'e2' },
      { op: 'move_area' as const, id: 'a/three', to_area: 'c' },
    ];
    // Written to twice, told out of order: the chain is followed in the order of the operations.
    const answers = [wrote(2, 'a/one', 'e1b', 'e1c'), wrote(1, 'a/one', 'e1', 'e1b'), wrote(3, 'a/three', 'e3', 'e3b')];
    expect(carryVersions(ops, answers).map((o) => o.if_match)).toEqual(['e1c', 'e2', undefined]);
    // The engine found another version than the page showed: somebody else wrote it, and it stays a conflict.
    expect(carryVersions(ops, [wrote(1, 'a/one', 'foreign', 'e9')])).toEqual(ops);
    // An engine that names no versions.
    expect(carryVersions(ops, [{ n: 1 }])).toEqual(ops);
  });

  it('takes a move back with the version a later move left, where the engine names it', () => {
    const inverse = (id: string, if_match: string) => ({ op: 'move_area', id, to_area: 'a', if_match });
    const one = { n: 1, ok: true, outcome: 'moved', inverse: inverse('c/one', 'e1') };
    const two = { ...wrote(2, 'c/one', 'e1', 'e1b'), ok: true, outcome: 'moved', inverse: inverse('c/two', 'e2') };
    const versions = (back: ReturnType<typeof moveUndo>) => Object.fromEntries((back ?? []).map((o) => [o.id, o.if_match]));
    // by a mended link only (`rewritten` does not name those), and by a changed id
    expect(versions(moveUndo([one, two]))).toEqual({ 'c/one': 'e1b', 'c/two': 'e2' });
    expect(versions(moveUndo([one, { ...two, rewritten: [{ id: 'c/one' }] }]))).toEqual({ 'c/one': 'e1b', 'c/two': 'e2' });
    // Within one request the inverse names the version the whole request left already: it stays.
    expect(versions(moveUndo([{ ...one, inverse: inverse('c/one', 'e1b') }, two]))).toEqual({ 'c/one': 'e1b', 'c/two': 'e2' });
  });

  it('keeps a mark on a moved task under its new id, and the rest as it was', () => {
    const moved = new Map([['a/one', 'c/one']]);
    expect(followMoves(['a/three', 'a/one', 'b/two'], moved)).toEqual(['a/three', 'c/one', 'b/two']);
    // nothing points at an id that is gone
    expect(followMoves(['a/one'], moved)).not.toContain('a/one');
    // a mark that was on the new id already is not doubled
    expect(followMoves(['a/one', 'c/one'], moved)).toEqual(['c/one']);
  });
});

describe('classChange', () => {
  it('tells a move across data classes, and a class that is not known counts as a change', () => {
    expect(classChange('private', 'private')).toBeNull();
    expect(classChange('private', 'public')).toEqual({ from: 'private', to: 'public' });
    // The areas are not read yet: nothing to compare is not "nothing to tell".
    expect(classChange(undefined, undefined)).toEqual({ from: '?', to: '?' });
    expect(classChange('private', undefined)).toEqual({ from: 'private', to: '?' });
    expect(classChange(undefined, 'public')).toEqual({ from: '?', to: 'public' });
  });
});

describe('marksKeyOf', () => {
  it('belongs to the marked tasks and their versions: a change of a marked task is another key, of another task not', () => {
    const a = task('pub/a', 'e1');
    const b = task('pub/b', 'e2');
    const other = task('pub/z', 'z1');
    const key = marksKeyOf(['pub/a', 'pub/b'], [a, b, other]);
    expect(marksKeyOf(['pub/a', 'pub/b'], [a, b, { ...other, etag: 'z2' }])).toBe(key);
    expect(marksKeyOf(['pub/a', 'pub/b'], [{ ...a, etag: 'e9' }, b, other])).not.toBe(key);
    expect(marksKeyOf(['pub/b', 'pub/a'], [a, b, other])).not.toBe(key);
    expect(marksKeyOf([], [a, b])).toBe('');
  });
});

describe('rangeOf', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];

  it('takes both ends and what lies between, whichever end comes first', () => {
    expect(rangeOf(order, 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(rangeOf(order, 'd', 'b')).toEqual(['b', 'c', 'd']);
    expect(rangeOf(order, 'c', 'c')).toEqual(['c']);
  });

  it('takes the clicked task alone when the order does not hold an end', () => {
    expect(rangeOf(order, 'gone', 'c')).toEqual(['c']);
    expect(rangeOf(order, 'a', 'gone')).toEqual(['gone']);
  });
});

describe('packetsOf', () => {
  const ops = (op: string, n: number) => Array.from({ length: n }, (_, i) => ({ op, id: `t${i}` }));

  it('cuts changes at what the hub takes and moves at half of it, and loses none', () => {
    expect(packetsOf(ops('set', BULK_MAX)).map((p) => p.length)).toEqual([BULK_MAX]);
    expect(packetsOf(ops('set', BULK_MAX * 2 + 5)).map((p) => p.length)).toEqual([BULK_MAX, BULK_MAX, 5]);
    expect(packetsOf(ops('move_area', MOVE_MAX + 1)).map((p) => p.length)).toEqual([MOVE_MAX, 1]);
    expect(packetsOf(ops('set', 250)).flat()).toEqual(ops('set', 250));
  });

  it('leaves anything else one request, whatever its size', () => {
    expect(packetsOf([...ops('set', BULK_MAX), { op: 'new', id: 'n' }])).toHaveLength(1);
  });
});
