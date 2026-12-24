import { describe, expect, it } from 'vitest';
import { parseMarker } from './marker';

describe('the marker file of a vault', () => {
  it('is read as the hub tells of it: there, not there, refused', () => {
    expect(parseMarker({ present: true, layout_version: 1 })).toEqual({ present: true, layoutVersion: 1, problem: null });
    expect(parseMarker({ present: false, layout_version: null })).toEqual({ present: false, layoutVersion: null, problem: null });
    expect(parseMarker({ present: true, problem: 'tasks-vault.json: not valid JSON' })).toEqual({
      present: true,
      layoutVersion: null,
      problem: 'tasks-vault.json: not valid JSON',
    });
  });

  it('is unknown for a hub that does not tell, and a version that is no version is left out', () => {
    for (const value of [undefined, null, 'x', {}, { present: 'yes' }, { layout_version: 1 }]) expect(parseMarker(value)).toBeNull();
    for (const layout_version of ['1', 0, 1.5]) expect(parseMarker({ present: true, layout_version })?.layoutVersion).toBeNull();
  });
});
