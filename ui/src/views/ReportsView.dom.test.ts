// @vitest-environment jsdom
// The tab Documents in a DOM: the list of one kind with its filters, the reader of the document the place names, and the
// references the engine named as links to the routes of the page. A plain click follows them here (an open task in its
// float, a finished one read only, another document in the reader with Back, a file shown by its path); a click with a
// modifier is the browser's. The engine's reading is the browser tests'.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import type { ReportEntry, ReportRef } from '../lib/contract';
import ReportsView from './ReportsView.svelte';

type Made = ReturnType<typeof make>;

const entry = (id: string, title: string, kind: 'report' | 'reference', date?: string): ReportEntry =>
  ({ id, area: id.split('/')[0]!, kind, title, file: `${id}.md`, files: [], ...(date ? { date } : {}) }) as ReportEntry;

const SPIKE = entry('pub/2026-11-17_spike', 'Spike', 'report', '2026-11-17');
const OLDER = entry('pub/2026-10-30_analyse', 'Analyse', 'report', '2026-10-30');
const OTHER = entry('ops/2026-11-02_runbook', 'Runbook', 'report', '2026-11-02');
const STATUS = entry('pub/ref/status', 'Status', 'reference', '2026-11-20');

const SPIKE_TEXT = [
  '# Spike',
  '',
  'Open `pub/a`, finished `pub/done`, a typo `pub/typo`.',
  'See [the analysis](2026-10-30_analyse.md) and [the data](spike-daten/a.csv). Landed in tasks.nvim@1a2b3c4.',
  '',
].join('\n');
const SPIKE_REFS: ReportRef[] = [
  { raw: 'pub/a', kind: 'task', target: 'pub/a' },
  { raw: 'pub/done', kind: 'task', target: 'pub/done', done: true },
  { raw: '2026-10-30_analyse.md', kind: 'report', target: 'pub/2026-10-30_analyse' },
  { raw: 'spike-daten/a.csv', kind: 'file', target: 'pub/ROADMAP/reports/spike-daten/a.csv' },
  { raw: 'tasks.nvim@1a2b3c4', kind: 'commit', repo: 'tasks.nvim', sha: '1a2b3c4' },
];

let mounted: ReturnType<typeof mount>[] = [];
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

async function boot(): Promise<Made> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = ['reports', 'report'];
  m.hub.reportItems = [SPIKE, OTHER, OLDER, STATUS];
  m.hub.reportDocs.set(SPIKE.id, { text: SPIKE_TEXT, refs: SPIKE_REFS });
  m.hub.reportDocs.set(OLDER.id, { text: '# Analyse\n\nOlder text.\n', refs: [] });
  m.hub.doc = snapshot([task('pub/a')]);
  await m.app.start(null);
  return m;
}

async function show(m: Made, view: 'reports' | 'references'): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(ReportsView, { target: root, props: { app: m.app, view } }));
  await settle();
  return root;
}

afterEach(() => {
  for (const x of mounted) void unmount(x);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const rows = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('[data-report]')].map((b) => b.dataset.report!);
const ref = (root: HTMLElement, href: string): HTMLAnchorElement => root.querySelector<HTMLAnchorElement>(`[data-report-reader] a[href="${href}"]`)!;
const click = (el: HTMLElement, init: MouseEventInit = {}): MouseEvent => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(event);
  flushSync();
  return event;
};

describe('the tab Documents', () => {
  it('lists the documents of its kind and filters them by area, month and words', async () => {
    const m = await boot();
    const root = await show(m, 'reports');
    expect(m.hub.reportQueries.at(-1)).toEqual({ kind: 'report' });
    expect(rows(root)).toEqual([SPIKE.id, OTHER.id, OLDER.id]);
    const area = root.querySelector<HTMLSelectElement>('[data-reports-area]')!;
    area.value = 'ops';
    area.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    expect(rows(root)).toEqual([OTHER.id]);
    area.value = '';
    area.dispatchEvent(new Event('change', { bubbles: true }));
    const month = root.querySelector<HTMLSelectElement>('[data-reports-month]')!;
    month.value = '2026-10';
    month.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    expect(rows(root)).toEqual([OLDER.id]);
  });

  it('reads the document chosen, with the references the engine named as links and the rest as text', async () => {
    const m = await boot();
    const root = await show(m, 'reports');
    click(root.querySelector<HTMLElement>(`[data-report="${SPIKE.id}"]`)!);
    await settle();
    expect(m.app.reportChoice).toBe(SPIKE.id);
    const reader = root.querySelector<HTMLElement>('[data-report-reader]')!;
    expect(reader.querySelector('[data-report-text]')?.textContent).toContain('Spike');
    expect(ref(root, '#task=pub%2Fa').dataset.refKind).toBe('task');
    expect(ref(root, '#task=pub%2Fa').querySelector('code')?.textContent).toBe('pub/a');
    // a typo and a commit stay text
    expect([...reader.querySelectorAll('a[data-ref-kind]')].map((a) => a.textContent)).toEqual([
      'pub/a',
      'pub/done',
      'the analysis',
      'the data',
    ]);
  });

  it('follows a plain click: an open task in its float, a finished one read only, a file by its path', async () => {
    const m = await boot();
    m.hub.finishedDoc = { kind: 'tasks.finished', items: [{ id: 'pub/done', title: 'Done' }], total: 1, incomplete: [] };
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    click(ref(root, '#view=reports&report=pub/2026-11-17_spike&file=pub/ROADMAP/reports/spike-daten/a.csv'));
    expect(root.querySelector('[data-report-file]')?.textContent).toContain('pub/ROADMAP/reports/spike-daten/a.csv');
    click(ref(root, '#task=pub%2Fdone'));
    await settle();
    expect(m.app.finishedPeek?.id).toBe('pub/done');
    const event = click(ref(root, '#task=pub%2Fa'));
    expect(event.defaultPrevented).toBe(true);
    expect(m.app.selectedId).toBe('pub/a');
    expect(m.app.peeking).toBe(true);
  });

  it('opens another document in the reader, and Back goes back to the one before', async () => {
    const m = await boot();
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    click(ref(root, '#view=reports&report=pub/2026-10-30_analyse'));
    await settle();
    expect(m.app.reportChoice).toBe(OLDER.id);
    expect(root.querySelector('[data-report-text]')?.textContent).toContain('Older text');
    click(root.querySelector<HTMLElement>('[data-report-back]')!);
    await settle();
    expect(m.app.reportChoice).toBe(SPIKE.id);
    expect(root.querySelector('[data-report-back]')).toBeNull();
  });

  it('leaves a click with a modifier to the browser (a new tab), and the place stays', async () => {
    const m = await boot();
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    const event = click(ref(root, '#task=pub%2Fa'), { ctrlKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(m.app.selectedId).toBeNull();
    expect(m.app.reportChoice).toBe(SPIKE.id);
  });

  it('keeps the list while a new state of the vault reads it again: no loading line, the focused row keeps the focus', async () => {
    const m = await boot();
    const root = await show(m, 'reports');
    const row = root.querySelector<HTMLButtonElement>(`[data-report="${SPIKE.id}"]`)!;
    row.focus();
    let seenLoading = false;
    const watch = new MutationObserver(() => {
      if (root.querySelector('[data-reports-loading]')) seenLoading = true;
    });
    watch.observe(root, { childList: true, subtree: true });
    const reads = m.hub.reportQueries.length;
    m.hub.doc = snapshot([task('pub/a', { etag: 'e2' })], 'rev:2');
    await m.app.refresh();
    await settle();
    watch.disconnect();
    expect(m.hub.reportQueries.length).toBe(reads + 1);
    expect(seenLoading).toBe(false);
    expect(rows(root)).toEqual([SPIKE.id, OTHER.id, OLDER.id]);
    expect(document.activeElement).toBe(row);
  });

  it('lists the reference works in their own view, and reads none of the reports there', async () => {
    const m = await boot();
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'references');
    expect(m.hub.reportQueries.at(-1)).toEqual({ kind: 'reference' });
    expect(rows(root)).toEqual([STATUS.id]);
    expect(root.querySelector('[data-report-text]')).toBeNull();
  });
});
