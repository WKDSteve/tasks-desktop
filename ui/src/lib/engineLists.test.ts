import { describe, expect, it } from 'vitest';
import { fromEngineList, type EngineList } from './engineLists';
import { task } from './fixtures';

const list = (options: Record<string, string | boolean>): EngineList =>
  ({ name: 'l', source: 'builtin', summary: 's', options }) as unknown as EngineList;

const tasks = [
  task('a/one', { effort: 'S', effort_days: 1 }),
  task('a/two', { effort: 'M', effort_days: 3 }),
];

describe('a list of the engine on the page', () => {
  it('lays status, actor, area and the plain fields onto the filter, and the order onto the sort', () => {
    const a = fromEngineList(
      list({ status: 'open,doing', actor: 'cdx,none', area: 'lib.nvim', kind: 'bug', tag: 'x,y', plan: 'p', sort: 'roi' }),
      tasks,
    );
    expect(a.filter.statuses).toEqual(['open', 'doing']);
    expect(a.filter.actors).toEqual(['cdx', 'none']);
    expect(a.filter.areas).toEqual(['lib.nvim']);
    expect(a.filter.fields).toEqual({ kind: ['bug'], tag: ['x', 'y'], plan: ['p'] });
    expect(a.sort).toBe('roi');
    expect(a.unsupported).toEqual([]);
  });

  it('lays not_tag onto the tags the filter leaves out, and takes them from the chosen tags', () => {
    const a = fromEngineList(list({ tag: 'x,y', not_tag: 'y,z' }), tasks);
    expect(a.filter.notTags).toEqual(['y', 'z']);
    expect(a.filter.fields.tag).toEqual(['x']);
    expect(a.unsupported).toEqual([]);
  });

  it('turns the bounds into ranges and the lists of values into choices', () => {
    const a = fromEngineList(list({ prio: '<=2', value: '>=4', effort: '<=S' }), tasks);
    expect(a.filter.ranges.prio).toEqual({ max: { label: '2', n: 2 } });
    expect(a.filter.ranges.value).toEqual({ min: { label: '4', n: 4 } });
    expect(a.filter.ranges.effort).toEqual({ max: { label: 'S', n: 1 } });
    const b = fromEngineList(list({ prio: '1,2', value: '4,5', effort: 'S,M' }), tasks);
    expect(b.filter.fields).toEqual({ prio: ['1', '2'], value: ['4', '5'], effort: ['S', 'M'] });
    expect(b.filter.ranges).toEqual({});
  });

  it('names what the page cannot say, and does not drop it without a word', () => {
    const a = fromEngineList(list({ stale: '30', blocked: true, unestimated: true, status: 'open' }), tasks);
    expect(a.filter.statuses).toEqual(['open']);
    expect(a.unsupported.sort()).toEqual(['blocked', 'stale: 30', 'unestimated']);
  });

  it('says readiness as the states the engine means by it, so that the words are the same', () => {
    expect(fromEngineList(list({ readiness: 'ready' }), tasks).filter.fields.state).toEqual(['ready', 'decision']);
    expect(fromEngineList(list({ readiness: 'waiting' }), tasks).filter.fields.state).toEqual(['waiting', 'stuck']);
    const odd = fromEngineList(list({ readiness: 'soon' }), tasks);
    expect(odd.filter.fields.state).toBeUndefined();
    expect(odd.unsupported).toEqual(['readiness: soon']);
  });

  it('names the parked tasks with an open blocker that waiting leaves out, and only when the vault has one', () => {
    const parked = (open_blockers: string[]) =>
      task('a/shelved', { status: 'parked', readiness: { state: 'parked', rank: 3, leverage: 0, open_blockers } });
    const held = fromEngineList(list({ readiness: 'waiting' }), [...tasks, parked(['a/one'])]);
    expect(held.filter.fields.state).toEqual(['waiting', 'stuck']);
    expect(held.unsupported).toEqual(['readiness: waiting (parked)']);
    expect(fromEngineList(list({ readiness: 'waiting' }), [...tasks, parked([])]).unsupported).toEqual([]);
    expect(fromEngineList(list({ readiness: 'ready' }), [...tasks, parked(['a/one'])]).unsupported).toEqual([]);
    // a list of other statuses leaves the parked ones out itself
    const open = fromEngineList(list({ readiness: 'waiting', status: 'open,blocked' }), [...tasks, parked(['a/one'])]);
    expect(open.unsupported).toEqual([]);
  });

  it('says a quick win by the figure of the engine when it gave one, and names it when it did not', () => {
    const with_ = fromEngineList(list({ quick_win: true, sort: 'roi' }), tasks, { quickWins: true });
    expect(with_.filter.quickWin).toBe(true);
    expect(with_.unsupported).toEqual([]);
    const without = fromEngineList(list({ quick_win: true }), tasks, { quickWins: false });
    expect(without.filter.quickWin).toBe(false);
    expect(without.unsupported).toEqual(['quick_win']);
  });

  it('names an effort bound that no task of the vault can place, and a sort word that is not ours', () => {
    const a = fromEngineList(list({ effort: '<=XL', sort: 'sideways' }), tasks);
    expect(a.filter.ranges.effort).toBeUndefined();
    expect(a.unsupported).toEqual(['effort: <=XL', 'sort: sideways']);
    expect(a.sort).toBe('default');
  });

  it('takes the words of list_query: several areas, an effort from a size or in days, missing fields, sums by area', () => {
    const a = fromEngineList(list({ area: 'streamtap, takt,pult', effort: '>=M', missing: 'prio,value', group_by: 'area' }), tasks);
    expect(a.filter.areas).toEqual(['streamtap', 'takt', 'pult']);
    expect(a.filter.ranges.effort).toEqual({ min: { label: 'M', n: 3 } });
    expect(a.filter.missing).toEqual(['prio', 'value']);
    expect(a.groupBy).toBe('area');
    expect(a.unsupported).toEqual([]);
    // Days are on the scale of the engine without a task of that size.
    expect(fromEngineList(list({ effort: '>=5d' }), tasks).filter.ranges.effort).toEqual({ min: { label: '5d', n: 5 } });
    expect(fromEngineList(list({ effort: '<=0.5d' }), tasks).filter.ranges.effort).toEqual({ max: { label: '0.5d', n: 0.5 } });
    // A size no task has, a key the page cannot miss and a grouping it does not know are named.
    const b = fromEngineList(list({ effort: '>=XL', missing: 'prio,title', group_by: 'plan' }), tasks);
    expect(b.filter.missing).toEqual(['prio']);
    expect(b.groupBy).toBeUndefined();
    expect(b.unsupported).toEqual(['effort: >=XL', 'missing: title', 'group_by: plan']);
    // A list without the words keeps the filter as before.
    expect(fromEngineList(list({ status: 'open' }), tasks).groupBy).toBeUndefined();
  });

  it('takes a reminder switch, and leaves a switch that is off', () => {
    expect(fromEngineList(list({ reminders: true }), tasks).filter.reminder).toBe('set');
    expect(fromEngineList(list({ blocked: false, status: '' }), tasks).unsupported).toEqual([]);
  });
});

describe('a list of the engine that names a model', () => {
  it('lays the words onto the filter of the recommended model', () => {
    const applied = fromEngineList(list({ model: 'opus,sonnet' }), tasks);
    expect(applied.filter.fields.model).toEqual(['opus', 'sonnet']);
    expect(applied.unsupported).toEqual([]);
  });
});
