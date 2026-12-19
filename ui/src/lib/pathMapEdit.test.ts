// The writes of the competence map: one `path_set` or `project_set` at the one that builds on it, on the version read;
// the gate of the file changes only when the arrow's gate differs, and the last requirement taken takes the gate along.
import { describe, expect, it } from 'vitest';
import { canRequire, editRequireOp, gateOf, othersOf, requireOp, type RequireHolder } from './pathMapEdit';

const path = (extra: Partial<RequireHolder> = {}): RequireHolder => ({ kind: 'path', id: 'lib/b', etag: 'sha256:b', ...extra });
const soft = (id: string) => ({ id, gate: 'soft' as const, kind: 'path' as const, met: false });
const hard = (id: string) => ({ id, gate: 'hard' as const, kind: 'path' as const, met: false });

describe('requireOp', () => {
  it('writes a hard requirement with its gate on a path that names none, on the version read', () => {
    expect(requireOp(path(), 'lib/a', 'hard')).toEqual({ op: 'path_set', id: 'lib/b', patch: { requires: ['lib/a'], requires_gate: 'hard' }, if_match: 'sha256:b' });
  });

  it('leaves a soft one at the default: no gate in the file', () => {
    expect(requireOp(path(), 'lib/a', 'soft')).toEqual({ op: 'path_set', id: 'lib/b', patch: { requires: ['lib/a'] }, if_match: 'sha256:b' });
  });

  it('keeps the order of the file and adds after it; the gate only when it changes', () => {
    const holder = path({ requires: [hard('lib/x')], requires_gate: 'hard' });
    expect(requireOp(holder, 'lib/a', 'hard')!).toMatchObject({ patch: { requires: ['lib/x', 'lib/a'] } });
    expect(requireOp(holder, 'lib/a', 'hard')!).not.toHaveProperty('patch.requires_gate');
    // soft on a hard file turns the whole file soft (null removes the key)
    expect(requireOp(holder, 'lib/a', 'soft')!).toMatchObject({ patch: { requires: ['lib/x', 'lib/a'], requires_gate: null } });
  });

  it('is a project_set at a project, without if_match when no version is known', () => {
    expect(requireOp({ kind: 'project', id: 'lib/p' }, 'lib/q', 'hard')).toEqual({ op: 'project_set', id: 'lib/p', patch: { requires: ['lib/q'], requires_gate: 'hard' } });
  });

  it('offers nothing for itself, a finished one, or a requirement named already', () => {
    expect(requireOp(path(), 'lib/b', 'hard')).toBeNull();
    expect(requireOp(path({ done: true }), 'lib/a', 'hard')).toBeNull();
    expect(requireOp(path({ requires: [soft('lib/a')] }), 'lib/a', 'hard')).toBeNull();
    expect(canRequire(path({ requires: [soft('lib/a')] }), 'lib/c')).toBe(true);
  });
});

describe('othersOf and gateOf', () => {
  it('counts the requirements a change of the gate turns along', () => {
    const holder = path({ requires: [soft('lib/x'), soft('lib/y')] });
    expect(gateOf(holder)).toBe('soft');
    expect(othersOf(holder, 'lib/a', 'hard')).toBe(2);
    expect(othersOf(holder, 'lib/a', 'soft')).toBe(0);
    expect(gateOf(path())).toBe('soft');
    expect(gateOf(path({ requires_gate: 'hard' }))).toBe('hard');
  });
});

describe('editRequireOp', () => {
  it('takes one requirement out and keeps the others in their order', () => {
    const holder = path({ requires: [hard('lib/x'), hard('lib/a'), hard('lib/y')], requires_gate: 'hard' });
    expect(editRequireOp(holder, 'lib/a', 'remove')).toEqual({ op: 'path_set', id: 'lib/b', patch: { requires: ['lib/x', 'lib/y'] }, if_match: 'sha256:b' });
  });

  it('takes the gate along with the last requirement', () => {
    expect(editRequireOp(path({ requires: [hard('lib/a')], requires_gate: 'hard' }), 'lib/a', 'remove')!).toMatchObject({ patch: { requires: null, requires_gate: null } });
    expect(editRequireOp(path({ requires: [soft('lib/a')] }), 'lib/a', 'remove')!).toMatchObject({ patch: { requires: null } });
    expect(editRequireOp(path({ requires: [soft('lib/a')] }), 'lib/a', 'remove')!).not.toHaveProperty('patch.requires_gate');
  });

  it('turns the gate of the file round', () => {
    expect(editRequireOp(path({ requires: [soft('lib/a')] }), 'lib/a', 'toggle')!).toMatchObject({ patch: { requires_gate: 'hard' } });
    expect(editRequireOp(path({ requires: [hard('lib/a')], requires_gate: 'hard' }), 'lib/a', 'toggle')!).toMatchObject({ patch: { requires_gate: null } });
  });

  it('does nothing for an arrow the file does not name, or at a finished one', () => {
    expect(editRequireOp(path({ requires: [soft('lib/a')] }), 'lib/z', 'remove')).toBeNull();
    expect(editRequireOp(path({ requires: [soft('lib/a')], done: true }), 'lib/a', 'toggle')).toBeNull();
  });
});
