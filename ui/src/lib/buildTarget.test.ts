// The build target of both page builds follows Vite's own `baseline-widely-available` value, not a number that has no
// relation to the browser matrix of the project.
import { describe, expect, it } from 'vitest';
import config from '../../vite.config.ts?raw';

describe('vite build target', () => {
  it('uses baseline-widely-available in both builds', () => {
    const targets = [...config.matchAll(/^\s*target: '([^']+)'/gm)].map((m) => m[1]);
    expect(targets).toEqual(['baseline-widely-available', 'baseline-widely-available']);
  });
});
