// @vitest-environment jsdom
// The view "Learning time" in a DOM: a row per path that plans or records hours (the engine's figures), the overrun
// said in words beside the bar, the forecast of the series, the sessions of a path read when its row is unfolded, and
// a guide when no path plans hours.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import { addDays } from '../lib/calendar';
import type { PathDocument, TimeByPath } from '../lib/contract';
import LearnTimeView from './LearnTimeView.svelte';

type Made = ReturnType<typeof make>;

const hours = (planned_min: number, planned_max: number, done: number, open_min = 0, open_max = 0) => ({ planned_min, planned_max, done, open_min, open_max });
const entry = (id: string, title: string, h?: ReturnType<typeof hours>, project?: string) => ({
  id,
  area: id.split('/')[0],
  slug: id.split('/')[1],
  title,
  areas: [],
  summary: '',
  has_tree: true,
  points: 3,
  progress: { learned: 0, seen: 0, dropped: 0, open: 3, blocked: 0, total: 3 },
  file: `${id}.md`,
  etag: 'e',
  valid: true,
  problems: [],
  ...(h ? { hours: h } : {}),
  ...(project ? { project } : {}),
});

const LUA = entry('lib/lua', 'Lua lernen', hours(8, 10, 5, 3, 5), 'lib/tools');
const SHELL = entry('ops/shell', 'Shell', hours(4, 4, 7));
const BARE = entry('ops/bare', 'Ohne Stunden');

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}

async function show(items: unknown[] = [LUA, SHELL, BARE], withHistory = true, before: (m: Made) => void = () => undefined): Promise<{ m: Made; page: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = withHistory ? null : ['paths', 'path', 'path_hours'];
  m.hub.doc = snapshot([], 'rev:1');
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items, incomplete: [] };
  m.hub.learnDocs.learn_history = {
    kind: 'tasks.learn_history',
    paths: [{ id: 'lib/lua', area: 'lib', first: '2026-10-01', levels: [], rewards: [], forecast_weeks: { hours_min: 1.5, hours_max: 2.5 } }],
    points: [],
    incomplete: [],
  };
  before(m);
  await m.app.start(null);
  await m.app.setLang('en');
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(LearnTimeView, { target: page, props: { app: m.app } });
  await settle();
  return { m, page };
}

const row = (page: HTMLElement, id: string) => [...page.querySelectorAll<HTMLElement>('tr[data-path]')].find((r) => r.dataset['path'] === id)!;
const cells = (tr: HTMLElement) => [...tr.querySelectorAll('td')].map((td) => td.textContent?.replace(/\s+/g, ' ').trim());

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('LearnTimeView', () => {
  it('draws a row per path with hours: planned span, done, left, the share of the plan and the forecast', async () => {
    const { m, page } = await show();
    expect(page.querySelectorAll('tr[data-path]')).toHaveLength(2);
    expect(cells(row(page, 'lib/lua'))).toEqual(['8–10 h', '5 h', '–', '–', '–', '3–5 h', '50 % of the plan', '~2–3 weeks']);
    expect(m.hub.learnQueries).toEqual([['learn_history', { step: 'week' }]]);
  });

  it('shows the target day with the hours a week and the pace, in a column of its own', async () => {
    const lua = { ...LUA, due: '2027-01-05', due_plan: { in_days: 14, weekly_min: 1.5, weekly_max: 2.5 } };
    const bare = { ...BARE, due: '2026-12-01', due_plan: { in_days: -21 } };
    const { page } = await show([lua, SHELL, bare], true, (m) => {
      (m.hub.learnDocs.learn_history as unknown as { paths: object[] }).paths[0] = { id: 'lib/lua', area: 'lib', first: '2026-10-01', levels: [], rewards: [], due_outlook: 'late' };
    });
    const due = (id: string) => row(page, id).querySelector('[data-due]')!;
    expect(due('lib/lua').textContent?.replace(/\s+/g, ' ').trim()).toBe('Jan 5, 2027 in 14 days 1.5–2.5 h a week needed the pace of the last four weeks is not enough');
    expect(due('lib/lua').querySelectorAll('.behind')).toHaveLength(3);
    expect(due('ops/shell').textContent?.trim()).toBe('–');
    expect(due('ops/bare').textContent).toContain('passed 21 days ago');
  });

  it('has no column for the target day when no path has one', async () => {
    const { page } = await show();
    expect(page.querySelector('[data-due]')).toBeNull();
  });

  const sum = (minutes: number, more: object = {}) => ({ minutes, days: 0, count: minutes > 0 ? 1 : 0, ...more });
  const RECORDED = {
    paths: [
      { id: 'lib/lua', state: 'open', title: 'Lua lernen', work: sum(60), study: sum(45, { days: 1 }), total: sum(105, { days: 1, open: true }), overlap: 15, points: [] },
      { id: 'ops/bare', state: 'open', title: 'Ohne Stunden', work: sum(0), study: sum(20), total: sum(20), overlap: 0, points: [] },
      { id: 'lib/rust', state: 'done', title: 'Rust', work: sum(30), study: sum(0), total: sum(30), overlap: 0, points: [] },
      { id: 'ops/gone', state: 'missing', work: sum(0), study: sum(0, { count: 1, open_start: true }), total: sum(0, { count: 1, open_start: true }), overlap: 0, points: [] },
    ],
  } as unknown as Partial<TimeByPath>;

  it('shows the recorded time per path, work and private apart, beside the plan and the hours done', async () => {
    const { m, page } = await show(undefined, true, (x) => (x.hub.byPathRest = RECORDED));
    expect([...page.querySelectorAll('thead th')].slice(1, 7).map((th) => th.textContent)).toEqual([
      'Planned',
      'Done',
      'Recorded: work',
      'Recorded: private',
      'Recorded: total',
      'Left',
    ]);
    expect(cells(row(page, 'lib/lua')).slice(0, 6)).toEqual([
      '8–10 h',
      '5 h',
      '1:00 h',
      '0:45 h + 1 whole day',
      '1:45 h + 1 whole day 0:15 h in both at once still running',
      '3–5 h',
    ]);
    // Only recorded, nothing planned or noted: a row all the same, without a bar.
    expect(cells(row(page, 'ops/bare'))).toEqual(['–', '–', '–', '0:20 h', '0:20 h', '–', 'no hours planned', 'no pace yet']);
    // The window is named: a year up to today.
    expect(m.hub.byPathQueries).toEqual([{ since: addDays(m.app.today, -364), until: m.app.today }]);
    expect(page.querySelector('[data-recorded]')?.textContent).toContain('the last 365 days');
    // A finished path and one that is gone keep their time, below the table.
    const others = [...page.querySelectorAll('[data-other]')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    expect(others).toEqual([
      'Rust (finished): work 0:30 h, private –, total 0:30 h',
      'ops/gone (gone): work –, private 0:00 h, total 0:00 h (entries without a beginning are not counted)',
    ]);
    expect(page.querySelector('[data-recorded-gaps]')).toBeNull();
    // a day file changed outside the hub: asked again without a new revision
    (m.app as unknown as { onMessage(message: { event: string; data: string }): void }).onMessage({ event: 'time', data: '{"seq":1}' });
    await settle();
    expect(m.hub.byPathQueries).toHaveLength(2);
  });

  it('stays as it was with an engine that does not count it: no question, no column, no word', async () => {
    const { m, page } = await show([LUA, BARE], false, (x) => (x.hub.byPathRest = RECORDED));
    expect(m.hub.byPathQueries).toEqual([]);
    expect(page.querySelectorAll('thead th')).toHaveLength(6);
    expect(cells(row(page, 'lib/lua'))).toEqual(['8–10 h', '5 h', '3–5 h', '50 % of the plan', 'no pace yet']);
    expect(page.querySelectorAll('tr[data-path]')).toHaveLength(1);
    expect(page.querySelector('[data-recorded], [data-recorded-others], [role="alert"]')).toBeNull();
  });

  it('keeps the table when the recorded time cannot be read, and says so', async () => {
    const { m, page } = await show(undefined, true, (x) => (x.hub.byPathError = new ApiError(500, 'internal', 'no')));
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('The recorded time could not be read.');
    expect(page.querySelectorAll('thead th')).toHaveLength(6);
    expect(cells(row(page, 'lib/lua'))[1]).toBe('5 h');
    m.hub.byPathError = null;
    m.hub.byPathRest = { ...RECORDED, problems: [{ id: 'lib/2026-12-01', file: 'lib/TIME/2026-12-01.md', code: 'time-bad-time', msg: 'x' }] };
    page.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
    await settle();
    await vi.waitFor(() => expect(page.querySelector('[role="alert"]')).toBeNull());
    expect(cells(row(page, 'lib/lua'))[2]).toBe('1:00 h');
    expect(page.querySelector('[data-recorded-gaps]')?.textContent).toContain('recorded time may be missing');
  });

  it('says it in German with the same figures', async () => {
    const { m, page } = await show(undefined, true, (x) => (x.hub.byPathRest = RECORDED));
    await m.app.setLang('de');
    await settle();
    expect([...page.querySelectorAll('thead th')].slice(3, 6).map((th) => th.textContent)).toEqual(['Erfasst: Arbeit', 'Erfasst: privat', 'Erfasst: Summe']);
    expect(cells(row(page, 'lib/lua'))[4]).toBe('1:45 h + 1 ganzer Tag 0:15 h in beiden zugleich läuft noch');
  });

  it('says an overrun in words beside the bar, never by colour alone', async () => {
    const { page } = await show();
    const shell = row(page, 'ops/shell');
    expect(shell.classList.contains('over')).toBe(true);
    expect(shell.querySelector('.overrun .sr-only')?.textContent).toBe('+3 h over the plan');
    expect(shell.querySelector('.overrun')?.textContent).toContain('+3 h');
    // No pace for this path: said as such.
    expect(cells(shell).at(-1)).toBe('no pace yet');
  });

  it('works without the series: no forecast is asked for', async () => {
    const { m, page } = await show([LUA], false);
    expect(m.hub.learnQueries).toEqual([]);
    expect(cells(row(page, 'lib/lua')).at(-1)).toBe('no pace yet');
  });

  it('unfolds the sessions of a path, read once, with their state in a word', async () => {
    const { m, page } = await show();
    m.hub.pathDocs.set('lib/lua', {
      kind: 'tasks.path',
      path: LUA,
      nodes: [],
      schedule: [
        { index: 1, label: 'Grundlagen', state: 'done', closed: 3, total: 3, result: 'Notizen', ...hours(2, 2, 2) },
        { index: 5, label: '[Coroutines](https://x.test)', state: 'partial', closed: 1, total: 2, ...hours(3, 4, 1) },
      ],
    } as unknown as PathDocument);
    const fold = row(page, 'lib/lua').querySelector<HTMLButtonElement>('button.fold')!;
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fold.click();
    await settle();
    await vi.waitFor(() => expect(page.querySelector('#learntime-sessions-lib\\/lua table.sessions')).not.toBeNull());
    const sessionRows = [...page.querySelectorAll<HTMLElement>('table.sessions tbody tr')];
    expect(sessionRows.map((r) => r.querySelector('th')?.textContent)).toEqual(['Grundlagen', 'Coroutines']);
    expect(sessionRows[0]!.textContent).toContain('done');
    expect(sessionRows[1]!.textContent).toContain('partly');
    expect(sessionRows[1]!.textContent).toContain('(1 of 2 closed)');
    expect(m.hub.pathCalls.filter((c) => c === 'path lib/lua')).toHaveLength(1);
    fold.click();
    await settle();
    expect(page.querySelector('table.sessions')).toBeNull();
  });

  it('keeps the sessions of the newer read when an older answer comes late', async () => {
    const { m, page } = await show();
    const sessions = (label: string) => ({ kind: 'tasks.path', path: LUA, nodes: [], schedule: [{ index: 1, label, state: 'open', closed: 0, total: 1, ...hours(1, 1, 0) }] });
    // The first read of the sessions is held; the list is read again meanwhile and asks the sessions anew.
    let release!: () => void;
    m.hub.pathGates.push(new Promise<void>((resolve) => (release = resolve)));
    m.hub.pathDocs.set('lib/lua', sessions('Old'));
    row(page, 'lib/lua').querySelector<HTMLButtonElement>('button.fold')!.click();
    await settle();
    m.hub.pathDocs.set('lib/lua', sessions('New'));
    m.hub.doc = snapshot([], 'rev:2');
    await m.app.refresh();
    await settle();
    await vi.waitFor(() => expect(page.querySelector('table.sessions tbody th')?.textContent).toBe('New'));
    expect(m.hub.pathCalls.filter((c) => c === 'path lib/lua')).toHaveLength(2);
    // The answer to the first question comes last: it is dropped, not drawn over the newer one.
    release();
    await settle();
    await settle();
    expect(page.querySelector('table.sessions tbody th')?.textContent).toBe('New');
  });

  it('opens a path by its title', async () => {
    const { m, page } = await show();
    row(page, 'lib/lua').querySelector<HTMLButtonElement>('button.link')!.click();
    expect(m.app.view).toBe('paths');
    expect(m.app.pathChoice).toBe('lib/lua');
  });

  it('filters by project', async () => {
    const { page } = await show();
    const select = page.querySelector<HTMLSelectElement>('select')!;
    select.value = 'lib/tools';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect([...page.querySelectorAll<HTMLElement>('tr[data-path]')].map((r) => r.dataset['path'])).toEqual(['lib/lua']);
  });

  it('says a failed read once the table was shown, and keeps the rows', async () => {
    const { m, page } = await show();
    m.hub.paths = async () => {
      throw new TypeError('the hub is gone');
    };
    m.hub.doc = snapshot([], 'rev:2');
    await m.app.refresh();
    await settle();
    await vi.waitFor(() => expect(page.querySelector('[role="alert"]')?.textContent).toContain('The learning paths could not be read.'));
    expect(row(page, 'lib/lua')).toBeDefined();
  });

  it('says how to plan hours when no path has any, with a button to the paths', async () => {
    const { m, page } = await show([BARE]);
    expect(page.textContent).toContain('No hours planned.');
    expect(page.textContent).toContain('{h=N} on a point plans it');
    [...page.querySelectorAll('button')].find((b) => b.textContent === 'To the learning paths')!.click();
    expect(m.app.view).toBe('paths');
  });
  it('follows the area filter of the page: a filter of another area hides the rows, said with a button that clears it', async () => {
    const { m, page } = await show();
    m.app.filter = { ...m.app.filter, areas: ['elsewhere'] };
    await settle();
    await vi.waitFor(() => expect(page.querySelector('.scope-note p')?.textContent).toBe('The area filter (elsewhere) hides the learning paths here.'));
    const clear = page.querySelector<HTMLButtonElement>('.scope-note button')!;
    expect(clear.textContent).toBe('Clear filter');
    clear.click();
    await settle();
    expect(m.app.filter.areas).toEqual([]);
    await vi.waitFor(() => expect(page.querySelector('.scope-note')).toBeNull());
    expect(row(page, 'lib/lua')).toBeDefined();
  });

  it('shows the rows of the areas of the filter only', async () => {
    const { m, page } = await show();
    m.app.filter = { ...m.app.filter, areas: ['lib'] };
    await settle();
    expect([...page.querySelectorAll<HTMLElement>('tr[data-path]')].map((r) => r.dataset['path'])).toEqual(['lib/lua']);
  });
});
