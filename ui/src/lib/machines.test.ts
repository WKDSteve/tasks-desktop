import { describe, expect, it } from 'vitest';
import { machineRows } from './machines';

const all = () => true;
const facts = { worked_on: ['alpha', 'beta'], finished_on: 'alpha', checked_on: ['pool-pi'] };

describe('the machines of a task', () => {
  it('names each fact in a row of its own, the checked one with the note about red runs', () => {
    expect(machineRows(facts, all)).toEqual([
      { id: 'worked', label: 'machines.worked', names: 'alpha, beta', note: undefined },
      { id: 'finished', label: 'machines.finished', names: 'alpha', note: undefined },
      { id: 'checked', label: 'machines.checked', names: 'pool-pi', note: 'machines.checked.note' },
    ]);
  });

  it('shows no row for what the document does not say', () => {
    expect(machineRows({ worked_on: [] }, all)).toEqual([]);
  });

  it('asks the capability of each fact', () => {
    const ids = (can: string) => machineRows(facts, (c) => c === can).map((r) => r.id);
    expect(ids('machines')).toEqual(['worked', 'finished']);
    expect(ids('checked_on')).toEqual(['checked']);
    expect(ids('claims')).toEqual([]);
  });
});
