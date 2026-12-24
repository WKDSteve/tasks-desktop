// The links of the note of a calendar entry: which file of the vault is what, and what stays text. Every name is invented.
import { parseMarkdown, type Inline } from 'appkit-ui/markdown';
import { describe, expect, it } from 'vitest';
import { noteLines, noteRefs, targetOfFile, vaultPath } from './noteLinks';

describe('vaultPath', () => {
  it('reads a link from the folder of the day file', () => {
    expect(vaultPath('Zeit/TIME', '../MEETINGS/call.md')).toBe('Zeit/MEETINGS/call.md');
    expect(vaultPath('Zeit/TIME', '../../pub/ROADMAP/tasks/a.md#notes')).toBe('pub/ROADMAP/tasks/a.md');
    expect(vaultPath('Zeit/TIME', './x.md')).toBe('Zeit/TIME/x.md');
  });

  it.each(['../../../etc/passwd', '../../../../a.md', '/pub/MEETINGS/a.md', 'C:/a.md', 'file:///c/a.md', 'javascript:alert(1)', '#only', '', '..\\..\\a.md'])(
    'takes no way out of the vault and no other scheme: %s',
    (link) => {
      expect(vaultPath('Zeit/TIME', link)).toBeNull();
    },
  );
});

describe('targetOfFile', () => {
  it.each([
    ['pub/ROADMAP/tasks/a.md', { kind: 'task', id: 'pub/a', done: false }],
    ['pub/ROADMAP/tasks/a/a.md', { kind: 'task', id: 'pub/a', done: false }],
    ['pub/Backlog/FEATURES/2026-10-24_a-b.md', { kind: 'task', id: 'pub/a-b', done: true }],
    ['pub/MEETINGS/call/call.md', { kind: 'meeting', id: 'pub/call' }],
    ['pub/CONTACTS/ada.md', { kind: 'contact', id: 'pub/ada' }],
    ['pub/ROADMAP/paths/rust.md', { kind: 'path', id: 'pub/rust' }],
    ['pub/ROADMAP/plans/p.md', { kind: 'plan', id: 'pub/p' }],
    ['pub/ROADMAP/projects/p.md', { kind: 'project', id: 'pub/p' }],
    ['pub/ROADMAP/reports/2026-11-01_run.md', { kind: 'report', id: 'pub/2026-11-01_run' }],
    ['ALL/ROADMAP/nachschlagewerke/status.md', { kind: 'report', id: 'ALL/ref/status' }],
  ])('%s', (path, target) => {
    expect(targetOfFile(path)).toEqual(target);
  });

  it.each(['pub/MEETINGS/call/assets/plan.pdf', 'pub/MEETINGS/call/other.md', 'pub/ROADMAP/TASKS.md', 'pub/TIME/2026-11-01.md', 'README.md', 'pub/ROADMAP/nachschlagewerke/README.md'])(
    'is nothing the page shows: %s',
    (path) => {
      expect(targetOfFile(path)).toBeNull();
    },
  );
});

describe('noteRefs', () => {
  const inlines = (text: string, opens = () => true): Inline[] => {
    const block = parseMarkdown(noteLines(text), { refs: noteRefs('Zeit', opens).refs })[0];
    return block?.t === 'p' ? block.children : [];
  };

  it('makes a link of the page of a file it shows, and leaves the words of any other', () => {
    expect(inlines('[call](../MEETINGS/call.md)')[0]).toMatchObject({ t: 'ref', kind: 'meeting', href: '#view=meetings&meeting=Zeit%2Fcall' });
    expect(inlines('[plan](../MEETINGS/call/assets/plan.pdf)')[0]).toMatchObject({ t: 'link', href: null });
    expect(inlines('[call](../MEETINGS/call.md)', () => false)[0]).toMatchObject({ t: 'link', href: null });
    expect(inlines('[x](javascript:alert%281%29)').some((i) => i.t === 'ref' || (i.t === 'link' && i.href !== null))).toBe(false);
  });

  it('opens https addresses outside, written as a link or as a word', () => {
    expect(inlines('[doc](https://example.org/a)')[0]).toMatchObject({ t: 'link', href: 'https://example.org/a' });
    expect(inlines('see https://example.org/b now').find((i) => i.t === 'ref')).toMatchObject({ href: 'https://example.org/b', external: true });
  });

  it('keeps the lines as they were typed', () => {
    expect(inlines('one\ntwo').map((i) => i.t)).toEqual(['text', 'br', 'text']);
    expect(noteLines('one\n\ntwo')).toBe('one\n\ntwo');
  });

  it('knows the target of its own routes only', () => {
    const links = noteRefs('Zeit', () => true);
    const href = links.refs('../../pub/ROADMAP/tasks/a.md', 'link')!.href;
    expect(links.target(href)).toEqual({ kind: 'task', id: 'pub/a', done: false });
    expect(links.target('#task=pub%2Fb')).toBeNull();
  });
});
