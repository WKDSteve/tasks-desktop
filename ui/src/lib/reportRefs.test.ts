import { describe, expect, it } from 'vitest';
import { parseMarkdown, type Inline } from 'appkit-ui/markdown';
import type { ReportRef } from './contract';
import { actionOf, refsOf, reportRoute, viewOfReport } from './reportRefs';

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
});
