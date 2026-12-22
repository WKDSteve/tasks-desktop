// The learning paths under their learning projects (lib/pathGroups.ts): the layout only; which project is a learning
// project is the engine's word (`project_kind`).
import { describe, expect, it } from 'vitest';
import { pathGroups } from './pathGroups';
import { workProjects, type Project } from './projects';

const rollup = { plans_total: 0, plans_done: 0, plans_parked: 0, tasks_open: 0, tasks_done: 0, own_open: 0, days_open: 0 };
const project = (id: string, extra: Partial<Project> = {}): Project => ({ id, title: id, areas: [], phase_order: [], valid: true, plans: [], rollup, ...extra });
const net = project('ALL/net', { project_kind: 'learning' });
const empty = project('lib/empty', { project_kind: 'learning' });
const work = project('ALL/work');
const path = (id: string, of?: string) => ({ id, ...(of === undefined ? {} : { project: of }) });
const all = [path('ALL/a', 'ALL/net'), path('ALL/b', 'ALL/work'), path('ops/c', 'ALL/net'), path('ALL/d')];
const shape = (...args: Parameters<typeof pathGroups>) => pathGroups(...args).map((g) => `${g.project?.id ?? '-'}: ${g.paths.map((p) => p.id).join(' ')}`);
const every = () => true;

describe('the learning paths under their learning projects', () => {
  it('puts a path under its learning project, and one of a project of work or of none after them', () => {
    expect(shape([work, net], all, all, every)).toEqual(['ALL/net: ALL/a ops/c', '-: ALL/b ALL/d']);
  });

  it('is one plain list where the engine calls no project a learning project', () => {
    expect(shape([work, project('ALL/net')], all, all, every)).toEqual(['-: ALL/a ALL/b ops/c ALL/d']);
    expect(shape([], [], [], every)).toEqual([]);
  });

  it('shows a learning project without a path, but none whose paths or area the filter hides', () => {
    expect(shape([net, empty], all, all, every)).toEqual(['ALL/net: ALL/a ops/c', 'lib/empty: ', '-: ALL/b ALL/d']);
    expect(shape([net, empty], all, [all[2]!], (a) => a === 'ops')).toEqual(['ALL/net: ops/c']);
    expect(shape([net, empty], all, [], (a) => a === 'lib')).toEqual(['lib/empty: ']);
    // its area is meant, its paths (all of other areas) are not: it is no project without a path
    expect(shape([net], [path('ops/c', 'ALL/net')], [], (a) => a === 'ALL')).toEqual([]);
  });

  it('leaves the learning projects out of the projects of work', () => {
    expect(workProjects([net, work, empty]).map((p) => p.id)).toEqual(['ALL/work']);
  });
});
