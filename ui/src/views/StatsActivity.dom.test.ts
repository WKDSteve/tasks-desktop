// @vitest-environment jsdom
// The section "Period and sessions" in a DOM, with its effects running: what the engine is asked for a period, what the
// answers are laid out as, where a figure leads, and what a vault without a history shows.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActivityQuery } from '../lib/api';
import { activityOf, activityRow, make, snapshot } from '../lib/appDouble';
import type { Activity, ActivitySession } from '../lib/contract';
import { task } from '../lib/fixtures';
import StatsActivity from './StatsActivity.svelte';

type Made = ReturnType<typeof make>;

// jsdom has no layout: the section coming into view is a call that does nothing
Element.prototype.scrollIntoView ??= function () {};

// Thursday 2026-11-12, noon: the week is the 9th to the 15th and four of its days have begun; they are compared with
// the first four days of the week before (the 2nd to the 5th)
const NOW = Date.parse('2026-11-12T12:00:00');
const SESSIONS: ActivitySession[] = [
  { start: '2026-11-04T09:00', end: '2026-11-04T10:30', commits: 12, created: 1, finished: 2 },
  { start: '2026-11-10T08:12', end: '2026-11-10T11:40', commits: 41, created: 4, finished: 9 },
  { start: '2026-11-11T14:05', end: '2026-11-11T14:05', commits: 1, created: 1, finished: 0 },
];

/** An engine that counts 2 created and 3 finished on every day of the period and half of that in the one before. */
function engine(more: Partial<Activity> = {}): (query: ActivityQuery) => unknown {
  return (query) => {
    if (query.by === 'session') return { ...activityOf(query, []), sessions: SESSIONS, gap: query.gap ?? 60, ...more };
    if (query.by === 'week') {
      const doc = activityOf(query, [activityRow(query.since ?? '', 7, 10, query.until)]);
      return { ...doc, total: { ...doc.total, effort_days_done: 4, lead_days: { count: 10, missing: 0, median: 6, p90: 9 } } };
    }
    const rows = [];
    for (let t = Date.parse(`${query.since}T00:00:00Z`); t <= Date.parse(`${query.until}T00:00:00Z`); t += 86_400_000) {
      rows.push(activityRow(new Date(t).toISOString().slice(0, 10), 2, 3));
    }
    const doc = activityOf(query, rows);
    return { ...doc, total: { ...doc.total, effort_days_done: 9.5, done_without_effort: 2, lead_days: { count: 21, missing: 0, median: 3, p90: 11 } } };
  };
}

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  await tick();
  flushSync();
  await Promise.resolve();
  await tick();
  flushSync();
}

async function show(caps: string[], doc = engine(), prefs?: Map<string, string>, mode?: 'web'): Promise<{ m: Made; page: HTMLElement }> {
  const m = make({ token: 't', now: NOW, ...(prefs ? { prefs } : {}), ...(mode ? { mode } : {}) });
  m.hub.capabilities = [...(m.hub.capabilities ?? []), ...caps];
  m.hub.activityDoc = doc;
  m.hub.doc = snapshot([task('pub/alpha', { status: 'open' }), task('lib/beta', { status: 'open' })]);
  await m.app.start(null);
  made = m;
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(StatsActivity, { target, props: { app: m.app } });
  flushSync();
  if (caps.includes('activity')) await vi.waitFor(() => expect(target.querySelector('[data-activity-figures], [data-activity-failed]')).not.toBeNull());
  return { m, page: target };
}

const figure = (page: HTMLElement, name: string): HTMLElement => page.querySelector<HTMLElement>(`[data-activity-figure="${name}"]`) as HTMLElement;
const text = (el: Element | null): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the sessions with the commits of the repos', () => {
  const CAPS = ['activity', 'activity_sessions', 'activity_commits', 'activity_extra_commits'];
  const asked = (m: Made) => m.hub.activityCalls.filter((q) => q.by === 'session');

  it('asks for them by session, for the span compared with too, and says when commits are missing', async () => {
    const { m, page } = await show(CAPS, engine({ repo_commits: { cut: true } } as Partial<Activity>));
    await settle();
    expect(asked(m).map((q) => [q.since, q.repos])).toEqual([
      ['2026-11-02', 1],
      ['2026-11-09', 1],
    ]);
    expect(text(page.querySelector('[data-sessions-repos]'))).toContain('Nicht alle Commits der Repos sind dabei');
  });

  it('names the repos left out with dots between them, which the query of the hub takes', async () => {
    localStorage.setItem('tasks-desktop.commits.left-out', JSON.stringify(['bbbbbbbb', 'aaaaaaaa']));
    try {
      const { m } = await show(CAPS);
      await settle();
      expect(asked(m).map((q) => q.out)).toEqual(['aaaaaaaa.bbbbbbbb', 'aaaaaaaa.bbbbbbbb']);
    } finally {
      localStorage.clear();
    }
  });

  it('asks without them of an engine that takes none', async () => {
    const { m, page } = await show(CAPS.slice(0, 3));
    await settle();
    expect(asked(m).map((q) => q.repos)).toEqual([undefined]);
    expect(page.querySelector('[data-sessions-repos]')).toBeNull();
  });
});

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('StatsActivity', () => {
  it('draws nothing and asks nothing of an engine without the capability', async () => {
    const { m, page } = await show([]);
    await settle();
    expect(page.querySelector('[data-card="activity"]')).toBeNull();
    expect(m.hub.activityCalls).toHaveLength(0);
  });

  it('asks the period by day and what it is compared with by week; without the sessions there is no pause and no table', async () => {
    const { m, page } = await show(['activity']);
    expect(m.hub.activityCalls).toEqual([
      { since: '2026-11-09', until: '2026-11-15', by: 'day' },
      { since: '2026-11-02', until: '2026-11-05', by: 'week' },
    ]);
    // the week is not over: said, with the days it is compared with
    expect(text(page.querySelector('[data-activity-running]'))).toContain('4');
    expect(page.querySelector('[data-activity-gap]')).toBeNull();
    expect(page.querySelector('[data-sessions]')).toBeNull();
    expect(page.querySelector('[data-sessions-empty]')).toBeNull();
    // an engine that does not count the commits: no figure for them
    expect(page.querySelector('[data-activity-figure="commits"]')).toBeNull();
    expect(text(figure(page, 'created'))).toContain('14');
  });

  it('shows the figures of the period with the difference to the period before', async () => {
    const { m, page } = await show(['activity', 'activity_sessions', 'finished']);
    expect(m.hub.activityCalls[2]).toEqual({ since: '2026-11-09', until: '2026-11-15', by: 'session', gap: 60 });
    expect(text(page.querySelector('[data-activity-range]'))).toBe('2026-11-09 – 2026-11-15');

    // 7 days of 2 created and 3 finished; before: 7 and 10
    expect(figure(page, 'created').querySelector('.num')?.textContent).toBe('14');
    expect(figure(page, 'created').querySelector('[data-delta]')?.getAttribute('data-delta')).toBe('7');
    expect(figure(page, 'finished').querySelector('.num')?.textContent).toBe('21');
    expect(figure(page, 'finished').querySelector('[data-delta]')?.getAttribute('data-delta')).toBe('11');
    // the balance says its direction in words, not by an arrow alone
    expect(figure(page, 'balance').querySelector('.num')?.textContent).toBe('+7');
    expect(figure(page, 'balance').querySelector('[data-direction]')?.getAttribute('data-direction')).toBe('shrinks');
    expect(text(figure(page, 'ratio'))).toContain(m.app.lang === 'de' ? '3 erledigt je 2 neu' : '3 finished per 2 new');
    expect(text(figure(page, 'effort'))).toMatch(/9[.,]5/);
    expect(text(figure(page, 'effort'))).toContain('2 ');
    expect(text(figure(page, 'lead'))).toMatch(/3 .*11/);
    expect(figure(page, 'lead').querySelector('[data-delta]')?.getAttribute('data-delta')).toBe('-3');
    // every figure explains itself
    for (const li of page.querySelectorAll('[data-activity-figure]')) expect(li.getAttribute('data-hint')).toBeTruthy();
  });

  it('lists the sessions of the period newest first, and a bar per day', async () => {
    const { page } = await show(['activity', 'activity_sessions', 'finished']);
    const rows = [...page.querySelectorAll('[data-session]')];
    // the session of the 4th began before the period
    expect(rows.map((r) => r.getAttribute('data-session'))).toEqual(['2026-11-11T14:05', '2026-11-10T08:12']);
    expect(text(rows[1] ?? null)).toContain('08:12–11:40');
    expect(text(rows[1] ?? null)).toMatch(/3 h 28 min/);
    // one commit has no duration
    expect(text(rows[0] ?? null)).not.toMatch(/ h | min/);
    // every cell carries the name of its column (the cards of a narrow page read it)
    for (const cell of rows[0]?.querySelectorAll('td') ?? []) expect(cell.getAttribute('data-label')).toBeTruthy();

    expect(page.querySelectorAll('[data-bar]')).toHaveLength(7);
    expect(page.querySelector('[data-activity-chart]')?.getAttribute('aria-hidden')).toBe('true');
    expect(page.querySelector('[data-probe-keys]')?.getAttribute('role')).toBe('slider');
  });

  it('opens what a figure counts: the finished tasks of the period in Done, the created ones in the list', async () => {
    const { m, page } = await show(['activity', 'activity_sessions', 'finished']);
    figure(page, 'finished').querySelector('button')?.click();
    expect(m.app.view).toBe('done');
    expect(m.app.finishedPrefs).toMatchObject({ preset: 'custom', from: '2026-11-09', to: '2026-11-15' });

    figure(page, 'created').querySelector('button')?.click();
    expect(m.app.view).toBe('list');
    expect(m.app.filter.dates.created).toEqual({ from: '2026-11-09', to: '2026-11-15' });

    // a number of a session leads to its day
    page.querySelector<HTMLElement>('[data-session="2026-11-10T08:12"] [data-session-open="finished"]')?.click();
    expect(m.app.finishedPrefs).toMatchObject({ from: '2026-11-10', to: '2026-11-10' });
  });

  it('unfolds a session into its tasks: an open one opens over the view, any other is looked up among the finished', async () => {
    const named: ActivitySession[] = SESSIONS.map((s, i) => (i === 1 ? { ...s, created_ids: ['pub/alpha'], finished_ids: Array.from({ length: 30 }, (_, n) => `lib/done-${n}`), ids_truncated: true } : s));
    const { m, page } = await show(['activity', 'activity_sessions', 'activity_session_ids', 'finished'], engine({ sessions: named }));
    // a session that names no task has nothing to unfold
    expect(page.querySelectorAll('[data-session-more]')).toHaveLength(1);
    const more = page.querySelector<HTMLButtonElement>('[data-session="2026-11-10T08:12"] [data-session-more]') as HTMLButtonElement;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    more.click();
    await settle();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const row = page.querySelector<HTMLElement>('[data-session-tasks="2026-11-10T08:12"]') as HTMLElement;
    expect(more.getAttribute('aria-controls')).toBe(row.id);
    expect(row.querySelector('[data-session-tasks-cut]')).not.toBeNull();

    // a long list is shown in part; the rest on request, with the focus on the first of it
    const done = () => [...row.querySelectorAll<HTMLElement>('[data-session-list="finished"] [data-session-task]')];
    expect(done()).toHaveLength(25);
    row.querySelector<HTMLButtonElement>('[data-session-all]')?.click();
    await settle();
    expect(done()).toHaveLength(30);
    expect(document.activeElement).toBe(done()[25]);
    expect(row.querySelector('[data-session-all]')).toBeNull();

    const lookup = vi.spyOn(m.app, 'openFinishedTask').mockResolvedValue();
    done()[0]?.click();
    expect(lookup).toHaveBeenCalledWith('lib/done-0');
    expect(m.app.peeking).toBe(false);
    const open = row.querySelector<HTMLElement>('[data-session-task="pub/alpha"]') as HTMLElement;
    // an open task goes by its title, its id beside it
    expect(text(open.closest('li'))).toContain('pub/alpha');
    open.click();
    expect(m.app.selectedId).toBe('pub/alpha');
    expect(m.app.peeking).toBe(true);
    expect(lookup).toHaveBeenCalledTimes(1);

    more.click();
    await settle();
    expect(page.querySelector('[data-session-tasks]')).toBeNull();
  });

  it('counts the commits of the period and compares them, asking for those before only where the engine can', async () => {
    const counted = (query: ActivityQuery) => {
      const doc = engine()(query) as Activity;
      const commits = query.by === 'session' ? 42 : query.commits === 1 ? 30 : undefined;
      return commits === undefined ? doc : { ...doc, total: { ...doc.total, commits } };
    };
    const { m, page } = await show(['activity', 'activity_sessions', 'activity_commits'], counted);
    expect(m.hub.activityCalls[1]).toEqual({ since: '2026-11-02', until: '2026-11-05', by: 'week', commits: 1 });
    expect(figure(page, 'commits').querySelector('.num')?.textContent).toBe('42');
    expect(figure(page, 'commits').querySelector('[data-delta]')?.getAttribute('data-delta')).toBe('12');
    expect(figure(page, 'commits').querySelector('button')).toBeNull();
  });

  it('tells a period without commits from one whose commits belong to a session that began earlier', async () => {
    const { page } = await show(['activity', 'activity_sessions'], (query) => {
      const doc = engine({ sessions: [] })(query) as Activity;
      return query.by === 'session' ? { ...doc, total: { ...doc.total, commits: 553 } } : doc;
    });
    const empty = page.querySelector('[data-sessions-empty]');
    expect(empty?.getAttribute('data-sessions-empty')).toBe('none_began');
    expect(text(empty)).toContain('553');
  });

  it('offers no way to the finished tasks of an engine that has none, and none for a figure of zero', async () => {
    const zero = (query: ActivityQuery) => (query.by === 'session' ? { ...activityOf(query, []), sessions: SESSIONS } : activityOf(query, [activityRow(query.since ?? '', 0, 4, query.until)]));
    const { page } = await show(['activity', 'activity_sessions'], zero);
    expect(figure(page, 'finished').querySelector('button')).toBeNull();
    expect(figure(page, 'created').querySelector('button')).toBeNull();
    expect(page.querySelector('[data-session-open="finished"]')).toBeNull();
  });

  it('asks again with another pause and remembers it', async () => {
    const prefs = new Map<string, string>();
    const { m, page } = await show(['activity', 'activity_sessions'], engine(), prefs);
    const select = page.querySelector<HTMLSelectElement>('[data-activity-gap]') as HTMLSelectElement;
    expect(select.getAttribute('data-hint') ?? select.closest('[data-hint]')?.getAttribute('data-hint')).toBeTruthy();
    select.value = '120';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await vi.waitFor(() => expect(m.hub.activityCalls.at(-1)).toMatchObject({ by: 'session', gap: 120 }));
    expect(JSON.parse(prefs.get('tasks-desktop.stats-activity') ?? '{}')).toMatchObject({ mode: 'week', gap: 120 });
  });

  it('turns to the period before and back to today; there is no period after the one of today', async () => {
    const { m, page } = await show(['activity']);
    const next = page.querySelector<HTMLButtonElement>('[data-turn="next"]') as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    expect(page.querySelector('[data-activity-today]')).toBeNull();

    page.querySelector<HTMLButtonElement>('[data-turn="prev"]')?.click();
    await settle();
    await vi.waitFor(() => expect(text(page.querySelector('[data-activity-range]'))).toBe('2026-11-02 – 2026-11-08'));
    await vi.waitFor(() => expect(m.hub.activityCalls.at(-2)).toEqual({ since: '2026-11-02', until: '2026-11-08', by: 'day' }));
    // a week that is over is compared with the whole week before it, and nothing says that it is running
    expect(m.hub.activityCalls.at(-1)).toEqual({ since: '2026-10-26', until: '2026-11-01', by: 'week' });
    await vi.waitFor(() => expect(page.querySelector('[data-activity-figures]')).not.toBeNull());
    expect(page.querySelector('[data-activity-running]')).toBeNull();
    expect(next.disabled).toBe(false);

    page.querySelector<HTMLButtonElement>('[data-activity-today]')?.click();
    await settle();
    expect(text(page.querySelector('[data-activity-range]'))).toBe('2026-11-09 – 2026-11-15');
    expect(page.querySelector('[data-activity-today]')).toBeNull();
  });

  it('shows no figure of another period while the next one is on its way', async () => {
    const { m, page } = await show(['activity']);
    let release: () => void = () => undefined;
    m.hub.activityHold = new Promise<void>((resolve) => (release = resolve));
    page.querySelector<HTMLButtonElement>('[data-turn="prev"]')?.click();
    await settle();
    expect(page.querySelector('[data-activity-figures]')).toBeNull();
    release();
    m.hub.activityHold = null;
    await vi.waitFor(() => expect(page.querySelector('[data-activity-figures]')).not.toBeNull());
  });

  it('says why there are no sessions: a vault without git, and a period without commits', async () => {
    const first = await show(['activity', 'activity_sessions'], engine({ sessions: [], unavailable: 'no_repository' }));
    expect(first.page.querySelector('[data-sessions-empty]')?.getAttribute('data-sessions-empty')).toBe('no_repository');
    expect(first.page.querySelector('[data-sessions]')).toBeNull();
    // the figures from the files are there all the same
    expect(figure(first.page, 'created').querySelector('.num')?.textContent).toBe('14');
    if (mounted) void unmount(mounted);
    mounted = undefined;
    first.m.app.stop();
    document.body.replaceChildren();

    const second = await show(['activity', 'activity_sessions'], engine({ sessions: [] }));
    expect(second.page.querySelector('[data-sessions-empty]')?.getAttribute('data-sessions-empty')).toBe('none');
  });

  it('names the page, not the machine, as the reason in the variant without a hub', async () => {
    const none = engine({ sessions: [], unavailable: 'no_git' });
    const web = await show(['activity', 'activity_sessions'], none, undefined, 'web');
    expect(web.page.querySelector('[data-sessions-empty]')?.textContent).toMatch(/without a hub|ohne Hub/);
    if (mounted) void unmount(mounted);
    mounted = undefined;
    web.m.app.stop();
    document.body.replaceChildren();

    const hub = await show(['activity', 'activity_sessions'], none);
    expect(hub.page.querySelector('[data-sessions-empty]')?.textContent).toMatch(/on this machine|auf diesem Rechner/);
  });

  it('keeps the figures when only the sessions fail, and says so without a word about git', async () => {
    const refusing = (query: ActivityQuery) => {
      if (query.by === 'session') throw new Error('refused');
      return engine()(query);
    };
    const { page } = await show(['activity', 'activity_sessions'], refusing);
    expect(figure(page, 'finished').querySelector('.num')?.textContent).toBe('21');
    expect(figure(page, 'finished').querySelector('[data-delta]')).not.toBeNull();
    const empty = page.querySelector('[data-sessions-empty]');
    expect(empty?.getAttribute('data-sessions-empty')).toBe('failed');
    expect(text(empty)).not.toMatch(/git/i);
    expect(empty?.querySelector('button')).not.toBeNull();
    expect(page.querySelector('[data-activity-failed]')).toBeNull();
  });

  it('keeps the figures and the sessions when only what they are compared with fails: the differences are missing, and that is said', async () => {
    const refusing = (query: ActivityQuery) => {
      if (query.by === 'week') throw new Error('refused');
      return engine()(query);
    };
    const { m, page } = await show(['activity', 'activity_sessions'], refusing);
    expect(figure(page, 'finished').querySelector('.num')?.textContent).toBe('21');
    expect(page.querySelector('[data-delta]')).toBeNull();
    expect(page.querySelector('[data-activity-missing="before"]')).not.toBeNull();
    expect(page.querySelectorAll('[data-session]')).toHaveLength(2);
    expect(page.querySelector('[data-activity-failed]')).toBeNull();
    // asked again on request
    m.hub.activityDoc = engine();
    page.querySelector<HTMLButtonElement>('[data-activity-missing="before"] button')?.click();
    await vi.waitFor(() => expect(page.querySelector('[data-delta]')).not.toBeNull());
    expect(page.querySelector('[data-activity-missing]')).toBeNull();
  });

  it('compares a day that is still running with nothing', async () => {
    const prefs = new Map([['tasks-desktop.stats-activity', JSON.stringify({ mode: 'day', gap: 60 })]]);
    const { m, page } = await show(['activity'], engine(), prefs);
    expect(m.hub.activityCalls).toEqual([{ since: '2026-11-12', until: '2026-11-12', by: 'day' }]);
    expect(page.querySelector('[data-delta]')).toBeNull();
    expect(page.querySelector('[data-activity-running]')).not.toBeNull();
    expect(page.querySelector('[data-activity-missing]')).toBeNull();
  });

  it('drops a late answer of a period that was turned away from', async () => {
    const { m, page } = await show(['activity']);
    let release: () => void = () => undefined;
    m.hub.activityHold = new Promise<void>((resolve) => (release = resolve));
    const prev = page.querySelector<HTMLButtonElement>('[data-turn="prev"]');
    // two turns in a row: the questions of the first are still on their way when the second is asked
    prev?.click();
    await settle();
    prev?.click();
    await settle();
    release();
    m.hub.activityHold = null;
    await vi.waitFor(() => expect(page.querySelector('[data-activity-figures]')).not.toBeNull());
    await settle();
    expect(text(page.querySelector('[data-activity-range]'))).toBe('2026-10-26 – 2026-11-01');
    expect(page.querySelector('[data-activity]')?.getAttribute('data-activity-read')).toBe('2026-10-26..2026-11-01');
  });

  it('says that the figures could not be read, and asks again on request', async () => {
    const { m, page } = await (async () => {
      const mm = make({ token: 't', now: NOW });
      mm.hub.capabilities = [...(mm.hub.capabilities ?? []), 'activity'];
      mm.hub.activityFail = true;
      await mm.app.start(null);
      made = mm;
      const target = document.createElement('div');
      document.body.append(target);
      mounted = mount(StatsActivity, { target, props: { app: mm.app } });
      flushSync();
      await vi.waitFor(() => expect(target.querySelector('[data-activity-failed]')).not.toBeNull());
      return { m: mm, page: target };
    })();
    expect(page.querySelector('[data-activity-failed]')?.getAttribute('role')).toBe('alert');
    expect(page.querySelector('[data-activity-figures]')).toBeNull();
    m.hub.activityFail = false;
    page.querySelector<HTMLButtonElement>('[data-activity-retry]')?.click();
    await vi.waitFor(() => expect(page.querySelector('[data-activity-figures]')).not.toBeNull());
    expect(page.querySelector('[data-activity-failed]')).toBeNull();
  });

  it('keeps the figures read before when a new state of the vault cannot be read, with the message above them', async () => {
    const { m, page } = await show(['activity', 'activity_sessions', 'finished']);
    expect(figure(page, 'finished').querySelector('.num')?.textContent).toBe('21');
    const calls = m.hub.activityCalls.length;
    m.hub.activityFail = true;
    // the vault changed: the same period is asked again
    m.hub.doc = snapshot([task('pub/alpha', { status: 'open' }), task('lib/beta', { status: 'open' }), task('lib/gamma', { status: 'open' })], 'rev:2');
    await m.app.refresh();
    await vi.waitFor(() => expect(m.hub.activityCalls.length).toBeGreaterThan(calls));
    await vi.waitFor(() => expect(page.querySelector('[data-activity-failed]')).not.toBeNull());
    expect(figure(page, 'finished').querySelector('.num')?.textContent).toBe('21');
    expect(page.querySelectorAll('[data-session]')).toHaveLength(2);
    const alert = page.querySelector('[data-activity-failed]') as HTMLElement;
    expect(alert.compareDocumentPosition(figure(page, 'finished')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    m.hub.activityFail = false;
    alert.querySelector<HTMLButtonElement>('[data-activity-retry]')?.click();
    await vi.waitFor(() => expect(page.querySelector('[data-activity-failed]')).toBeNull());
    expect(figure(page, 'finished').querySelector('.num')?.textContent).toBe('21');
  });

  it('asks for the one area of the filter, and says so when the filter names several', async () => {
    const { m, page } = await show(['activity']);
    const areas = m.app.areaNames;
    expect(areas.length, 'the vault of the double has two areas').toBeGreaterThan(1);
    m.app.filter = { ...m.app.filter, areas: [areas[0] as string] };
    await settle();
    await vi.waitFor(() => expect(m.hub.activityCalls.at(-1)).toMatchObject({ area: areas[0] }));
    expect(page.querySelector('[data-activity-whole]')).toBeNull();

    m.app.filter = { ...m.app.filter, areas: areas.slice(0, 2) };
    await settle();
    await vi.waitFor(() => expect(m.hub.activityCalls.at(-1)?.area).toBeUndefined());
    expect(page.querySelector('[data-activity-whole]')).not.toBeNull();
  });

  it('is opened from the tile Today with its period', async () => {
    const { m, page } = await show(['activity']);
    m.app.setView('today');
    m.app.openActivity({ mode: 'month', anchor: '2026-10-05' });
    await settle();
    expect(m.app.view).toBe('stats');
    expect(m.app.statsActivity.mode).toBe('month');
    await vi.waitFor(() => expect(text(page.querySelector('[data-activity-range]'))).toBe('2026-10-01 – 2026-10-31'));
    // the period that holds today follows today again
    m.app.openActivity({ mode: 'day', anchor: '2026-11-12' });
    expect(m.app.statsActivityAnchor).toBeNull();
    // days the person named are taken over
    m.app.openActivity({ mode: 'custom', anchor: '2026-11-12', from: '2026-11-01', to: '2026-11-05' });
    expect(m.app.statsActivity).toMatchObject({ mode: 'custom', from: '2026-11-01', to: '2026-11-05' });
  });
});
