// The build target of the three builds (desktop page, web page, vault part of the phone app) follows Vite's own
// `baseline-widely-available` value, not a number that has no relation to the browser matrix of the project.
import { describe, expect, it } from 'vitest';
import config from '../../vite.config.ts?raw';

describe('vite build target', () => {
  it('uses baseline-widely-available in every build', () => {
    const targets = [...config.matchAll(/^\s*target: '([^']+)'/gm)].map((m) => m[1]);
    expect(targets).toEqual(['baseline-widely-available', 'baseline-widely-available', 'baseline-widely-available']);
  });
});
