import { describe, expect, it } from 'vitest';
import { task } from './fixtures';
import { allKeys, planKey, projectKey, treePlaces, treeRows } from './projectTree';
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

/** Every item as "id level pos/size", in the order of the rows. */
const places = (opened: string[]) => {
  const rows = treeRows([mobile, flat], plans, tasks, new Set(opened));
  const at = treePlaces(rows);
  return rows.flatMap((r) => {
    const p = at.get(r.key);
    return p && 'id' in r ? [`${r.id} ${p.level} ${p.pos}/${p.size}`] : [];
  });
};

describe('the place of an item for a screen reader', () => {
  it('counts the projects among themselves', () => {
    expect(places([])).toEqual(['ALL/mobile 1 1/2', 'ALL/flat 1 2/2']);
  });

  it('gives a stage heading no level and no place: the plans under it are children of the project', () => {
    expect(places([projectKey('ALL/mobile')])).toEqual([
      'ALL/mobile 1 1/2',
      'ALL/decide 2 1/3',
      'a/app 2 2/3',
      'b/web 2 3/3',
      'ALL/flat 1 2/2',
    ]);
  });

  it('counts the tasks of a plan among themselves, one level below the plan', () => {
    expect(places([projectKey('ALL/mobile'), planKey('a/app'), projectKey('ALL/flat'), planKey('c/one')])).toEqual([
      'ALL/mobile 1 1/2',
      'ALL/decide 2 1/3',
      'a/app 2 2/3',
      'a/one 3 1/2',
      'a/two 3 2/2',
      'b/web 2 3/3',
      'ALL/flat 1 2/2',
      'c/one 2 1/1',
      'c/x 3 1/1',
    ]);
  });

  it('has no place for a stage heading', () => {
    const rows = treeRows([mobile], plans, tasks, new Set([projectKey('ALL/mobile')]));
    const at = treePlaces(rows);
    expect(rows.filter((r) => r.kind === 'stage').map((r) => at.has(r.key))).toEqual([false, false]);
  });
});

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
