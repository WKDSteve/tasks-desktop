import { describe, expect, it } from 'vitest';
import type { View } from './contract';
import { emptyFilter, type Filter } from './filter';
import deMain from './i18n-de';
import enMain from './i18n-en';
import hintsDe from './i18n-hints-de';
import hintsEn from './i18n-hints-en';
import viewsDe from './i18n-views-de';
import viewsEn from './i18n-views-en';

// the chunks of each language: the words of the start, the explanations after it and the words of the views
const en = { ...enMain, ...hintsEn, ...viewsEn };
const de = { ...deMain, ...hintsDe, ...viewsDe };
import { cleanTitle, emptySelect, filterOfSelect, formOf, groupTitle, isViewField, selectOfFilter, selectParts, TITLE_MAX, toggledGroup, VIEW_FIELD_NAMES } from './views';

const filter = (extra: Partial<Filter> = {}): Filter => ({ ...emptyFilter, ...extra });

describe('the saved views', () => {
  it('name every field a view is grouped by in both languages (a field new in the contract brings its words)', () => {
    const words: Record<string, string | undefined> = { ...en };
    const worte: Record<string, string | undefined> = { ...de };
    for (const field of VIEW_FIELD_NAMES) {
      expect(words[`views.field.${field}`], `en ${field}`).toBeTruthy();
      expect(worte[`views.field.${field}`], `de ${field}`).toBeTruthy();
    }
  });

  it('take a title as one line, trimmed and cut where the engine stops', () => {
    expect(cleanTitle('  Mine \n of today ')).toBe('Mine of today');
    expect(cleanTitle(' \n\t ')).toBeNull();
    expect([...cleanTitle('ä'.repeat(TITLE_MAX + 5))!]).toHaveLength(TITLE_MAX);
  });

  it('give back what a view_save carries, without the id, the version and the dates', () => {
    const view = {
      id: 'pub/mine',
      area: 'pub',
      title: 'Mine',
      display: 'matrix',
      group_by: 'status',
      group_by2: 'prio',
      collapsed: ['open'],
      select: { ...emptySelect(), tags: ['ui'], query: 'x' },
      etag: 'e',
      created: '2026-10-20',
    } as View;
    expect(formOf(view)).toEqual({
      title: 'Mine',
      display: 'matrix',
      group_by: 'status',
      group_by2: 'prio',
      collapsed: ['open'],
      select: { ...emptySelect(), tags: ['ui'], query: 'x' },
    });
    expect('group_by2' in formOf({ ...view, group_by2: undefined } as View)).toBe(false);
  });

  it('read a selection as the filter of the list: kinds, tags and plans as its fields', () => {
    const f = filterOfSelect({ areas: ['pub'], statuses: ['doing'], actors: ['me'], kinds: ['bug'], tags: ['ui'], plans: ['pub/p'], query: 'w' });
    expect(f.areas).toEqual(['pub']);
    expect(f.statuses).toEqual(['doing']);
    expect(f.actors).toEqual(['me']);
    expect(f.fields).toEqual({ kind: ['bug'], tag: ['ui'], plan: ['pub/p'] });
    expect(f.query).toBe('w');
    expect(filterOfSelect(emptySelect()).fields).toEqual({});
  });

  it('keep the part of a filter a view can hold, and say when some was left out', () => {
    const kept = selectOfFilter(filter({ areas: ['pub'], query: ' word ', fields: { tag: ['ui'], plan: ['pub/p'], kind: ['bug'] } }));
    expect(kept).toEqual({
      select: { areas: ['pub'], statuses: [], actors: [], kinds: ['bug'], tags: ['ui'], plans: ['pub/p'], query: 'word' },
      dropped: false,
    });
    // "Not written" has no word in a view.
    expect(selectOfFilter(filter({ actors: ['none', 'me'] }))).toEqual({ select: { ...emptySelect(), actors: ['me'] }, dropped: true });
    // What a view does not hold at all.
    expect(selectOfFilter(filter({ fields: { severity: ['high'] } })).dropped).toBe(true);
    expect(selectOfFilter(filter({ updated: '7' })).dropped).toBe(true);
    expect(selectOfFilter(filter({ quickWin: true })).dropped).toBe(true);
    expect(selectOfFilter(filter()).dropped).toBe(false);
    expect('query' in selectOfFilter(filter({ query: '  ' })).select).toBe(false);
  });

  it('a view holds the projects of the filter only when the engine selects by them', () => {
    const byProject = filter({ fields: { project: ['ALL/mobile'], tag: ['ui'] } });
    // An engine without `select.projects`: the project is left out, and said.
    expect(selectOfFilter(byProject)).toEqual({ select: { ...emptySelect(), tags: ['ui'] }, dropped: true });
    // One with it: kept, and nothing is lost.
    expect(selectOfFilter(byProject, { projects: true })).toEqual({
      select: { ...emptySelect(), tags: ['ui'], projects: ['ALL/mobile'] },
      dropped: false,
    });
    // No project chosen: the word is not sent, "not in a project" has none.
    expect('projects' in selectOfFilter(filter(), { projects: true }).select).toBe(false);
    expect(selectOfFilter(filter({ fields: { project: ['none'] } }), { projects: true })).toEqual({ select: emptySelect(), dropped: true });
    // And back: the projects of a view are the field of the filter.
    expect(filterOfSelect({ ...emptySelect(), projects: ['ALL/mobile'] }).fields).toEqual({ project: ['ALL/mobile'] });
    expect(selectParts({ ...emptySelect(), projects: ['ALL/mobile'] })).toEqual([{ key: 'projects', values: ['ALL/mobile'] }]);
  });

  it('a view holds the tags the filter leaves out only when the engine reads them (view_no_tags)', () => {
    const withoutAcceptance = filter({ fields: { tag: ['ui'] }, notTags: ['needs-live-test'] });
    // An engine without `select.no_tags`: the exclusion is left out, and said.
    expect(selectOfFilter(withoutAcceptance)).toEqual({ select: { ...emptySelect(), tags: ['ui'] }, dropped: true });
    // One with it: kept, and nothing is lost.
    const kept = selectOfFilter(withoutAcceptance, { noTags: true });
    expect(kept).toEqual({ select: { ...emptySelect(), tags: ['ui'], no_tags: ['needs-live-test'] }, dropped: false });
    // Nothing left out: the word is not sent.
    expect('no_tags' in selectOfFilter(filter(), { noTags: true }).select).toBe(false);
    // And back: the view leaves out the same tags as the filter it was saved from.
    const back = filterOfSelect(kept.select);
    expect(back.notTags).toEqual(['needs-live-test']);
    expect(back.fields).toEqual({ tag: ['ui'] });
    expect(selectOfFilter(back, { noTags: true })).toEqual(kept);
    expect(filterOfSelect(emptySelect()).notTags).toEqual([]);
    // The form names it as part of the selection, after the tags.
    expect(selectParts(kept.select)).toEqual([
      { key: 'tags', values: ['ui'] },
      { key: 'no_tags', values: ['needs-live-test'] },
    ]);
  });

  it('name every part of a selection in both languages', () => {
    const words: Record<string, string | undefined> = { ...en };
    const worte: Record<string, string | undefined> = { ...de };
    for (const key of ['areas', 'statuses', 'actors', 'kinds', 'tags', 'no_tags', 'plans', 'projects', 'query']) {
      expect(words[`views.sel.${key}`], `en ${key}`).toBeTruthy();
      expect(worte[`views.sel.${key}`], `de ${key}`).toBeTruthy();
    }
  });

  it('fold a group that is open and open one that is folded', () => {
    expect(toggledGroup(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggledGroup(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('selectParts', () => {
  it('names only what narrows: an empty list and a blank text are left out', () => {
    expect(selectParts(emptySelect())).toEqual([]);
    expect(selectParts({ ...emptySelect(), query: '   ' })).toEqual([]);
    expect(selectParts({ ...emptySelect(), tags: ['ui'], areas: ['lib.nvim', 'tasks-desktop'], query: ' hub ' })).toEqual([
      { key: 'areas', values: ['lib.nvim', 'tasks-desktop'] },
      { key: 'tags', values: ['ui'] },
      { key: 'query', values: ['hub'] },
    ]);
  });
});

describe('isViewField', () => {
  it('takes the fields a saved view is grouped by, not the others the engine groups by (outcome of the finished)', () => {
    for (const f of ['status', 'prio', 'tags', 'touches', 'area', 'state', 'cross']) expect(isViewField(f), f).toBe(true);
    for (const f of ['outcome', '', 'Status', 'meetings']) expect(isViewField(f), f).toBe(false);
  });
});

describe('groupTitle', () => {
  const files = {
    plans: [{ id: 'a/p', title: 'The plan' }],
    projects: [{ id: 'a/x', title: 'The project' }],
  };

  it('names a group by plan, by the plans a task plays into and by project with the title of its file', () => {
    expect(groupTitle('plan', 'a/p', files)).toBe('The plan');
    expect(groupTitle('touches', 'a/p', files)).toBe('The plan');
    expect(groupTitle('project', 'a/x', files)).toBe('The project');
  });

  it('leaves other fields, and an id the snapshot does not know, to their value', () => {
    expect(groupTitle('tags', 'a/p', files)).toBeUndefined();
    expect(groupTitle('touches', 'a/x', files)).toBeUndefined();
    expect(groupTitle('plan', 'a/p', {})).toBeUndefined();
  });
});
