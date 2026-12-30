import { describe, expect, it } from 'vitest';
import { inSide, sideOf } from './sideBar';

describe('the sections of the side bar', () => {
  it('of the tasks: what can be opened first, the long lists folded', () => {
    expect(sideOf('tasks', () => true)).toEqual([{ id: 'views' }, { id: 'filters' }, { id: 'areas', folded: true }, { id: 'tags', folded: true }]);
  });

  it('of the plan: what can be opened first, the warnings folded', () => {
    expect(sideOf('plan', () => true)).toEqual([{ id: 'plans' }, { id: 'projects' }, { id: 'warnings', folded: true }]);
  });

  it('of the review: the period, the cut and the areas', () => {
    expect(sideOf('review', () => true).map((s) => s.id)).toEqual(['period', 'cut', 'areas']);
  });

  it('of the office: the small month first, then what the view shows and what narrows it', () => {
    expect(sideOf('office', () => true).map((s) => s.id)).toEqual(['month', 'show', 'people', 'narrow']);
  });

  it('of the lists and of the learning', () => {
    expect(sideOf('lists', () => true)).toEqual([{ id: 'lists' }]);
    expect(sideOf('learning', () => true)).toEqual([{ id: 'areas' }]);
  });

  it('leaves out a section without anything to show', () => {
    expect(sideOf('tasks', (id) => id !== 'views').map((s) => s.id)).toEqual(['filters', 'areas', 'tags']);
  });

  it('has none for an area without a side bar, and for a view no area has', () => {
    expect(sideOf('documents', () => true)).toEqual([]);
    expect(sideOf(null, () => true)).toEqual([]);
  });

  it('says what the view itself leaves out', () => {
    expect(inSide('tasks', 'tags')).toBe(true);
    expect(inSide('documents', 'tags')).toBe(false);
    expect(inSide(null, 'tags')).toBe(false);
  });
});
