// The families of views: every view named is one the page has, and a view is in one family at most.
import { describe, expect, it } from 'vitest';
import { ROUTED_VIEWS } from './route';
import { familyOf, VIEW_FAMILIES } from './viewFamilies';
import { STATS_VIEWS } from './statsViews';

describe('viewFamilies', () => {
  it('names views the page has, each in one family', () => {
    const all = VIEW_FAMILIES.flatMap((f) => f.views);
    expect(all.filter((v) => !(ROUTED_VIEWS as readonly string[]).includes(v))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
    expect(familyOf('stats')?.views).toEqual(STATS_VIEWS);
    expect(familyOf('taskcalendar')?.id).toBe('time');
    expect(familyOf('list')).toBeNull();
  });
});
