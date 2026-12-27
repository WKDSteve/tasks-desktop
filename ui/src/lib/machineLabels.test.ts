import { describe, expect, it } from 'vitest';
import { labelFor, LABEL_MAX, parseLabels, serializeLabels, withLabel } from './machineLabels';

describe('the display names of machines', () => {
  it('keeps one per machine, whatever the case of its name, and takes an empty one off', () => {
    const named = withLabel(new Map(), 'STEVESPC', '  Desk  ');
    expect([labelFor(named, 'STEVESPC'), labelFor(named, 'stevespc'), labelFor(named, 'other')]).toEqual(['Desk', 'Desk', 'other']);
    expect(labelFor(withLabel(named, 'stevespc', ' '), 'STEVESPC')).toBe('STEVESPC');
  });

  it('survives its own text, cuts a long name and takes nothing from a broken one', () => {
    const named = withLabel(withLabel(new Map(), 'a', 'x'.repeat(100)), '__proto__', 'p');
    const read = parseLabels(serializeLabels(named));
    expect(read.get('a')).toHaveLength(LABEL_MAX);
    expect(read.get('__proto__')).toBe('p');
    for (const broken of [null, '', '{', '{"a":"b"}', '[1,[2,3],["only"],["a",4]]']) expect(parseLabels(broken).size).toBe(0);
  });
});
