// The window "Versions": what it says of the build and of the engine that answers, for the hub and the web variant, and
// for a hub that does not answer. The rows themselves are the kit's.
import { versionsGroups, versionsLabels } from 'appkit-ui/versions';
import { describe, expect, it } from 'vitest';
import type { About } from './about';
import type { BuildInfo } from './buildInfo';
import { translate, type Key } from './i18n';
import { systemOf, versionsOf } from './versions';

const PIN = 'a'.repeat(40);
const LIB = 'b'.repeat(40);
const APP = 'c'.repeat(40);
const TESTING = 'd'.repeat(40);
const build: BuildInfo = {
  commit: null,
  date: null,
  channel: null,
  tag: null,
  buildNumber: null,
  kit: { version: 'v1.2.3', commit: 'e'.repeat(40) },
  engine: { repo: 'https://github.com/WKDSteve/tasks.nvim', commit: PIN },
  lib: { repo: 'https://github.com/WKDSteve/lib.nvim', commit: LIB },
  testing: { repo: 'https://github.com/WKDSteve/testing.nvim', commit: TESTING },
};
const about: About = {
  app: 'tasks-desktop',
  version: '0.4.1',
  build: null,
  os: 'windows',
  arch: 'x86_64',
  mode: null,
  engine: { version: '0.9.0', git: PIN.slice(0, 7), nvim: '0.12.2' },
  engineProblem: null,
  marker: null,
  pinned: { engine: PIN, lib: LIB },
};
const t = (key: Key, params: Record<string, string | number> = {}) => translate('en', key, params);
/** The rows as `group/row: value`, and the note of the engine. */
const rows = (doc: About | null, b: BuildInfo = build, web = false): string[] =>
  versionsGroups(versionsOf(doc, b, web, web ? 'Windows' : null, t), versionsLabels((k) => t(k as Key))).flatMap((g) => [
    ...g.rows.map((r) => `${g.heading}/${r.label}: ${r.value}`),
    ...(g.note ? [`${g.heading}: ${g.note.state}`] : []),
  ]);

describe('what the window Versions says', () => {
  it('names the program, the kit, the engines it carries and the engine that answers', () => {
    const out = rows(about);
    expect(out).toContain('tasks-desktop/Version: 0.4.1');
    expect(out).toContain('tasks-desktop/Release: local build, from no release');
    expect(out).toContain('Built with/appkit: v1.2.3 (eeeeeee)');
    expect(out).toContain('Built with/testing.nvim: ddddddd');
    expect(out).toContain('tasks.nvim/Running: aaaaaaa');
    expect(out).toContain('tasks.nvim/Runs in: Neovim 0.12.2');
    expect(out).toContain('tasks.nvim: same');
    expect(out).toContain('Environment/System: windows x86_64');
  });

  it('says when another engine answers than the one of the build', () => {
    expect(rows({ ...about, engine: { version: null, git: 'f'.repeat(40), nvim: null } })).toContain('tasks.nvim: differs');
  });

  it('takes the commit of the page, else the one the program was built from, and names the release', () => {
    expect(rows({ ...about, build: '1234567' })).toContain('tasks-desktop/Commit: 1234567');
    const latest = rows({ ...about, build: '1234567' }, { ...build, commit: APP, channel: 'latest', buildNumber: '12' });
    expect(latest).toEqual(expect.arrayContaining(['tasks-desktop/Commit: ccccccc', 'tasks-desktop/Release: latest', 'tasks-desktop/Build number: 12']));
    // the build word of the web variant is no commit
    expect(rows({ ...about, build: 'main@1234567 2026-12-28' })).toContain('tasks-desktop/Commit: unknown');
  });

  it('never takes the version of no release for one', () => {
    expect(rows({ ...about, version: '0.0.0' })).toContain('tasks-desktop/Version: unknown');
  });

  it('says why no engine is named: none runs, one does not answer, one names no commit', () => {
    expect(rows({ ...about, engine: null })).toContain('tasks.nvim/Running: no engine answers');
    expect(rows({ ...about, engine: null, engineProblem: 'engine_busy' }).join('\n')).toContain('did not answer (engine_busy)');
    expect(rows({ ...about, engine: { version: null, git: 'unknown', nvim: null } })).toContain('tasks.nvim/Running: answers, but names no commit');
  });

  it('still tells the build when the hub does not answer', () => {
    const out = rows(null);
    expect(out).toContain('tasks.nvim/Running: the hub does not answer');
    expect(out).toContain('tasks.nvim/Pinned: aaaaaaa');
    expect(out).toContain('Built with/lib.nvim: bbbbbbb');
  });

  it('in the web variant names the runtime of the page, no Neovim and no engine it does not carry', () => {
    const out = rows({ ...about, version: '0.0.0', os: 'web', arch: 'wasm', mode: 'web', engine: { version: null, git: PIN, nvim: 'web+Lua5.4' } }, build, true);
    expect(out).toContain('tasks.nvim/Runs in: in the browser (web+Lua5.4)');
    expect(out).toContain('Environment/System: Windows');
    expect(out.join('\n')).not.toMatch(/Neovim|testing\.nvim|wasm/);
    expect(out[0]).toContain('tasks-web/');
  });

  it('takes the system only where the browser names it', () => {
    expect(systemOf({ userAgentData: { platform: 'Linux' } })).toBe('Linux');
    expect(systemOf({ userAgentData: { platform: '' } })).toBeNull();
    expect(systemOf({ userAgent: 'Mozilla/5.0 (Windows)' })).toBeNull();
  });
});
