// The head of a path as a form (lib/paths.ts, capability `path_set`): the engine's head turned into the form and back
// into the one operation with only what changed. No rule of the engine is tested (or made) here: a project that does
// not exist, an icon that is none and a cover that is no picture are the engine's to judge.
import { describe, expect, it } from 'vitest';
import { headForm, headOp, PATH_STATUSES } from './paths';

const ENTRY = {
  title: 'Lua lernen',
  status: 'doing' as const,
  project: 'lib/curriculum',
  areas: ['lib', 'tools'],
  tags: ['on-workstation', 'rust'] as [string, ...string[]],
  links: ['https://www.lua.org'],
  icon: { kind: 'emoji' as const, value: '🌙' },
  cover: 'assets/cover.png',
  due: '2027-01-05',
};

describe('headForm', () => {
  it('turns the head the engine read into the texts of the form', () => {
    expect(headForm(ENTRY)).toEqual({
      title: 'Lua lernen',
      status: 'doing',
      project: 'lib/curriculum',
      plan: '',
      phase: '',
      areas: 'lib, tools',
      tags: 'on-workstation, rust',
      links: 'https://www.lua.org',
      icon: '🌙',
      cover: 'assets/cover.png',
      due: '2027-01-05',
    });
  });

  it('reads a path without a head field as empty, and a status that is none (or done) as planning', () => {
    expect(headForm({ title: 'T', areas: [] })).toEqual({ title: 'T', status: 'planning', project: '', plan: '', phase: '', areas: '', tags: '', links: '', icon: '', cover: '', due: '' });
    expect(headForm({ title: 'T', areas: [], status: 'done' }).status).toBe('planning');
  });

  it('offers the three states a path is moved between by hand, not done', () => {
    expect(PATH_STATUSES).toEqual(['planning', 'doing', 'parked']);
  });
});

describe('headOp', () => {
  const before = headForm(ENTRY);

  it('sends another target day, and null for an emptied one', () => {
    expect(headOp('lib/lua', 'e1', before, { ...before, due: '2027-02-01' })).toMatchObject({ op: 'path_set', patch: { due: '2027-02-01' } });
    expect(headOp('lib/lua', 'e1', before, { ...before, due: '' })).toMatchObject({ patch: { due: null } });
  });

  it('sends the plan and the stage it changed, and removes an emptied one', () => {
    const inPlan = headForm({ ...ENTRY, plan: 'lib/app', phase: 'lernen' });
    expect(headOp('lib/lua', 'e1', before, { ...before, plan: 'lib/app', phase: 'lernen' })).toEqual({
      op: 'path_set', id: 'lib/lua', patch: { plan: 'lib/app', phase: 'lernen' }, if_match: 'e1',
    });
    expect(headOp('lib/lua', 'e1', inPlan, { ...inPlan, phase: 'bau' })).toMatchObject({ patch: { phase: 'bau' } });
    expect(headOp('lib/lua', 'e1', inPlan, { ...inPlan, plan: '', phase: '' })).toMatchObject({ patch: { plan: null, phase: null } });
  });

  it('sends nothing for a form that was not changed', () => {
    expect(headOp('lib/lua', 'e1', before, { ...before })).toBeNull();
    // the same list written with other blanks is no change
    expect(headOp('lib/lua', 'e1', before, { ...before, areas: ' lib ,tools ' })).toBeNull();
  });

  it('sends only the keys that changed, on the version read', () => {
    expect(headOp('lib/lua', 'e1', before, { ...before, title: '  Lua richtig  ', status: 'parked' })).toEqual({
      op: 'path_set',
      id: 'lib/lua',
      patch: { title: 'Lua richtig', status: 'parked' },
      if_match: 'e1',
    });
  });

  it('removes a key whose field was emptied (null), also a list', () => {
    expect(headOp('lib/lua', undefined, before, { ...before, project: '', links: '', areas: '', tags: '', icon: ' ', cover: '' })).toEqual({
      op: 'path_set',
      id: 'lib/lua',
      patch: { project: null, links: null, areas: null, tags: null, icon: null, cover: null },
    });
  });

  it('sends a list as a list, in the order typed', () => {
    expect(headOp('lib/lua', 'e1', before, { ...before, areas: 'tools, lib, docs', links: 'https://a.example, https://b.example' })).toMatchObject({
      patch: { areas: ['tools', 'lib', 'docs'], links: ['https://a.example', 'https://b.example'] },
    });
  });

  it('sends the tags as a list, takes them away when emptied, and sends nothing for a form of an engine that says none', () => {
    expect(headOp('lib/lua', 'e1', before, { ...before, tags: 'rust,  not-on-workstation ,' })).toMatchObject({ patch: { tags: ['rust', 'not-on-workstation'] } });
    expect(headOp('lib/lua', 'e1', before, { ...before, tags: ' ' })).toMatchObject({ patch: { tags: null } });
    // no `tags` read (no capability): both sides are empty, the key is not written
    const none = headForm({ ...ENTRY, tags: undefined });
    expect(none.tags).toBe('');
    expect(headOp('lib/lua', 'e1', none, { ...none, title: 'Neu' })).toMatchObject({ patch: { title: 'Neu' } });
    expect((headOp('lib/lua', 'e1', none, { ...none, title: 'Neu' }) as { patch: object }).patch).not.toHaveProperty('tags');
  });

  it('sends a list written in another order (the order is the first area, the engine keeps it)', () => {
    expect(headOp('lib/lua', 'e1', before, { ...before, areas: 'tools, lib' })).toMatchObject({ patch: { areas: ['tools', 'lib'] } });
  });

  it('never empties the title: a blank one is said, with other changes too, and nothing is sent', () => {
    expect(headOp('lib/lua', 'e1', before, { ...before, title: '   ' })).toEqual({ blankTitle: true });
    expect(headOp('lib/lua', 'e1', before, { ...before, title: '', status: 'parked' })).toEqual({ blankTitle: true });
  });

  it('judges only the links the person added: a bad one the file holds does not stop another change', () => {
    const had = { ...before, links: 'ftp://old, https://ok.example' };
    expect(headOp('lib/lua', 'e1', had, { ...had, title: 'Renamed' })).toMatchObject({ patch: { title: 'Renamed' } });
    // keeping it while adding another is fine, adding a bad one is not
    expect(headOp('lib/lua', 'e1', had, { ...had, links: 'ftp://old, https://ok.example, https://new.example' })).toMatchObject({
      patch: { links: ['ftp://old', 'https://ok.example', 'https://new.example'] },
    });
    expect(headOp('lib/lua', 'e1', had, { ...had, links: 'ftp://old, gopher://new' })).toEqual({ badLink: 'gopher://new' });
  });

  it('names a link that is no web address and sends nothing', () => {
    expect(headOp('lib/lua', 'e1', before, { ...before, links: 'https://ok.example, ftp://x' })).toEqual({ badLink: 'ftp://x' });
  });
});
