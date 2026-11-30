import { describe, expect, it } from 'vitest';
import { MAX_NAME, parseEngineVars, refusalOf } from './engineVars';

describe('the variables the engine gets', () => {
  it('reads what the hub answers and nothing else', () => {
    const doc = { vars: [{ name: 'RULES_VAULT', set: true }, { name: 'OTHER', set: false }], defaults: ['RULES_VAULT'], max: 32 };
    expect(parseEngineVars(doc)).toEqual(doc);
    for (const bad of [null, [], { vars: [] }, { vars: [{ name: 1, set: true }], defaults: [], max: 32 }, { vars: [], defaults: [1], max: 32 }]) {
      expect(parseEngineVars(bad)).toBeNull();
    }
  });

  it('takes a name of letters, digits and _ once, up to the limit, as the hub does', () => {
    expect(refusalOf('RULES_VAULT', [], 32)).toBeNull();
    expect(refusalOf('_x1', [], 32)).toBeNull();
    for (const bad of ['', '1A', 'A-B', 'A B', 'A=B', 'Ä', 'A'.repeat(MAX_NAME + 1)]) expect(refusalOf(bad, [], 32)).toBe('invalid');
    expect(refusalOf('rules_vault', ['RULES_VAULT'], 32)).toBe('twice');
    expect(refusalOf('B', ['A'], 1)).toBe('max');
  });
});
