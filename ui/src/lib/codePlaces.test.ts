import { describe, expect, it } from 'vitest';
import { byRepo, fileHref, placeLabel, repoHref, type CodePlace } from './codePlaces';

const place = (p: Partial<CodePlace> & Pick<CodePlace, 'place' | 'repo' | 'path'>): CodePlace =>
  ({ docmap: 'no_map', ...p }) as CodePlace;

describe('the places in code of a task', () => {
  it('are grouped by repo in the order the task names them', () => {
    const groups = byRepo([
      place({ place: 'lua/a.lua', repo: 'lib.nvim', path: 'lua/a.lua', github: 'https://github.com/o/lib.nvim' }),
      place({ place: 'appkit:x.rs', repo: 'appkit', path: 'x.rs' }),
      place({ place: 'lua/b.lua#M.f', repo: 'lib.nvim', path: 'lua/b.lua', name: 'M.f' }),
    ]);
    expect(groups.map((g) => [g.repo, g.github, g.places.map((p) => p.place)])).toEqual([
      ['lib.nvim', 'https://github.com/o/lib.nvim', ['lua/a.lua', 'lua/b.lua#M.f']],
      ['appkit', null, ['appkit:x.rs']],
    ]);
  });

  it('take the address of a repo from a later place when the first has none', () => {
    const groups = byRepo([
      place({ place: 'a', repo: 'r', path: 'a' }),
      place({ place: 'b', repo: 'r', path: 'b', github: 'https://github.com/o/r' }),
    ]);
    expect(groups[0]?.github).toBe('https://github.com/o/r');
  });

  it('read as their path, / for the root, the function behind #', () => {
    expect(placeLabel({ path: 'lua/a.lua', name: 'M.f' })).toBe('lua/a.lua#M.f');
    expect(placeLabel({ path: 'lua' })).toBe('lua');
    expect(placeLabel({ path: '' })).toBe('/');
  });
});

describe('the addresses on GitHub', () => {
  it('a repository and a file of GitHub are taken as the engine gave them', () => {
    expect(repoHref('https://github.com/WKDSteve/tasks.nvim')).toBe('https://github.com/WKDSteve/tasks.nvim');
    expect(fileHref('https://github.com/o/r/blob/HEAD/lua/my%20file.lua')).toBe('https://github.com/o/r/blob/HEAD/lua/my%20file.lua');
    expect(fileHref('https://github.com/o/r')).toBe('https://github.com/o/r');
  });

  it('anything else is refused', () => {
    for (const bad of [
      'javascript:alert(1)',
      'https://evil.example/o/r',
      'https://github.com.evil.example/o/r',
      'http://github.com/o/r',
      'https://github.com/o/r/tree/main',
      'https://user@github.com/o/r',
      'https://github.com/o',
      ' https://github.com/o/r',
      42,
      undefined,
    ]) {
      expect(repoHref(bad), String(bad)).toBeNull();
    }
    for (const bad of [
      'https://github.com/o/r/blob/HEAD/../../x',
      'https://github.com/o/r/blob/main/x',
      'https://github.com/o/r/blob/HEAD/a b',
      'https://evil.example/o/r/blob/HEAD/x',
    ]) {
      expect(fileHref(bad), bad).toBeNull();
    }
  });

  it('a dot segment, also written with %2e, and a repository named .. are refused: the link stays in its repository', () => {
    for (const bad of [
      'https://github.com/o/r/blob/HEAD/%2e%2e/%2e%2e/%2e%2e/%2e%2e/evil/repo',
      'https://github.com/o/r/blob/HEAD/a/.%2E/b',
      'https://github.com/o/r/blob/HEAD/a/%2e./b',
      'https://github.com/o/r/blob/HEAD/a/%2E',
      'https://github.com/o/r/blob/HEAD/a/./b',
      'https://github.com/o/..',
    ]) {
      expect(fileHref(bad), bad).toBeNull();
    }
    expect(repoHref('https://github.com/o/..')).toBeNull();
    expect(repoHref('https://github.com/o/.')).toBeNull();
    // a dot in a name is no segment
    expect(repoHref('https://github.com/o/.github')).toBe('https://github.com/o/.github');
    expect(repoHref('https://github.com/o/a..b')).toBe('https://github.com/o/a..b');
    expect(fileHref('https://github.com/o/r/blob/HEAD/.github/a..b.yml')).toBe('https://github.com/o/r/blob/HEAD/.github/a..b.yml');
  });
});
