// The families of views: every view named is one the page has, a view is in one family at most, and a menu shows a
// family once, at the place of the first of its views the engine serves.
import { describe, expect, it } from 'vitest';
import { ROUTED_VIEWS } from './route';
import { familyOf, oneEntryEach, VIEW_FAMILIES } from './viewFamilies';
import { STATS_VIEWS } from './statsViews';

const fold = (views: string[]) => oneEntryEach(views, (v) => v);

describe('viewFamilies', () => {
  it('names views the page has, each in one family', () => {
    const all = VIEW_FAMILIES.flatMap((f) => f.views);
    expect(all.filter((v) => !(ROUTED_VIEWS as readonly string[]).includes(v))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
    expect(familyOf('stats')?.views).toEqual(STATS_VIEWS);
    expect(familyOf('taskcalendar')?.id).toBe('time');
    expect(familyOf('list')).toBeNull();
  });

  it('keeps one entry per family, at the first view that is offered', () => {
    expect(fold(['meetings', 'calendar', 'taskcalendar', 'timeline', 'worktime'])).toEqual(['meetings', 'calendar', 'worktime']);
    // an engine with the notes and without the evidence still leads to the family
    expect(fold(['learnstats', 'learnnotes'])).toEqual(['learnstats', 'learnnotes']);
    expect(fold(['badges', 'rewards', 'evidence', 'learnnotes'])).toEqual(['badges', 'evidence']);
  });

  it('leaves entries that are no views where they are', () => {
    expect(oneEntryEach([null, 'stats', 'statsareas', null], (v) => v)).toEqual([null, 'stats', null]);
  });
});
