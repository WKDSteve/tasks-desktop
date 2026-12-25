import { describe, expect, it } from 'vitest';
import type { TaskEntry } from './contract';
import { task } from './fixtures';
import { machineOf, tasksByMachine, type PoolMachine } from './machineTasks';

const pc: PoolMachine = { id: 'pc', label: 'This one', kind: 'local' };
const box: PoolMachine = { id: 'box1', label: 'Old workstation', kind: 'ssh' };
const pi: PoolMachine = { id: 'pi', label: 'Raspberry', kind: 'ssh' };
const pool = [pc, box, pi];

const held = (id: string, place: { host?: string; on?: string }, expired = false): TaskEntry =>
  task(id, { claim: { by: 'cdx', since: '2026-01-01T00:00:00Z', until: '2099-01-01T00:00:00Z', expired, ...place } });
const ids = (tasks: readonly { id: string }[] | undefined) => (tasks ?? []).map((t) => t.id);

describe('the machine a computer name stands for', () => {
  it('is the local one for the name of the hub\'s computer', () => {
    expect(machineOf('DESK', pool, 'desk')).toBe(pc);
    expect(machineOf('DESK', pool, '')).toBeNull();
  });

  it('is found by id or label, whatever the case', () => {
    expect(machineOf('BOX1', pool, 'desk')).toBe(box);
    expect(machineOf(' old WORKSTATION ', pool, 'desk')).toBe(box);
  });

  it('is never guessed: no part of a name, no empty name, none of two that fit', () => {
    expect(machineOf('box', pool, 'desk')).toBeNull();
    expect(machineOf('', [{ id: 'x', label: '', kind: 'ssh' }], '')).toBeNull();
    const twins = [box, { id: 'box2', label: 'Old workstation', kind: 'ssh' }];
    expect(machineOf('Old workstation', twins, 'desk')).toBeNull();
  });

  it('goes by the id before the label of another', () => {
    const named = { id: 'other', label: 'box1', kind: 'ssh' };
    expect(machineOf('box1', [named, box], 'desk')).toBe(box);
  });

  it('without a local machine in the list the hub\'s computer is found like any other', () => {
    expect(machineOf('box1', [box, pi], 'box1')).toBe(box);
  });
});

describe('the tasks by machine', () => {
  it('go by `on` before `host`, and a machine without one is there with none', () => {
    const got = tasksByMachine(pool, [held('a/one', { host: 'desk' }), held('a/two', { host: 'desk', on: 'box1' })], 'desk');
    expect(ids(got.byMachine.get('pc'))).toEqual(['a/one']);
    expect(ids(got.byMachine.get('box1'))).toEqual(['a/two']);
    expect(got.byMachine.get('pi')).toEqual([]);
    expect(got.others).toEqual([]);
  });

  it('leave out a task nobody holds and one whose claim ran out', () => {
    const got = tasksByMachine(pool, [task('a/free'), held('a/ran', { host: 'desk' }, true)], 'desk');
    expect([...got.byMachine.values()].flat()).toEqual([]);
    expect(got.others).toEqual([]);
  });

  it('stand under the name of their claim when no machine fits, those without a name last', () => {
    const tasks = [held('a/none', {}), held('a/z', { host: 'Zed' }), held('a/b', { host: 'attic' }), held('a/z2', { host: 'ZED' })];
    const got = tasksByMachine(pool, tasks, 'desk');
    expect(got.others.map((o) => [o.name, ids(o.tasks)])).toEqual([
      ['attic', ['a/b']],
      ['Zed', ['a/z', 'a/z2']],
      ['', ['a/none']],
    ]);
  });

  it('without a pool every task in work is under the other machines', () => {
    expect(tasksByMachine([], [held('a/one', { host: 'desk' })], 'desk').others).toHaveLength(1);
  });
});
