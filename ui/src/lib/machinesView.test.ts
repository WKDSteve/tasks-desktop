import { describe, expect, it } from 'vitest';
import type { Machines } from './contract';
import { machineQuery, parseMachineChoice } from './machineChoice';
import { countsTwice, machineCards, machinesWindow } from './machinesView';

const sum = (finished: number, extra: Record<string, unknown> = {}) => ({
  finished,
  by_finish: finished,
  closed: finished,
  days: [],
  areas: [],
  claims: [],
  ...extra,
});

const doc = (machines: unknown[], unknown: unknown, total: number): Machines =>
  ({ machines, unknown, total }) as unknown as Machines;

describe('machinesWindow', () => {
  it('is thirty days with today', () => {
    expect(machinesWindow('2026-03-30')).toEqual({ since: '2026-03-01', until: '2026-03-30' });
  });
});

describe('machineCards', () => {
  const days = [
    { day: '2026-03-23', count: 5 },
    { day: '2026-03-24', count: 1 },
    { day: '2026-03-30', count: 2 },
  ];

  it('counts today and the last seven days from the days of the engine', () => {
    const [card] = machineCards(doc([sum(8, { name: 'box', days })], sum(0), 8), '2026-03-30');
    expect([card?.today, card?.week, card?.month]).toEqual([2, 3, 8]);
  });

  it('puts the machine of the hub first, then the busiest, and the tasks of no machine last', () => {
    const cards = machineCards(
      doc([sum(1, { name: 'b' }), sum(9, { name: 'a' }), sum(0, { name: 'z', here: true })], sum(4), 14),
      '2026-03-30',
    );
    expect(cards.map((c) => c.key)).toEqual(['z', 'a', 'b', 'none']);
    expect(cards.at(-1)?.name).toBeNull();
  });

  it('shows no card of no machine while there is nothing to say of it', () => {
    expect(machineCards(doc([sum(1, { name: 'a' })], sum(0), 1), '2026-03-30').map((c) => c.key)).toEqual(['a']);
  });

  it('says when a task counts on two machines', () => {
    expect(countsTwice(doc([sum(1, { name: 'a' }), sum(1, { name: 'b' })], sum(1), 2))).toBe(true);
    expect(countsTwice(doc([sum(1, { name: 'a' })], sum(1), 2))).toBe(false);
  });
});

describe('the choice of a machine', () => {
  it('takes only what the engine takes', () => {
    expect(parseMachineChoice('box-1_x')).toBe('box-1_x');
    for (const bad of [null, 3, 'a.b', 'a b', '../x', 'x'.repeat(64)]) expect(parseMachineChoice(bad)).toBe('');
  });

  it('asks for nothing when it is all', () => {
    expect(machineQuery('')).toEqual({});
    expect(machineQuery('none')).toEqual({ machine: ['none'] });
  });
});
