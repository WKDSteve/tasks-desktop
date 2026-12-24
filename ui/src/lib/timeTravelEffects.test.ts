import { describe, expect, it } from 'vitest';
import type { HistoryEvent } from './contract';
import { emptyFilter } from './filter';
import { task } from './fixtures';
import { EFFECTS, chosenOf, effectOf, milestonesOf, openStand, within, type Effect } from './timeTravelEffects';

const filter = (over: Partial<typeof emptyFilter> = {}) => ({ ...emptyFilter, ...over });
const project = (id: string) => filter({ fields: { project: [id] } });
const event = (day: string, over: Partial<HistoryEvent> = {}): HistoryEvent => ({ day, kind: 'plan_done', id: 'pub/plan', area: 'pub', project: 'pub/x', ...over });

describe('which animation a filter plays', () => {
  it('is the milestone for one project, with its numbers in the table', () => {
    expect(effectOf(project('pub/x'))).toEqual({ effect: EFFECTS.project, value: 'pub/x' });
    expect(EFFECTS.project!.holdMs).toBeGreaterThan(0);
    expect(EFFECTS.project!.grow).toBeGreaterThan(1);
  });

  it('is none for every other filter: the usual time travel', () => {
    for (const f of [filter(), filter({ areas: ['pub'] }), filter({ fields: { plan: ['pub/p'] } }), filter({ fields: { tag: ['a'] } })]) expect(effectOf(f)).toBeNull();
  });

  it('is none for several projects, a further one, or "no project"', () => {
    expect(effectOf(filter({ fields: { project: ['pub/x', 'pub/y'] } }))).toBeNull();
    expect(effectOf(filter({ fields: { project: ['pub/x'] }, others: { project: ['pub/x'] } }))).toBeNull();
    expect(effectOf(project('none'))).toBeNull();
  });

  it('takes another animation from an entry of the table, the most special sort first', () => {
    const own: Effect = { name: 'milestone', holdMs: 1, grow: 1, keeps: () => true };
    const table = { ...EFFECTS, area: own };
    expect(effectOf(filter({ areas: ['pub'] }), table)).toEqual({ effect: own, value: 'pub' });
    expect(effectOf(filter({ areas: ['pub'], fields: { project: ['pub/x'] } }), table)!.effect).toBe(EFFECTS.project);
    expect(chosenOf(filter({ areas: ['pub', 'lib'] }), 'area')).toBeNull();
  });
});

describe('the milestones of a project', () => {
  const chosen = effectOf(project('pub/x'));
  it('are its plans, their stages and itself, the events of a day as one stop', () => {
    const own = event('2026-11-03', { kind: 'project_done', id: 'pub/x' });
    delete own.project;
    const stage = event('2026-11-03', { kind: 'phase_done', phase: 'bauen' });
    const early = event('2026-11-02');
    const events = [own, stage, early, event('2026-11-02', { project: 'pub/y' }), event('2026-11-02', { kind: 'plan_done', id: 'pub/x', project: 'pub/z' })];
    expect(milestonesOf({ events }, chosen, '2026-11-01', '2026-11-10')).toEqual([
      { pos: 1, events: [early] },
      { pos: 2, events: [own, stage] },
    ]);
  });

  it('lie in the series, its first and its last day too', () => {
    const events = ['2026-10-31', '2026-11-01', '2026-11-10', '2026-11-11'].map((d) => event(d));
    const all = milestonesOf({ events }, chosen, '2026-11-01', '2026-11-10');
    expect(all.map((m) => m.pos)).toEqual([0, 9]);
    expect(within(all, 1, 9).map((m) => m.pos)).toEqual([9]);
  });

  it('are none without an animation, without an answer, and from an engine that says none', () => {
    expect(milestonesOf({ events: [event('2026-11-02')] }, null, '2026-11-01', '2026-11-10')).toEqual([]);
    expect(milestonesOf(null, chosen, '2026-11-01', '2026-11-10')).toEqual([]);
    expect(milestonesOf({}, chosen, '2026-11-01', '2026-11-10')).toEqual([]);
  });
});

describe('what is open of what can become a milestone', () => {
  const stand = (tasks: ReturnType<typeof task>[], plans: object[] = [], projects: object[] = []) => openStand({ tasks, plans, projects } as never);
  const a = task('pub/a', { plan: 'pub/p', phase: 'build' });

  it('is another one when a stage, a plan or a project is finished or a plan goes to another project', () => {
    const base = stand([a], [{ id: 'pub/p' }], [{ id: 'pub/x' }]);
    expect(stand([], [{ id: 'pub/p' }], [{ id: 'pub/x' }])).not.toBe(base);
    expect(stand([a], [], [{ id: 'pub/x' }])).not.toBe(base);
    expect(stand([a], [{ id: 'pub/p' }], [])).not.toBe(base);
    expect(stand([a], [{ id: 'pub/p', project: 'pub/x' }], [{ id: 'pub/x' }])).not.toBe(base);
  });

  it('stays for every other change: a title, another order, a second task of the stage', () => {
    const b = task('pub/b', { plan: 'pub/p', phase: 'build' });
    expect(stand([{ ...b, title: 'New' }, a, task('pub/c', {})])).toBe(stand([a]));
    expect(openStand(null)).toBe('');
  });
});
