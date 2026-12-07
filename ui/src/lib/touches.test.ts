import { describe, expect, it } from 'vitest';
import type { TaskEntry } from './contract';
import { contributions, planLinks, touchesOf, touchesToWrite, touchOptions, type Plan } from './touches';

const plan = (id: string, title: string, extra: Partial<Plan> = {}) =>
  ({ id, title, areas: ['a'], phase_order: [], valid: true, ...extra }) as unknown as Plan;
const task = (id: string, extra: Partial<TaskEntry> = {}) => ({ id, area: 'a', tags: [], ...extra }) as unknown as TaskEntry;

describe('the plans a task plays into', () => {
  it('reads the list as written, none when the file names none', () => {
    expect(touchesOf({ touches: ['a/p'] } as never)).toEqual(['a/p']);
    expect(touchesOf({})).toEqual([]);
  });

  it('offers every plan but its own, by title, and keeps one it names that is gone so it can be taken out', () => {
    const plans = [plan('a/z', 'Zebra'), plan('a/own', 'Own'), plan('a/b', 'Bee')];
    expect(touchOptions(plans, { plan: 'a/own', touches: ['a/gone'] } as never)).toEqual([
      { value: 'a/b', label: 'Bee', title: 'a/b' },
      { value: 'a/z', label: 'Zebra', title: 'a/z' },
      { value: 'a/gone', label: 'a/gone', title: 'a/gone' },
    ]);
  });

  it('writes the list, or takes the key out when nothing is chosen', () => {
    expect(touchesToWrite(['a/p', 'a/q'])).toEqual(['a/p', 'a/q']);
    expect(touchesToWrite([])).toBeNull();
  });
});

describe('what plays into a plan', () => {
  const target = plan('a/t', 'Target', { touched_by: { plans: ['a/side'], tasks: ['a/direct'], open: 3 } });
  const tasks = [
    task('a/direct', { touches: ['a/t'] } as never),
    task('a/member', { plan: 'a/side' }),
    task('a/own', { plan: 'a/t' }),
    task('a/other', { plan: 'a/else' }),
  ];

  it('lists the tasks the engine names and the tasks of the plans it names, in the order of the snapshot', () => {
    expect(contributions(target, tasks).map((t) => t.id)).toEqual(['a/direct', 'a/member']);
  });

  it('lists nothing for a plan nobody plays into, or none chosen', () => {
    expect(contributions(plan('a/t', 'Target'), tasks)).toEqual([]);
    expect(contributions(undefined, tasks)).toEqual([]);
  });

  it('gives the connections of the plans: only those others play into, the most open contributions first', () => {
    const links = planLinks([
      plan('a/quiet', 'Quiet'),
      plan('a/one', 'One', { touched_by: { plans: [], tasks: ['a/x'], open: 1 } }),
      target,
    ]);
    expect(links).toEqual([
      { id: 'a/t', title: 'Target', plans: ['a/side'], tasks: ['a/direct'], open: 3 },
      { id: 'a/one', title: 'One', plans: [], tasks: ['a/x'], open: 1 },
    ]);
  });
});
