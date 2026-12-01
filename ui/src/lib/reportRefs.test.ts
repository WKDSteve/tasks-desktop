import { describe, expect, it } from 'vitest';
import { parseMarkdown, type Inline } from 'appkit-ui/markdown';
import type { ReportRef } from './contract';
import { actionOf, refsOf, reportRoute, ruleBody, viewOfReport } from './reportRefs';

const REFS: ReportRef[] = [
  { raw: 'ALL/open-task', kind: 'task', target: 'ALL/open-task' },
  { raw: 'ALL/done-task', kind: 'task', target: 'ALL/done-task', done: true },
  { raw: '../nachschlagewerke/status.md', kind: 'report', target: 'ALL/ref/status' },
  { raw: 'ALL/2026-01-05_older', kind: 'report', target: 'ALL/2026-01-05_older' },
  { raw: 'spike-daten/a.csv', kind: 'file', target: 'ALL/ROADMAP/reports/spike-daten/a.csv' },
  { raw: 'spike-daten/b.csv', kind: 'file', target: 'ALL/ROADMAP/reports/spike-daten/b.csv' },
  { raw: 'tasks.nvim@1a2b3c4', kind: 'commit', repo: 'tasks.nvim', sha: '1a2b3c4' },
];

const REPORT = 'ALL/2026-01-10_spike';

describe('the references of a report', () => {
  it('routes a report to its view, a reference work to the references', () => {
    expect(reportRoute('ALL/2026-01-10_spike')).toBe('#view=reports&report=ALL/2026-01-10_spike');
    expect(reportRoute('ALL/ref/status')).toBe('#view=references&report=ALL/ref/status');
    expect(viewOfReport('ALL/ref/status')).toBe('references');
    expect(viewOfReport('ALL/x')).toBe('reports');
  });

  it('gives each kind a route of the page; a commit is not followed here', () => {
    const { refs } = refsOf(REFS, REPORT);
    expect(refs('ALL/open-task')).toEqual({ kind: 'task', href: '#task=ALL%2Fopen-task' });
    expect(refs('../nachschlagewerke/status.md')).toEqual({ kind: 'report', href: '#view=references&report=ALL/ref/status' });
    expect(refs('spike-daten/a.csv')?.href).toBe(
      '#view=reports&report=ALL/2026-01-10_spike&file=ALL/ROADMAP/reports/spike-daten/a.csv',
    );
    expect(refs('tasks.nvim@1a2b3c4')).toBeNull();
    expect(refs('ALL/typo')).toBeNull();
    expect(actionOf(REFS[6]!)).toBeNull();
  });

  it('a commit with its address on GitHub opens there in a new tab; any other address stays text', () => {
    const url = 'https://github.com/octo-org/tasks.nvim/commit/1a2b3c4';
    const listed: ReportRef[] = [
      { raw: 'tasks.nvim@1a2b3c4', kind: 'commit', repo: 'tasks.nvim', sha: '1a2b3c4', url },
      { raw: 'x@1a2b3c5', kind: 'commit', repo: 'x', sha: '1a2b3c5', url: 'https://evil.example/x/commit/1a2b3c5' },
      { raw: 'y@1a2b3c6', kind: 'commit', repo: 'y', sha: '1a2b3c6', url: 'http://github.com/o/y/commit/1a2b3c6' },
      { raw: 'z@1a2b3c7', kind: 'commit', repo: 'z', sha: '1a2b3c7', url: 'https://github.com/o/z/tree/main' },
      { raw: 'h@1a2b3c8', kind: 'commit', repo: 'h', sha: '1a2b3c8', url: 'https://evil.example/o/h/commit/1a2b3c8' },
      { raw: 'g@1a2b3c9', kind: 'commit', repo: 'g', sha: '1a2b3c9', url: 'https://github.com.evil.example/o/g/commit/1a2b3c9' },
    ];
    const { refs, action } = refsOf(listed, REPORT);
    expect(refs('tasks.nvim@1a2b3c4')).toEqual({ kind: 'commit', href: url, external: true });
    expect(action(url)).toBeNull();
    for (const raw of ['x@1a2b3c5', 'y@1a2b3c6', 'z@1a2b3c7', 'h@1a2b3c8', 'g@1a2b3c9']) expect(refs(raw), raw).toBeNull();
    const tree = parseMarkdown('Landed in tasks.nvim@1a2b3c4 and `tasks.nvim@1a2b3c4`.', { refs });
    const found: Inline[] = [];
    const walk = (items: Inline[]): void => {
      for (const i of items) {
        if (i.t === 'ref') found.push(i);
        else if ('children' in i) walk(i.children);
      }
    };
    for (const b of tree) if (b.t === 'p') walk(b.children);
    expect(found.map((i) => i.t === 'ref' && [i.href, i.external])).toEqual([
      [url, true],
      [url, true],
    ]);
  });

  it('finds the action of a plain click by the route, one per file', () => {
    const { refs, action } = refsOf(REFS, REPORT);
    expect(action(refs('ALL/done-task')!.href)).toEqual({ kind: 'task', id: 'ALL/done-task', done: true });
    expect(action(refs('spike-daten/b.csv')!.href)).toEqual({ kind: 'file', path: 'ALL/ROADMAP/reports/spike-daten/b.csv' });
    expect(action('#nothing')).toBeNull();
  });

  it('every route is one the reader takes (a fragment)', () => {
    const { refs } = refsOf(REFS, REPORT);
    const tree = parseMarkdown('See `ALL/open-task`, ALL/done-task and [status](../nachschlagewerke/status.md).', { refs });
    const hrefs: string[] = [];
    const walk = (items: Inline[]): void => {
      for (const i of items) {
        if (i.t === 'ref') hrefs.push(i.href);
        if ('children' in i) walk(i.children);
      }
    };
    for (const b of tree) if (b.t === 'p') walk(b.children);
    expect(hrefs).toEqual(['#task=ALL%2Fopen-task', '#task=ALL%2Fdone-task', '#view=references&report=ALL/ref/status']);
  });

  it('a rule the engine found is a link to the report with its float open; in a code span, in a word, in italics', () => {
    const { refs, action } = refsOf([...REFS, { raw: 'ABC-12', kind: 'rule', target: 'ABC-12', ruleset: 'work' }], REPORT);
    const href = `${reportRoute(REPORT)}&rule=ABC-12`;
    expect(refs('ABC-12')).toEqual({ kind: 'rule', href });
    expect(action(href)).toEqual({ kind: 'rule', id: 'ABC-12' });
    expect(refs('ABC-13')).toBeNull();
    const tree = parseMarkdown('Kept by `ABC-12`, by ABC-12 and by _ABC-12_; ABC-13 is a typo.', { refs });
    const found: string[] = [];
    const walk = (items: Inline[]): void => {
      for (const i of items) {
        if (i.t === 'ref') found.push(`${i.kind}:${i.href}`);
        if ('children' in i) walk(i.children);
      }
    };
    for (const b of tree) if (b.t === 'p') walk(b.children);
    expect(found).toEqual([`rule:${href}`, `rule:${href}`, `rule:${href}`]);
  });

  it('the id of a reference work in running text opens the reference works; in a code span and as a word', () => {
    // tasks.nvim aa63e75: the engine lists `ALL/ref/status` itself (raw = the id), never the report `ref`.
    const { refs, action } = refsOf([...REFS, { raw: 'ALL/ref/status', kind: 'report', target: 'ALL/ref/status' }], REPORT);
    const href = '#view=references&report=ALL/ref/status';
    expect(refs('ALL/ref/status')).toEqual({ kind: 'report', href });
    expect(action(href)).toEqual({ kind: 'report', id: 'ALL/ref/status' });
    const tree = parseMarkdown('The status is `ALL/ref/status`; see ALL/ref/status too.', { refs });
    const found: string[] = [];
    const walk = (items: Inline[]): void => {
      for (const i of items) {
        if (i.t === 'ref') found.push(`${i.kind}:${i.href}`);
        if ('children' in i) walk(i.children);
      }
    };
    for (const b of tree) if (b.t === 'p') walk(b.children);
    expect(found).toEqual([`report:${href}`, `report:${href}`]);
  });

  it('the text of a rule drops its first heading when it names the rule (the float says id and title)', () => {
    expect(ruleBody('\n#### `ABC-12` - Shared checkouts\n\nThe text.\n', 'ABC-12')).toBe('The text.\n');
    expect(ruleBody('## Another heading\n\nThe text.\n', 'ABC-12')).toBe('## Another heading\n\nThe text.\n');
    expect(ruleBody('The text without a heading.\n', 'ABC-12')).toBe('The text without a heading.\n');
  });
});
