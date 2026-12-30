// @vitest-environment jsdom
// The tab Documents in a DOM: the list of one kind with its filters, the reader of the document the place names, and the
// references the engine named as links to the routes of the page. A plain click follows them here (an open task in its
// float, a finished one read only, another document in the reader with Back, a file in the file view by its kind); a
// click with a modifier is the browser's. The engine's reading is the browser tests'.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import type { ReportEntry, ReportRef } from '../lib/contract';
import ReportsView from './ReportsView.svelte';

// jsdom has no modal dialog: the float of a rule (RuleFloat) opens and closes one
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

type Made = ReturnType<typeof make>;

// The file view and the highlighter are chunks of their own (`import()` in the view): loaded once here, so the first
// test that shows a file does not wait for their transform.
beforeAll(async () => {
  await import('./ReportFile.svelte');
  await import('./highlightLoader').then((m) => m.loadHighlight());
}, 60_000);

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

const RULE_TEXT = [
  '# Rules',
  '',
  'Kept by `ABC-12`; a stale one XYZ-07.',
  '',
].join('\n');
const RULE_REFS: ReportRef[] = [
  { raw: 'ABC-12', kind: 'rule', target: 'ABC-12', ruleset: 'work' },
  { raw: 'XYZ-07', kind: 'rule', target: 'XYZ-07', ruleset: 'work' },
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
    // The newest month that has a document, when the current one has none.
    expect(rows(root)).toEqual([SPIKE.id, OTHER.id]);
    root.querySelector<HTMLButtonElement>('[data-reports-all-months]')!.click();
    await settle();
    expect(rows(root)).toEqual([SPIKE.id, OTHER.id, OLDER.id]);
    expect(root.querySelector('[data-reports-all-months]')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('[data-reports-month]'));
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

  const type = (root: HTMLElement, text: string): void => {
    const box = root.querySelector<HTMLInputElement>('[data-reports-search]')!;
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
  };
  const asked = async (): Promise<void> => {
    await new Promise((r) => setTimeout(r, 300));
    await settle();
  };

  it('finds words of the text through the engine, and of title and id without it', async () => {
    const m = await boot();
    m.hub.capabilities = ['reports', 'report', 'reports_filter'];
    await m.app.start(null);
    const root = await show(m, 'reports');
    type(root, 'older text');
    expect(rows(root)).toEqual([]);
    await asked();
    expect(m.hub.reportQueries.at(-1)).toEqual({ kind: 'report', search: 'older text' });
    expect(rows(root)).toEqual([OLDER.id]);
    // what was found for other words is gone at once
    type(root, 'spike');
    expect(rows(root)).toEqual([SPIKE.id]);
  });

  it('does not ask an engine without the filter', async () => {
    const m = await boot();
    const root = await show(m, 'reports');
    type(root, 'older text');
    await asked();
    expect(m.hub.reportQueries.at(-1)).toEqual({ kind: 'report' });
    expect(rows(root)).toEqual([]);
  });

  it('shows the tags of a document and filters by one', async () => {
    const m = await boot();
    m.hub.reportItems = [{ ...SPIKE, tags: ['video'] }, OTHER, OLDER, STATUS];
    const root = await show(m, 'reports');
    expect(root.querySelector('[data-report-tags]')?.textContent).toBe('#video');
    const tag = root.querySelector<HTMLSelectElement>('[data-reports-tag]')!;
    tag.value = 'video';
    tag.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    expect(rows(root)).toEqual([SPIKE.id]);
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

  it('follows a plain click: an open task in its float, a finished one read only, a file in the file view', async () => {
    const m = await boot();
    m.hub.finishedDoc = { kind: 'tasks.finished', items: [{ id: 'pub/done', title: 'Done' }], total: 1, incomplete: [] };
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    click(ref(root, '#view=reports&report=pub/2026-11-17_spike&file=pub/ROADMAP/reports/spike-daten/a.csv'));
    await settle();
    expect(m.app.reportFileChoice).toBe('pub/ROADMAP/reports/spike-daten/a.csv');
    expect(root.querySelector('[data-report-file="pub/ROADMAP/reports/spike-daten/a.csv"]')).not.toBeNull();
    click(root.querySelector<HTMLElement>('[data-report-file-close]')!);
    await settle();
    expect(m.app.reportFileChoice).toBe('');
    click(ref(root, '#task=pub%2Fdone'));
    await settle();
    expect(m.app.finishedPeek?.id).toBe('pub/done');
    const event = click(ref(root, '#task=pub%2Fa'));
    expect(event.defaultPrevented).toBe(true);
    expect(m.app.selectedId).toBe('pub/a');
    expect(m.app.peeking).toBe(true);
  });

  it('shows a file by its kind: a CSV as a table, a JSON coloured, a refused file said; the text again on close', async () => {
    const m = await boot();
    const csv = 'pub/ROADMAP/reports/spike-daten/a.csv';
    const json = 'pub/ROADMAP/reports/spike-daten/m.json';
    const big = 'pub/ROADMAP/reports/spike-daten/big.log';
    m.hub.reportFiles.set(`${SPIKE.id}\n${csv}`, { text: 'step,ms\nread,12\n' });
    m.hub.reportFiles.set(`${SPIKE.id}\n${json}`, { text: '{"k": true}', truncated: true });
    m.hub.reportFiles.set(`${SPIKE.id}\n${big}`, 'too_large');
    m.app.openReport(SPIKE.id);
    m.app.openReportFile(csv);
    const root = await show(m, 'reports');
    await settle();
    expect(root.querySelector('[data-report-text]')).toBeNull();
    expect([...root.querySelectorAll(`[data-report-file="${csv}"] th`)].map((th) => th.textContent)).toEqual(['step', 'ms']);
    m.app.openReportFile(json);
    await settle();
    const view = root.querySelector<HTMLElement>(`[data-report-file="${json}"]`)!;
    expect(view.querySelector('.tok-key')?.textContent).toBe('"k"');
    expect(view.querySelector('.tok-literal')?.textContent).toBe('true');
    expect(view.textContent).toContain('512 kB');
    m.app.openReportFile(big);
    await settle();
    expect(root.querySelector(`[data-report-file="${big}"] [data-report-file-failed="too_large"]`)).not.toBeNull();
    m.app.openReportFile('pub/ROADMAP/reports/spike-daten/none.csv');
    await settle();
    expect(root.querySelector('[data-report-file-failed="missing"]')).not.toBeNull();
    expect(m.hub.reportFileReads.map(([, path]) => path)).toEqual([csv, json, big, 'pub/ROADMAP/reports/spike-daten/none.csv']);
    click(root.querySelector<HTMLElement>('[data-report-file-close]')!);
    await settle();
    expect(root.querySelector('[data-report-text]')?.textContent).toContain('Spike');
  });

  it('a place that names another document and its file at once asks for the file only under that document', async () => {
    const m = await boot();
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    expect(root.querySelector('[data-report-text]')?.textContent).toContain('Spike');
    // Back or a link: both at once, as the history sets them
    m.app.reportChoice = OLDER.id;
    m.app.reportFileChoice = 'pub/ROADMAP/reports/older-daten/a.csv';
    await settle();
    expect(m.hub.reportFileReads).toEqual([[OLDER.id, 'pub/ROADMAP/reports/older-daten/a.csv']]);
    expect(root.querySelector('[data-report-file-failed]')).not.toBeNull();
  });

  it('lists the files beside a report as buttons that open them, relative to the vault', async () => {
    const m = await boot();
    m.hub.reportItems = [{ ...SPIKE, file: 'pub/ROADMAP/reports/2026-11-17_spike.md', files: ['spike-daten/a.csv'] }, OLDER];
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    const button = root.querySelector<HTMLElement>('[data-report-file-open="pub/ROADMAP/reports/spike-daten/a.csv"]')!;
    expect(button.textContent).toBe('spike-daten/a.csv');
    click(button);
    await settle();
    expect(m.app.reportFileChoice).toBe('pub/ROADMAP/reports/spike-daten/a.csv');
    expect(button.getAttribute('aria-current')).toBe('true');
  });

  it('offers "show in folder" for a kind it does not show, on the PC only', async () => {
    const m = await boot();
    m.app.openReport(SPIKE.id);
    m.app.openReportFile('pub/ROADMAP/reports/spike-daten/raw.zip');
    const root = await show(m, 'reports');
    await settle();
    const reveal = root.querySelector<HTMLButtonElement>('[data-report-file] .file-view button');
    expect(reveal).toBeDefined();
    click(reveal!);
    await settle();
    expect(m.hub.reportFileReveals).toEqual([[SPIKE.id, 'pub/ROADMAP/reports/spike-daten/raw.zip']]);
    expect(m.hub.reportFileReads).toEqual([]);
  });

  it('offers no "show in folder" in the web variant (it has no machine)', async () => {
    const m = make({ token: 't', mode: 'web' });
    made = m;
    m.hub.capabilities = ['reports', 'report'];
    m.hub.reportItems = [SPIKE];
    m.hub.doc = snapshot([task('pub/a')]);
    await m.app.start(null);
    m.app.openReport(SPIKE.id);
    m.app.openReportFile('pub/ROADMAP/reports/spike-daten/raw.zip');
    const root = await show(m, 'reports');
    await settle();
    expect(root.querySelector('[data-report-file="pub/ROADMAP/reports/spike-daten/raw.zip"]')).not.toBeNull();
    expect(root.querySelector('[data-report-file] .file-view button')).toBeNull();
  });

  it('colours a code block of the text by its language', async () => {
    const m = await boot();
    m.hub.reportDocs.set(SPIKE.id, { text: '# Spike\n\n```json\n{"a": null}\n```\n', refs: [] });
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    await settle();
    expect(root.querySelector('[data-report-text] pre .tok-literal')?.textContent).toBe('null');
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

  // Reading another document is no step of the browser's history: Back of the browser to a place that names an earlier
  // document changes the document under the reader. Its Back then goes to the document before that one, not to an old
  // place of its trail.
  it('follows Back of the browser: its own Back goes to the document before the one the place now names', async () => {
    const m = await boot();
    m.hub.reportDocs.set(OTHER.id, { text: '# Runbook\n\nRun it.\n', refs: [] });
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    click(ref(root, '#view=reports&report=pub/2026-10-30_analyse'));
    await settle();
    expect(m.app.reportChoice).toBe(OLDER.id);
    // the browser goes back to a place that names the first document (history.ts sets what the place keeps)
    m.app.reportChoice = SPIKE.id;
    await settle();
    expect(root.querySelector('[data-report-text]')?.textContent).toContain('Spike');
    // nothing was read before it: no Back (it would have gone to the very document shown)
    expect(root.querySelector('[data-report-back]')).toBeNull();
    // the reader goes on from there, and its Back comes back here
    click(ref(root, '#view=reports&report=pub/2026-10-30_analyse'));
    await settle();
    m.app.reportChoice = OTHER.id;
    await settle();
    // a document the trail does not know (a link, Forward): the trail no longer says how the person came here
    expect(root.querySelector('[data-report-text]')?.textContent).toContain('Run it');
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
    expect(rows(root)).toEqual([SPIKE.id, OTHER.id]);
    expect(document.activeElement).toBe(row);
  });

  it('shows the list although the vault changes while it is read, and reads it once more after that', async () => {
    const m = await boot();
    const answers: (() => void)[] = [];
    const signals: AbortSignal[] = [];
    const real = m.hub.reports.bind(m.hub);
    m.hub.reports = async (query, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      await new Promise<void>((done) => answers.push(done));
      return real(query);
    };
    const root = await show(m, 'reports');
    for (const n of [2, 3]) {
      m.hub.doc = snapshot([task('pub/a', { etag: `e${n}` })], `rev:${n}`);
      await m.app.refresh();
      await settle();
    }
    // One question, neither given up nor asked again behind it.
    expect([answers.length, signals.map((x) => x.aborted)]).toEqual([1, [false]]);
    answers[0]!();
    await settle();
    expect(rows(root)).toEqual([SPIKE.id, OTHER.id]);
    await vi.waitFor(() => expect(answers.length).toBe(2), { timeout: 4000 });
  });

  it('opened again it shows its list at once, with the month the person chose', async () => {
    const m = await boot();
    await show(m, 'reports');
    const first = document.querySelector<HTMLElement>('[data-reports]')!;
    first.querySelector<HTMLButtonElement>('[data-reports-all-months]')!.click();
    await settle();
    for (const x of mounted) void unmount(x);
    mounted = [];
    m.hub.reports = () => new Promise(() => undefined);
    const root = document.createElement('div');
    document.body.append(root);
    mounted.push(mount(ReportsView, { target: root, props: { app: m.app, view: 'reports' } }));
    flushSync();
    expect(rows(root)).toEqual([SPIKE.id, OTHER.id, OLDER.id]);
  });

  it('a search looks through all months, unless the person chose one', async () => {
    const m = await boot();
    const root = await show(m, 'reports');
    type(root, 'analyse');
    expect(rows(root)).toEqual([OLDER.id]);
    const month = root.querySelector<HTMLSelectElement>('[data-reports-month]')!;
    month.value = '2026-11';
    month.dispatchEvent(new Event('change', { bubbles: true }));
    type(root, 'analys');
    expect(rows(root)).toEqual([]);
  });

  it('the reference works start with all of them', async () => {
    const m = await boot();
    m.hub.reportItems = [STATUS, entry('pub/ref/old', 'Old', 'reference', '2026-09-01')];
    const root = await show(m, 'references');
    expect(rows(root)).toEqual([STATUS.id, 'pub/ref/old']);
  });

  it('opens a rule in its float over the reader (the engine reads it), says one that is gone, and Close closes it', async () => {
    const m = await boot();
    m.hub.reportDocs.set(SPIKE.id, { text: RULE_TEXT, refs: RULE_REFS });
    m.hub.ruleDocs.set('ABC-12', {
      rule: { id: 'ABC-12', ruleset: 'work', family: 'ABC', title: 'Shared checkouts', severity: 'critical' },
      text: '\n#### `ABC-12` - Shared checkouts\n\nThe text of the rule.\n',
    });
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    const href = '#view=reports&report=pub/2026-11-17_spike&rule=ABC-12';
    expect(ref(root, href).dataset.refKind).toBe('rule');
    const event = click(ref(root, href));
    await settle();
    expect(event.defaultPrevented).toBe(true);
    expect(m.app.ruleChoice).toBe('ABC-12');
    expect(m.hub.ruleReads).toEqual(['ABC-12']);
    const float = root.querySelector<HTMLDialogElement>('dialog[data-rule-float="ABC-12"]')!;
    expect(float.querySelector('#rule-float-title')?.textContent).toContain('Shared checkouts');
    expect(float.querySelector('[data-rule-ruleset]')?.textContent).toBe('work');
    expect(float.querySelector('[data-rule-severity]')?.textContent).toBe('critical');
    expect(float.querySelector('[data-rule-text]')?.textContent).toContain('The text of the rule.');
    // its first heading is the float's head, not twice
    expect(float.querySelector('[data-rule-text] h1, [data-rule-text] h2, [data-rule-text] h3, [data-rule-text] h4')).toBeNull();
    click(float.querySelector<HTMLElement>('[data-rule-close]')!);
    await settle();
    expect(m.app.ruleChoice).toBe('');
    // a rule the rules-vault no longer has (a stale link): said in the float, the reader stays
    click(ref(root, '#view=reports&report=pub/2026-11-17_spike&rule=XYZ-07'));
    await settle();
    expect(root.querySelector('[data-rule-missing]')?.textContent).toContain('XYZ-07');
    expect(root.querySelector('[data-report-text]')?.textContent).toContain('Kept by');
  });

  it('says that a rule could not be read when the hub fails, and that it is gone only when the engine says so', async () => {
    const m = await boot();
    m.hub.reportDocs.set(SPIKE.id, { text: RULE_TEXT, refs: RULE_REFS });
    m.hub.ruleFailure = new Error('the hub is away');
    m.app.openReport(SPIKE.id);
    const root = await show(m, 'reports');
    click(ref(root, '#view=reports&report=pub/2026-11-17_spike&rule=ABC-12'));
    await settle();
    expect(root.querySelector('[data-rule-missing]')).toBeNull();
    expect(root.querySelector('[data-rule-failed]')?.textContent).toContain('ABC-12');
  });

  it('a new document closes the float of a rule', async () => {
    const m = await boot();
    m.app.openReport(SPIKE.id);
    m.app.openRule('ABC-12');
    m.app.openReport(OLDER.id);
    expect(m.app.ruleChoice).toBe('');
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

describe('what names a document', () => {
  const task_ = (n: number) => ({ kind: 'task' as const, id: `pub/t${n}`, title: `Task ${n}`, status: 'open' });
  const doc_ = { kind: 'report' as const, id: OLDER.id, title: 'Analyse', date: '2026-10-30' };

  async function open(items: unknown[], capabilities = ['reports', 'report', 'report_named_by']): Promise<[Made, HTMLElement]> {
    const m = await boot();
    m.hub.capabilities = capabilities;
    await m.app.start(null);
    m.hub.namedBy.set(SPIKE.id, items as never);
    const root = await show(m, 'reports');
    m.app.openReport(SPIKE.id);
    await settle();
    return [m, root];
  }

  it('lists the documents and tasks under the text, the first ones at once and the rest on request', async () => {
    const [, root] = await open([doc_, ...Array.from({ length: 9 }, (_, i) => task_(i))]);
    const box = root.querySelector('[data-report-named-by]')!;
    expect(box.querySelector('h3')!.textContent).toContain('10');
    expect(box.querySelectorAll(':scope > ul a').length).toBe(8);
    expect(box.querySelectorAll('[data-named-by-more] a').length).toBe(2);
    expect(box.querySelector<HTMLAnchorElement>(`a[data-named-by="${OLDER.id}"]`)!.getAttribute('href')).toContain('#view=reports&report=');
    expect(box.textContent).toContain('2026-10-30');
  });

  it('opens a document in the reader by a plain click, and asks again for that one', async () => {
    const [m, root] = await open([doc_]);
    root.querySelector<HTMLAnchorElement>(`a[data-named-by="${OLDER.id}"]`)!.click();
    await settle();
    expect(root.querySelector('[data-report-text]')!.getAttribute('data-report-text')).toBe(OLDER.id);
    expect(m.hub.namedByAsked).toContain(OLDER.id);
    expect(root.querySelector('[data-report-named-by]')!.textContent).toMatch(/No document and no open task|Kein Dokument und keine offene Task/);
  });

  it('keeps a report and a task of one id apart', async () => {
    const [, root] = await open([doc_, { ...task_(1), id: OLDER.id }]);
    expect(root.querySelectorAll(`[data-report-named-by] a[data-named-by="${OLDER.id}"]`).length).toBe(2);
  });

  const both = ['reports', 'report', 'report_named_by', 'report_named_by_finished'];
  const finished_ = { kind: 'task' as const, id: 'pub/old', title: 'Old task', status: 'done', date: '2026-09-01' };

  it('reads the finished tasks only on a click, shows them apart and takes the focus along', async () => {
    const [m, root] = await open([task_(1)], both);
    m.hub.namedByDone.set(SPIKE.id, [finished_] as never);
    expect(m.hub.namedByAsked).toEqual([SPIKE.id]);
    const button = root.querySelector<HTMLButtonElement>('[data-named-by-finished]')!;
    button.focus();
    button.click();
    await settle();
    expect(m.hub.namedByAsked).toEqual([SPIKE.id, `${SPIKE.id}?finished`]);
    const box = root.querySelector('[data-report-named-by]')!;
    expect(box.querySelectorAll('a[data-named-by="pub/old"]').length).toBe(1);
    expect(box.querySelectorAll('a[data-named-by="pub/t1"]').length).toBe(1);
    expect(box.querySelector('h4')!.textContent).toContain('1');
    expect(box.textContent).toContain('2026-09-01');
    expect(document.activeElement).toBe(box.querySelector('h4'));
    expect(box.querySelector('[data-named-by-finished]')).toBeNull();
  });

  it('gives a read of the finished tasks up when another document is opened', async () => {
    const [m, root] = await open([doc_], both);
    m.hub.namedByDone.set(SPIKE.id, [finished_] as never);
    let signal: AbortSignal | undefined;
    let answer = (): void => {};
    m.hub.namedByDoneGate = (s) => {
      signal = s;
      return new Promise<void>((done) => (answer = done));
    };
    const button = root.querySelector<HTMLButtonElement>('[data-named-by-finished]')!;
    button.click();
    button.click();
    await settle();
    expect(m.hub.namedByAsked.filter((a) => a.endsWith('?finished')).length).toBe(1);
    expect(root.querySelector('[data-named-by-done-status]')!.textContent).not.toBe('');
    m.app.openReport(OLDER.id);
    await settle();
    expect(signal!.aborted).toBe(true);
    answer();
    await settle();
    expect(root.querySelector('a[data-named-by="pub/old"]')).toBeNull();
    expect(root.querySelector('[data-named-by-done-status]')!.textContent).toBe('');
  });

  it('offers no finished tasks where the engine cannot list them', async () => {
    const [, root] = await open([doc_]);
    expect(root.querySelector('[data-named-by-finished]')).toBeNull();
  });

  it('is not asked of an engine that cannot say it', async () => {
    const [m, root] = await open([doc_], ['reports', 'report']);
    expect(root.querySelector('[data-report-named-by]')).toBeNull();
    expect(m.hub.namedByAsked).toEqual([]);
  });
});
