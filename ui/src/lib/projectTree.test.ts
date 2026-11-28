import { describe, expect, it } from 'vitest';
import { task } from './fixtures';
import { allKeys, planKey, projectKey, treeRows } from './projectTree';
import type { PlanInfo, Project } from './projects';

const rollup = { plans_total: 2, plans_done: 0, plans_parked: 0, tasks_open: 3, tasks_done: 0, own_open: 1, days_open: 2 };
const mobile: Project = {
  id: 'ALL/mobile',
  title: 'Mobile',
  status: 'doing',
  areas: ['ALL'],
  phase_order: ['basis', 'late'],
  valid: true,
  plans: ['a/app', 'b/web'],
  rollup,
};
const flat: Project = { ...mobile, id: 'ALL/flat', title: 'Flat', phase_order: [], plans: ['c/one'], rollup };
const plan = (id: string, extra: Partial<PlanInfo> = {}): PlanInfo => ({ id, title: id, status: 'doing', areas: [], phase_order: [], valid: true, ...extra });
const plans = [
  plan('a/app', { project: 'ALL/mobile', phase: 'basis' }),
  plan('b/web', { project: 'ALL/mobile', phase: 'late' }),
  plan('c/one', { project: 'ALL/flat' }),
];
const tasks = [
  task('a/one', { plan: 'a/app' }),
  task('a/two', { plan: 'a/app' }),
  task('ALL/decide', { project: 'ALL/mobile' }),
  task('c/x', { plan: 'c/one' }),
];
const shape = (opened: string[], projects = [mobile, flat]) =>
  treeRows(projects, plans, tasks, new Set(opened)).map((r) => `${r.level}${r.kind}:${'id' in r ? r.id : (r.phase ?? '-')}`);

describe('the tree of the projects', () => {
  it('shows the projects alone while nothing is open', () => {
    expect(shape([])).toEqual(['1project:ALL/mobile', '1project:ALL/flat']);
  });

  it('opens a project to its own tasks, its stages and its plans', () => {
    expect(shape([projectKey('ALL/mobile')])).toEqual([
      '1project:ALL/mobile',
      '2task:ALL/decide',
      '2stage:basis',
      '3plan:a/app',
      '2stage:late',
      '3plan:b/web',
      '1project:ALL/flat',
    ]);
  });

  it('opens a plan to its open tasks one level below it, and puts no stage heading over plans of no stage', () => {
    expect(shape([projectKey('ALL/mobile'), planKey('a/app'), projectKey('ALL/flat'), planKey('c/one')])).toEqual([
      '1project:ALL/mobile',
      '2task:ALL/decide',
      '2stage:basis',
      '3plan:a/app',
      '4task:a/one',
      '4task:a/two',
      '2stage:late',
      '3plan:b/web',
      '1project:ALL/flat',
      '2plan:c/one',
      '3task:c/x',
    ]);
  });

  it('does not open a node with nothing in it, and "open all" names only nodes that can be opened', () => {
    const rows = treeRows([mobile], plans, tasks, new Set([planKey('b/web'), projectKey('ALL/mobile')]));
    const web = rows.find((r) => r.kind === 'plan' && r.id === 'b/web');
    expect(web).toMatchObject({ expandable: false, expanded: false });
    expect([...allKeys([mobile, flat], plans, tasks)].sort()).toEqual(
      ['plan:a/app', 'plan:b/web', 'plan:c/one', 'project:ALL/flat', 'project:ALL/mobile'].sort(),
    );
  });
});
