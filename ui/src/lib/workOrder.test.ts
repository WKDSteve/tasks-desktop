import { describe, expect, it } from 'vitest';
import { dropTarget, movable, moveOp, placeOf, queryOf, sameOrder, slotOf, stepTarget } from './workOrder';
import { placeholders } from './chunkTexts';
import { workOrderTexts } from './workOrderTexts';

const IDS = ['a/one', 'a/two', 'a/three'];

describe('the working order', () => {
  it('asks the engine only for what was chosen', () => {
    expect(queryOf({ area: 'a', variant: 'default', firstPlan: '', actor: '' })).toEqual({ area: 'a' });
    expect(queryOf({ area: 'a', variant: 'quick', firstPlan: 'a/plan', actor: 'none' })).toEqual({
      area: 'a',
      variant: 'quick',
      first_plan: 'a/plan',
      actor: 'none',
    });
  });

  it('moves only in the list a move is reckoned in: the default order without a plan put first', () => {
    expect(movable({ area: 'a', variant: 'default', firstPlan: '', actor: '' })).toBe(true);
    // one actor only: the rows are still in the default order
    expect(movable({ area: 'a', variant: 'default', firstPlan: '', actor: 'me' })).toBe(true);
    expect(movable({ area: 'a', variant: 'quick', firstPlan: '', actor: '' })).toBe(false);
    expect(movable({ area: 'a', variant: 'default', firstPlan: 'a/plan', actor: '' })).toBe(false);
  });

  it('names the neighbour of a step, and none at the edge', () => {
    expect(stepTarget(IDS, 'a/two', -1)).toEqual({ id: 'a/one', place: 'before' });
    expect(stepTarget(IDS, 'a/two', 1)).toEqual({ id: 'a/three', place: 'after' });
    expect(stepTarget(IDS, 'a/one', -1)).toBeNull();
    expect(stepTarget(IDS, 'a/three', 1)).toBeNull();
    expect(stepTarget(IDS, 'a/gone', 1)).toBeNull();
  });

  it('finds the slot of a pointer from the middles of the rows', () => {
    expect(slotOf([10, 30, 50], 0)).toBe(0);
    expect(slotOf([10, 30, 50], 10)).toBe(1);
    expect(slotOf([10, 30, 50], 49)).toBe(2);
    expect(slotOf([10, 30, 50], 500)).toBe(3);
    expect(slotOf([], 5)).toBe(0);
  });

  it('turns a slot into a target, and into none where the task would stay', () => {
    expect(dropTarget(IDS, 'a/three', 0)).toEqual({ id: 'a/one', place: 'before' });
    expect(dropTarget(IDS, 'a/one', 2)).toEqual({ id: 'a/three', place: 'before' });
    expect(dropTarget(IDS, 'a/one', 3)).toEqual({ id: 'a/three', place: 'after' });
    // its own slot and the one right after it: nothing moves
    expect(dropTarget(IDS, 'a/two', 1)).toBeNull();
    expect(dropTarget(IDS, 'a/two', 2)).toBeNull();
    expect(dropTarget(IDS, 'a/three', 3)).toBeNull();
    expect(dropTarget(IDS, 'a/gone', 0)).toBeNull();
    expect(dropTarget(['a/one'], 'a/one', 1)).toBeNull();
  });

  it('sends one of after and before, the basis, the area and the version shown, and never a group', () => {
    expect(moveOp('a/three', { id: 'a/one', place: 'before' }, 'a', 'sha256:1')).toEqual({
      op: 'reorder',
      id: 'a/three',
      before: 'a/one',
      basis: 'work_order',
      area: 'a',
      if_match: 'sha256:1',
    });
    expect(moveOp('a/one', { id: 'a/three', place: 'after' }, 'a', undefined)).toEqual({
      op: 'reorder',
      id: 'a/one',
      after: 'a/three',
      basis: 'work_order',
      area: 'a',
    });
  });

  it('sees whether the list stands as it did', () => {
    expect(sameOrder(IDS, [...IDS])).toBe(true);
    expect(sameOrder(IDS, ['a/two', 'a/one', 'a/three'])).toBe(false);
    expect(sameOrder(IDS, ['a/one', 'a/two'])).toBe(false);
    expect(placeOf(IDS, 'a/two')).toBe(2);
    expect(placeOf(IDS, 'a/gone')).toBe(0);
  });

  it('has every word in both languages, with the same placeholders', () => {
    for (const key of workOrderTexts.keys()) {
      const en = workOrderTexts.text('en', key);
      const de = workOrderTexts.text('de', key);
      expect(de, key).not.toBe('');
      expect(placeholders(de), key).toEqual(placeholders(en));
    }
  });
});
