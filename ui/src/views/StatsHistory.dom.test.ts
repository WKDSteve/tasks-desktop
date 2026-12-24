// @vitest-environment jsdom
// The history of a figure in a DOM, with its effects running: when the engine is asked, and what a vault without a
// series shows. `svelte/server` never runs the effect that asks.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';
import { translate } from '../lib/i18n';
import StatsHistory from './StatsHistory.svelte';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  await tick();
  flushSync();
}

async function show(): Promise<{ m: Made; page: HTMLElement }> {
  const m = make({ token: 't' });
  m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
  await m.app.start(null);
  made = m;
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(StatsHistory, { target, props: { app: m.app } });
  flushSync();
  await vi.waitFor(() => expect(target.querySelector('svg')).not.toBeNull());
  return { m, page: target };
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('StatsHistory', () => {
  it('asks the engine once for a window, and not again for another figure or a key in the search', async () => {
    const { m, page } = await show();
    expect(m.hub.historyCalls).toHaveLength(1);
    expect(m.hub.historyCalls[0]).toMatchObject({ resolution: 'day' });

    // another figure of the same window: drawn from the answer that is there
    m.app.setStatsHistory({ ...m.app.statsHistory, metric: 'open' });
    await settle();
    // the filter changes without its areas changing (a key in the search box above the statistics)
    m.app.filter = { ...m.app.filter, query: 'a' };
    await settle();
    m.app.filter = { ...m.app.filter, query: 'ab' };
    await settle();
    expect(m.hub.historyCalls).toHaveLength(1);
    expect(page.querySelector('svg')?.getAttribute('aria-label')).toContain(translate(m.app.lang, 'stats.history.metric.open'));

    // another period is another window: asked
    m.app.setStatsHistory({ ...m.app.statsHistory, period: '7d' });
    await settle();
    await vi.waitFor(() => expect(m.hub.historyCalls).toHaveLength(2));
    // and so are other areas
    m.app.filter = { ...m.app.filter, areas: ['pub'] };
    await settle();
    await vi.waitFor(() => expect(m.hub.historyCalls).toHaveLength(3));
    expect(m.hub.historyCalls[2]).toMatchObject({ area: 'pub' });
  });

  it('comes into view once when it was opened from a number, not at every later visit', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
    await m.app.start(null);
    made = m;
    m.app.setView('today');
    m.app.openHistory('ready', 0);
    expect(m.app.historyShown).toBe(1);
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const target = document.createElement('div');
    document.body.append(target);
    mounted = mount(StatsHistory, { target, props: { app: m.app } });
    flushSync();
    await settle();
    await vi.waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
    expect(m.app.historyShown).toBe(0);
  });

  it('shows no numbers below the line, only a table for a screen reader', async () => {
    const { page } = await show();
    // the one fold left is the menu of the card
    expect(page.querySelector('details:not(.menu)')).toBeNull();
    const table = page.querySelector('table[data-history-numbers]');
    expect(table?.parentElement?.classList.contains('sr-only')).toBe(true);
    expect(table?.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
  });

  it('follows the field of the bars: the open tasks per status as bands, a value taken out by its legend entry', async () => {
    const { m, page } = await show();
    m.app.setLang('en');
    m.app.setStats('status', 'count');
    // the default figure is not the open tasks: one line, and the way to the split is offered
    await settle();
    expect(page.querySelector('[data-history-split="metric"]')).not.toBeNull();
    expect(page.querySelectorAll('path.layer')).toHaveLength(0);
    page.querySelector<HTMLButtonElement>('[data-history-split="metric"] button')?.click();
    await settle();
    expect(m.app.statsHistory.metric).toBe('open');
    // the series counts open and doing on these days: two bands, in the order of the bars, coloured as they are
    const layers = (): string[] => [...page.querySelectorAll('path.layer')].map((p) => p.getAttribute('data-layer') ?? '');
    expect(layers()).toEqual(['doing', 'open']);
    expect(page.querySelector('path.layer[data-layer="doing"]')?.classList.contains('v-doing')).toBe(true);
    expect(page.querySelector('svg')?.getAttribute('aria-label')).toMatch(/^Open tasks by Status from /);
    // the table for the screen reader has a column per value
    expect([...page.querySelectorAll('table[data-history-numbers] thead th')].map((th) => th.textContent)).toEqual(['Day', 'doing', 'open', 'Total']);
    const entry = page.querySelector<HTMLButtonElement>('[data-history-legend] [data-bucket="doing"]');
    expect(entry?.getAttribute('aria-pressed')).toBe('true');
    entry?.click();
    await settle();
    expect(layers()).toEqual(['open']);
    expect(entry?.getAttribute('aria-pressed')).toBe('false');

    // a field with the counts on one day only (the older row has none): bands for that day, a gap before it, a word why
    m.app.setStats('prio', 'count');
    await settle();
    expect(layers()).toEqual(['1', '2', 'none']);
    expect(page.querySelector('path.layer[data-layer="none"]')?.classList.contains('none')).toBe(true);
    expect(page.querySelector('[data-history-split="some"]')?.textContent).toContain('Priority');
    expect(page.querySelector('[data-history-split="none"]')).toBeNull();
    // the table says what is not known: a dash, not a 0
    const rows = [...page.querySelectorAll('table[data-history-numbers] tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent));
    expect(rows.find((r) => r[0] === '2026-01-02')?.slice(1, 3)).toEqual(['–', '–']);

    // a field the series does not count per value: one line, and a word why
    m.app.setStats('kind', 'count');
    await settle();
    expect(layers()).toEqual([]);
    expect(page.querySelector('[data-history-split="none"]')?.textContent).toContain('Kind');
    expect(page.querySelector('path.line')).not.toBeNull();
  });

  it('is unfolded when it is opened from a number of the overview', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
    await m.app.start(null);
    made = m;
    m.app.setStatsCardOpen('history', false);
    m.app.setView('today');
    m.app.openHistory('ready', 0);
    Element.prototype.scrollIntoView = vi.fn();
    const target = document.createElement('div');
    document.body.append(target);
    mounted = mount(StatsHistory, { target, props: { app: m.app } });
    flushSync();
    await settle();
    await vi.waitFor(() => expect(m.app.statsFolded).toEqual([]));
  });

  it('names the months of the series that could not be read, apart from the lines, and starts nothing over them', async () => {
    const { m, page } = await show();
    m.app.setLang('en');
    const line = '_Telemetry/history/2026-12.jsonl:3: no JSON object';
    const unread = ['_Telemetry/history/2026-11.jsonl: too large to be read', '_Telemetry/history/learn-2026-11.jsonl: cannot be read'];
    const period = async (next: '7d' | '90d' | '30d', doc: object): Promise<void> => {
      m.hub.historyDoc = { ...(m.hub.historyDoc as object), ...doc };
      const asked = m.hub.historyCalls.length;
      m.app.setStatsHistory({ ...m.app.statsHistory, period: next });
      await vi.waitFor(() => expect(m.hub.historyCalls.length).toBeGreaterThan(asked));
      await settle();
      await settle();
    };
    await period('7d', { incomplete: [line, ...unread] });
    expect(page.querySelector('[data-history-unread]')?.textContent).toBe(
      'Missing from the history, because too large or not readable: 2026-11.jsonl, learn-2026-11.jsonl.',
    );
    expect(page.querySelector('[data-history-incomplete]')?.textContent).toMatch(/^1 line/);
    expect(page.querySelector('svg')).not.toBeNull();

    // nothing of the series could be read: it is not "no history", and there is no button to start one
    await period('90d', { first: undefined, last: undefined, points: [], incomplete: unread });
    expect(page.querySelector('[data-history-unread]')).not.toBeNull();
    expect(page.querySelector('[data-history-empty]')).toBeNull();
    expect(page.querySelector('button.start')).toBeNull();

    // a vault that keeps none offers the start as before
    await period('30d', { incomplete: [] });
    expect(page.querySelector('[data-history-unread]')).toBeNull();
    expect(page.querySelector('button.start')).not.toBeNull();
  });

  it('names the figures of a day under the keys, and Enter shows the tasks of that day', async () => {
    const { m, page } = await show();
    m.app.setLang('en');
    m.app.setStats('status', 'count');
    m.app.setStatsHistory({ ...m.app.statsHistory, metric: 'open' });
    await settle();
    const keys = page.querySelector<HTMLElement>('[data-probe-keys]');
    expect(keys?.getAttribute('role')).toBe('slider');
    expect(keys?.getAttribute('aria-valuemax')).toBe('2');
    // nothing is shown before a pointer or a key asks, and the points carry no hint of the browser any more
    expect(page.querySelector('[data-probe-readout]')).toBeNull();
    expect(page.querySelector('svg circle title')).toBeNull();

    const press = (key: string): void => {
      keys?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      flushSync();
    };
    press('ArrowLeft');
    const readout = (): HTMLElement | null => page.querySelector('[data-probe-readout]');
    // the last day first: its sum, marked as carried over, and the count of every band with its colour
    expect(readout()?.getAttribute('data-probe-day')).toBe('2026-01-03');
    expect(readout()?.textContent).toContain('Sat, 3 Jan 2026');
    expect(readout()?.querySelector('.total')?.textContent?.replace(/\s+/g, ' ')).toContain('4 Total (carried over)');
    const rows = [...(readout()?.querySelectorAll('.row:not(.total)') ?? [])].map((r) => r.textContent?.replace(/\s+/g, ' ').trim());
    expect(rows).toEqual(['1 doing', '3 open']);
    expect(readout()?.querySelector('.swatch')?.classList.contains('v-doing')).toBe(true);
    expect(keys?.getAttribute('aria-valuetext')).toBe('Sat, 3 Jan 2026: Total 4 (carried over), doing 1, open 3');
    expect(page.querySelector('[data-history-probed]')?.getAttribute('data-history-probed')).toBe('2026-01-03');
    expect(page.querySelector('.probe-line')).not.toBeNull();

    // a value taken out by the legend is not in the readout either
    page.querySelector<HTMLButtonElement>('[data-history-legend] [data-bucket="doing"]')?.click();
    await settle();
    expect(readout()?.querySelector('.total')?.textContent).toContain('3');
    expect([...(readout()?.querySelectorAll('.row:not(.total)') ?? [])]).toHaveLength(1);

    press('ArrowLeft');
    expect(readout()?.getAttribute('data-probe-day')).toBe('2026-01-02');
    expect(readout()?.querySelector('.total')?.textContent).not.toContain('carried over');
    // a day before the series: said, no zero made up
    press('Home');
    expect(readout()?.getAttribute('data-probe-day')).toBe('2026-01-01');
    expect(readout()?.textContent).toContain('no figure written down');
    expect(page.querySelector('[data-history-probed]')).toBeNull();
    press('Escape');
    expect(readout()).toBeNull();

    // the button says what a choice shows; Enter does it
    press('End');
    press('ArrowLeft');
    expect(readout()?.querySelector('[data-probe-choose]')?.textContent).toBe('Show the tasks changed on this day');
    press('Enter');
    expect(m.app.view).toBe('list');
    expect(m.app.filter.dates).toEqual({ updated: { from: '2026-01-02', to: '2026-01-02' } });
  });

  it('says in the button which tasks a figure counted per day shows', async () => {
    const { m, page } = await show();
    m.app.setLang('en');
    m.app.setStatsHistory({ ...m.app.statsHistory, metric: 'created' });
    await settle();
    const keys = page.querySelector<HTMLElement>('[data-probe-keys]');
    keys?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    flushSync();
    const readout = page.querySelector('[data-probe-readout]');
    // a count per day is never "carried over"
    expect(readout?.querySelector('.total')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('2 Created per day');
    const button = readout?.querySelector<HTMLButtonElement>('[data-probe-choose]');
    expect(button?.textContent).toBe('Show the tasks created on this day');
    button?.click();
    expect(m.app.view).toBe('list');
    expect(m.app.filter.dates).toEqual({ created: { from: '2026-01-03', to: '2026-01-03' } });
  });

  it('only shows the day where the engine has no view of the finished tasks', async () => {
    const { m, page } = await show();
    expect(m.app.can('finished')).toBe(false);
    m.app.setLang('en');
    m.app.setStatsHistory({ ...m.app.statsHistory, metric: 'done' });
    await settle();
    const keys = page.querySelector<HTMLElement>('[data-probe-keys]');
    keys?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    flushSync();
    expect(page.querySelector('[data-probe-readout]')?.textContent).toContain('Finished per day');
    expect(page.querySelector('[data-probe-choose]')).toBeNull();
    keys?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    flushSync();
    expect(m.app.view).not.toBe('done');
  });

  it('marks the day of the readout where a long window draws no points, and names a week by its days', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
    const day = (i: number): string => new Date(Date.UTC(2026, 0, 5 + i * 7, 12)).toISOString().slice(0, 10);
    m.hub.historyDoc = {
      kind: 'tasks.history',
      since: '2026-01-05',
      until: '2027-05-09',
      resolution: 'week',
      first: '2026-01-05',
      last: '2027-05-09',
      points: Array.from({ length: 70 }, (_, i) => ({ day: day(i), recorded: true, done: i, created: 1, open: 10 + i, by_state: { ready: i, decision: 0, waiting: 0, stuck: 0, freed: 0, parked: 0 } })),
      incomplete: [],
    };
    await m.app.start(null);
    made = m;
    m.app.setLang('en');
    m.app.setStatsHistory({ metric: 'ready', period: 'custom', since: '2026-01-07', until: '2027-05-09' });
    const target = document.createElement('div');
    document.body.append(target);
    mounted = mount(StatsHistory, { target, props: { app: m.app } });
    flushSync();
    await vi.waitFor(() => expect(target.querySelector('svg')).not.toBeNull());
    await settle();
    expect(m.hub.historyCalls.at(-1)).toMatchObject({ resolution: 'week' });
    // more than 62 points: none is drawn
    expect(target.querySelectorAll('circle.dot')).toHaveLength(0);
    const keys = target.querySelector<HTMLElement>('[data-probe-keys]');
    const press = (key: string): void => {
      keys?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      flushSync();
    };
    press('Home');
    // the day of the readout is, and the first week is cut to the window
    expect(target.querySelectorAll('circle.dot')).toHaveLength(1);
    expect(target.querySelector('[data-history-probed]')?.getAttribute('data-history-probed')).toBe('2026-01-05');
    const readout = target.querySelector('[data-probe-readout]');
    expect(readout?.querySelector('.head')?.textContent).toBe('Week Wed, 7 Jan 2026 – Sun, 11 Jan 2026');
    expect(readout?.querySelector('[data-probe-choose]')?.textContent).toBe('Show the tasks changed in this week');
    press('ArrowRight');
    press('Enter');
    expect(m.app.filter.dates).toEqual({ updated: { from: '2026-01-12', to: '2026-01-18' } });
  });
});
