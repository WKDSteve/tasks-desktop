import { describe, expect, it } from 'vitest';
import { make } from './appDouble';
import type { History, HistoryPoint } from './contract';
import { COUNT_KEYS } from './counts';
import { NONE } from './filter';
import { bucketsOf } from './stats';
import { NUMBER_TILES } from './statsTiles';
import {
  AREAS_MAX,
  askFor,
  changeOf,
  chartOf,
  coverageOf,
  DAILY_MAX,
  DAY_CHOICE,
  daysOfPoint,
  defaultHistoryPrefs,
  emptyReason,
  FIGURE_METRIC,
  HISTORY_METRICS,
  isDefaultHistory,
  metricOfFigure,
  metricOfTile,
  metricValue,
  parseHistoryPrefs,
  seriesOf,
  splitOf,
  splitSeriesOf,
  stackChartOf,
  sumHistories,
  TILE_METRIC,
  windowOf,
} from './statsHistory';

const level = (day: string, open: number, ready: number, extra: Partial<HistoryPoint> = {}): HistoryPoint => ({
  day,
  recorded: true,
  done: 0,
  created: 0,
  open,
  by_status: { open: open - 1, doing: 1, blocked: 0, decision: 0, parked: 0 },
  by_state: { ready, decision: 0, waiting: open - ready, stuck: 0, freed: 0, parked: 0 },
  with_effort: 1,
  with_value: 2,
  effort_days: 1.5,
  value: 6,
  ...extra,
});
const bare = (day: string, extra: Partial<HistoryPoint> = {}): HistoryPoint => ({ day, recorded: false, done: 0, created: 0, ...extra });
const doc = (points: HistoryPoint[], extra: Partial<History> = {}): History =>
  ({
    kind: 'tasks.history',
    since: points[0]?.day ?? '2026-01-01',
    until: points[points.length - 1]?.day ?? '2026-01-01',
    resolution: 'day',
    points,
    incomplete: [],
    ...extra,
  }) as History;

describe('the figure of a tile', () => {
  it('is one table: the numbers of the overview that have a history name their figure', () => {
    expect(metricOfTile('ready')).toBe('ready');
    expect(metricOfTile('estimated')).toBe('withValue');
    expect(metricOfTile('doing')).toBe('doing');
    expect(metricOfTile('blocked')).toBe('blocked');
  });

  it('names only figures there are, and only numbers the overview has', () => {
    for (const [tile, metric] of Object.entries(TILE_METRIC)) {
      expect(COUNT_KEYS as readonly string[]).toContain(tile);
      expect(HISTORY_METRICS as readonly string[]).toContain(metric);
    }
  });

  it('is null for a number without a history: it offers none and a click goes nowhere', () => {
    expect(metricOfTile('no-such-tile')).toBeNull();
  });
});

describe('the figure of a number of the statistics', () => {
  it('names the sum of the effort, the finished and the counts of now, from the same series as Today', () => {
    expect(metricOfFigure('effort')).toBe('effortDays');
    expect(metricOfFigure('finished')).toBe('done');
    expect(metricOfFigure('open')).toBe('open');
    expect(metricOfFigure('ready')).toBe('ready');
    expect(metricOfFigure('doing')).toBe('doing');
    expect(metricOfFigure('blocked')).toBe('blocked');
  });

  it('names only figures there are, and only numbers the statistics have', () => {
    for (const [name, metric] of Object.entries(FIGURE_METRIC)) {
      expect(NUMBER_TILES as readonly string[]).toContain(name);
      expect(HISTORY_METRICS as readonly string[]).toContain(metric);
    }
  });

  it('is null for the numbers the series does not keep (quick wins, tasks without an effort)', () => {
    expect(metricOfFigure('quickWins')).toBeNull();
    expect(metricOfFigure('noEffort')).toBeNull();
  });
});

describe('the figure of a point', () => {
  const p = level('2026-01-02', 5, 3, { done: 2, created: 4 });
  it('reads the levels from the fields the engine counted', () => {
    expect(metricValue(p, 'open')).toBe(5);
    expect(metricValue(p, 'ready')).toBe(3);
    expect(metricValue(p, 'waiting')).toBe(2);
    expect(metricValue(p, 'doing')).toBe(1);
    expect(metricValue(p, 'blocked')).toBe(0);
    expect(metricValue(p, 'withValue')).toBe(2);
    expect(metricValue(p, 'withEffort')).toBe(1);
    expect(metricValue(p, 'value')).toBe(6);
    expect(metricValue(p, 'effortDays')).toBe(1.5);
  });

  it('knows no level of a day before the series, but what the files say about it', () => {
    const before = bare('2026-01-01', { done: 1, created: 3 });
    expect(metricValue(before, 'ready')).toBeNull();
    expect(metricValue(before, 'open')).toBeNull();
    expect(metricValue(before, 'done')).toBe(1);
    expect(metricValue(before, 'created')).toBe(3);
  });
});

describe('the window of a period', () => {
  it('reaches back from today, both days included', () => {
    expect(windowOf('7d', '2026-03-10', { since: '', until: '' })).toEqual({ since: '2026-03-04', until: '2026-03-10', resolution: 'day' });
    expect(windowOf('30d', '2026-03-10', { since: '', until: '' }).since).toBe('2026-02-09');
    expect(windowOf('90d', '2026-03-10', { since: '', until: '' })).toMatchObject({ since: '2025-12-11', resolution: 'day' });
  });

  it('is drawn by week when it is longer than the days that fit a line', () => {
    expect(windowOf('year', '2026-03-10', { since: '', until: '' })).toEqual({ since: '2025-03-11', until: '2026-03-10', resolution: 'week' });
    const edge = windowOf('custom', '2026-12-31', { since: '2026-01-01', until: '2026-04-30' });
    expect(edge.resolution).toBe('day');
    expect(DAILY_MAX).toBe(120);
    expect(windowOf('custom', '2026-12-31', { since: '2026-01-01', until: '2026-05-01' }).resolution).toBe('week');
  });

  it('takes the days of the person as they are, and the last 30 days while they are no window', () => {
    expect(windowOf('custom', '2026-03-10', { since: '2026-01-05', until: '2026-01-20' })).toMatchObject({ since: '2026-01-05', until: '2026-01-20' });
    const fallback = { since: '2026-02-09', until: '2026-03-10', resolution: 'day' };
    expect(windowOf('custom', '2026-03-10', { since: '', until: '' })).toEqual(fallback);
    expect(windowOf('custom', '2026-03-10', { since: '2026-02', until: '2026-03-01' })).toEqual(fallback);
    expect(windowOf('custom', '2026-03-10', { since: '2026-03-05', until: '2026-03-01' })).toEqual(fallback);
  });
});

describe('the remembered choice', () => {
  it('comes back as it was written', () => {
    const prefs = { metric: 'withValue', period: 'custom', since: '2026-01-01', until: '2026-02-01' } as const;
    expect(parseHistoryPrefs(JSON.stringify(prefs))).toEqual(prefs);
    expect(isDefaultHistory(prefs)).toBe(false);
    expect(isDefaultHistory(defaultHistoryPrefs())).toBe(true);
  });

  it('is the first choice for anything that is none', () => {
    for (const raw of [null, '', 'x', '[]', '7', '{"metric":"colour","period":"decade","since":"soon","until":5}']) {
      expect(parseHistoryPrefs(raw)).toEqual(defaultHistoryPrefs());
    }
  });
});

describe('what the engine is asked for the areas of the filter', () => {
  it('is the whole vault without a choice, one question per area with one', () => {
    expect(askFor([])).toEqual({ areas: [undefined], whole: false });
    expect(askFor(['pub', 'alpha'])).toEqual({ areas: ['alpha', 'pub'], whole: false });
  });

  it('is the whole vault again for more areas than are added up, and says so', () => {
    const many = Array.from({ length: AREAS_MAX + 1 }, (_, i) => `a${i}`);
    expect(askFor(many)).toEqual({ areas: [undefined], whole: true });
    expect(askFor(many.slice(1)).areas).toHaveLength(AREAS_MAX);
  });
});

describe('the histories of several areas', () => {
  it('are one: the points of a day added up, the first day the earliest', () => {
    const a = doc([bare('2026-01-01', { created: 1 }), level('2026-01-02', 4, 2, { done: 1 })], { area: 'a', first: '2026-01-02', last: '2026-01-02' });
    const b = doc([level('2026-01-01', 2, 1, { created: 2, recorded: false }), level('2026-01-02', 3, 3)], {
      area: 'b',
      first: '2025-12-30',
      last: '2026-01-02',
      incomplete: ['x:1: no JSON object'],
    });
    const sum = sumHistories([a, b]);
    expect(sum?.area).toBeUndefined();
    expect(sum?.first).toBe('2025-12-30');
    expect(sum?.incomplete).toEqual(['x:1: no JSON object']);
    // the first day: one area has no row yet and adds nothing, the other is there
    expect(sum?.points[0]).toMatchObject({ day: '2026-01-01', open: 2, created: 3, recorded: false });
    expect(sum?.points[1]).toMatchObject({ day: '2026-01-02', open: 7, done: 1, with_value: 4, value: 12, effort_days: 3, recorded: true });
    expect(sum?.points[1]?.by_state).toMatchObject({ ready: 5, waiting: 2 });
    expect(sum?.points[1]?.by_status).toMatchObject({ doing: 2, open: 5 });
  });

  it('add the counts of a status called __proto__ like any other', () => {
    const odd = (text: string) => {
      const point = level('2026-01-02', 1, 1);
      point.by_status = JSON.parse(text) as typeof point.by_status;
      return doc([point]);
    };
    // The word is only in the second area: it is then a new key of the sum, not an assignment to the prototype.
    const sum = sumHistories([odd('{ "open": 1 }'), odd('{ "__proto__": 3, "open": 1 }')]);
    const by = sum?.points[0]?.by_status as Record<string, number>;
    expect(Object.hasOwn(by, '__proto__')).toBe(true);
    expect(by['__proto__']).toBe(3);
    expect(by['open']).toBe(2);
  });

  it('leave the documents they were made of as they were', () => {
    const a = doc([level('2026-01-02', 4, 2)]);
    const b = doc([level('2026-01-02', 3, 3)]);
    sumHistories([a, b]);
    expect(a.points[0]?.open).toBe(4);
  });

  it('are the one document when there is one, and nothing when there is none', () => {
    const a = doc([level('2026-01-02', 4, 2)]);
    expect(sumHistories([a])).toBe(a);
    expect(sumHistories([])).toBeNull();
  });
});

describe('the line', () => {
  const series = seriesOf(doc([bare('2026-01-01'), level('2026-01-02', 4, 2), level('2026-01-03', 4, 6, { recorded: false }), level('2026-01-04', 4, 10)]), 'ready');

  it('has a point per known day and none before the series', () => {
    expect(series.map((p) => p.value)).toEqual([null, 2, 6, 10]);
    const chart = chartOf(series, 300, 100);
    expect(chart.dots.map((d) => d.day)).toEqual(['2026-01-02', '2026-01-03', '2026-01-04']);
    expect(chart.dots.map((d) => d.x)).toEqual([100, 200, 300]);
    expect(chart.dots[1]?.recorded).toBe(false);
  });

  it('stands on zero and ends on a round number at or above the highest value', () => {
    const chart = chartOf(series, 300, 100);
    expect(chart.min).toBe(0);
    expect(chart.max).toBeGreaterThanOrEqual(10);
    expect(chart.ticks[0]).toEqual({ value: 0, y: 100 });
    expect(chart.ticks[chart.ticks.length - 1]?.y).toBe(0);
    expect(chart.line.startsWith('M100 ')).toBe(true);
    expect(chart.area.endsWith('Z')).toBe(true);
  });

  it('leaves zero when the values sit far above it, so a small change can be seen', () => {
    const high = [900, 905, 910].map((value, i) => ({ day: `2026-01-0${i + 1}`, value, recorded: true }));
    const chart = chartOf(high, 300, 100);
    expect(chart.min).toBeGreaterThan(0);
    expect(chart.min).toBeLessThanOrEqual(900);
    expect(chart.max).toBeGreaterThanOrEqual(910);
  });

  it('breaks at a day without a value', () => {
    const gap = [1, null, 3, 4].map((value, i) => ({ day: `2026-01-0${i + 1}`, value, recorded: true }));
    expect(chartOf(gap, 300, 100).line.match(/M/g)).toHaveLength(2);
  });

  it('draws one point in the middle, a flat line in a frame that has a height, and nothing without a value', () => {
    expect(chartOf([{ day: '2026-01-01', value: 5, recorded: true }], 300, 100).dots[0]?.x).toBe(150);
    const flat = chartOf([0, 0].map((value, i) => ({ day: `2026-01-0${i + 1}`, value, recorded: true })), 300, 100);
    expect(flat.max).toBeGreaterThan(flat.min);
    expect(chartOf([{ day: '2026-01-01', value: null, recorded: false }], 300, 100)).toMatchObject({ line: '', dots: [], ticks: [] });
  });

  it('says how far the figure moved between its first and last known day', () => {
    expect(changeOf(series)).toEqual({ from: 2, to: 10, delta: 8 });
    expect(changeOf(series.slice(0, 2))).toBeNull();
    expect(changeOf([])).toBeNull();
  });
});

describe('why there is no line', () => {
  it('a vault without a series, a window before it, or nothing', () => {
    expect(emptyReason(doc([bare('2026-01-01')]), 'ready')).toBe('no-series');
    expect(emptyReason(doc([bare('2026-01-01')], { first: '2026-02-01', last: '2026-02-01' }), 'ready')).toBe('before-series');
    expect(emptyReason(doc([level('2026-01-02', 4, 2)], { first: '2026-01-02', last: '2026-01-02' }), 'ready')).toBeNull();
  });

  it('never for what the files say about every day', () => {
    expect(emptyReason(doc([bare('2026-01-01')]), 'done')).toBeNull();
  });
});

describe('the way to the history and back', () => {
  it('opens the statistics with the figure of the number, keeps the filter, and goes back scrolled as before', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
    await m.app.start(null);
    m.app.setView('today');
    m.app.filter = { ...m.app.filter, areas: ['pub'] };
    m.app.openHistory('withValue', 240);
    expect(m.app.view).toBe('statshistory');
    expect(m.app.statsHistory.metric).toBe('withValue');
    expect(m.app.filter.areas).toEqual(['pub']);
    expect(m.app.historyFrom).toEqual({ view: 'today', scroll: 240 });
    expect(m.app.historyShown).toBe(1);
    expect(m.prefs.get('tasks-desktop.stats-history')).toContain('withValue');

    m.app.backFromHistory();
    expect(m.app.view).toBe('today');
    expect(m.app.todayScroll).toBe(240);
    expect(m.app.historyFrom).toBeNull();
    expect(m.app.filter.areas).toEqual(['pub']);
    m.app.stop();
  });

  it('stays in the overview, which draws the history, and opens the view History from a view of the statistics without it', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
    await m.app.start(null);
    m.app.setView('stats');
    m.app.openHistory('ready', 0);
    expect(m.app.view).toBe('stats');
    expect(m.app.historyShown).toBe(1);
    m.app.setView('statsfigures');
    m.app.openHistory('doing', 0);
    expect(m.app.view).toBe('statshistory');
    expect(m.app.statsHistory.metric).toBe('doing');
    // inside the statistics there is no way back to name
    expect(m.app.historyFrom).toBeNull();
    m.app.stop();
  });

  it('shows the whole overview from a window of another card, and stays in a window of the history card', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
    await m.app.start(null);
    // A window of the figures alone (#view=stats&card=figures): its view is the overview, which draws the history,
    // but the window shows only the figures.
    m.app.openCardRoute({ card: 'figures' });
    m.app.openHistory('ready', 0);
    expect(m.app.statsCard).toBeNull();
    expect(m.app.view).toBe('stats');
    expect(m.app.statsHistory.metric).toBe('ready');
    m.app.openCardRoute({ card: 'history' });
    m.app.openHistory('doing', 0);
    expect(m.app.statsCard).toBe('history');
    expect(m.app.statsHistory.metric).toBe('doing');
    m.app.stop();
  });

  it('forgets the way back when the statistics are left another way, and says so when a start meets a write on its way', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
    await m.app.start(null);
    m.app.setView('today');
    m.app.openHistory('ready', 120);
    expect(m.app.historyFrom).not.toBeNull();
    m.app.setView('list');
    expect(m.app.historyFrom).toBeNull();
    m.app.setView('stats');
    expect(m.app.historyFrom).toBeNull();
    expect(m.app.todayScroll).toBeNull();

    m.app.saving = true;
    const before = m.hub.sent.length;
    expect(await m.app.recordHistory()).toBe(false);
    expect(m.hub.sent).toHaveLength(before);
    expect(m.app.toast?.kind).toBe('error');
    m.app.saving = false;
    m.app.stop();
  });

  it('goes nowhere with an engine that keeps no history', async () => {
    const m = make({ token: 't' });
    await m.app.start(null);
    m.app.setView('today');
    m.app.openHistory('ready', 0);
    expect(m.app.view).toBe('today');
    expect(m.app.historyFrom).toBeNull();
    m.app.stop();
  });

  it('keeps a history going once per state of the vault, quietly, and never while the vault is only shown', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
    await m.app.start(null);
    const before = m.hub.sent.length;
    m.hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: false, results: [{ n: 1, op: 'history_record', ok: true, outcome: 'changed', changed_ids: [], rows: 3 }] } as never;
    expect(await m.app.keepHistory()).toBe(3);
    expect(m.hub.sent.slice(before).map((r) => r.ops.map((op) => op.op))).toEqual([['history_record']]);
    // the same state of the vault: nothing is asked again
    expect(await m.app.keepHistory()).toBe(0);
    expect(m.hub.sent).toHaveLength(before + 1);
    expect(m.app.toast).toBeNull();
    m.app.stop();

    const shown = make({ token: 't', readOnly: true });
    shown.hub.capabilities = [...(shown.hub.capabilities ?? []), 'history'];
    await shown.app.start(null);
    expect(await shown.app.keepHistory()).toBe(0);
    expect(shown.hub.sent).toHaveLength(0);
    shown.app.stop();
  });

  it('counts the choice of the history as a change of the layout of the statistics, and resets it', async () => {
    const m = make({ token: 't' });
    await m.app.start(null);
    expect(m.app.layoutChanged('stats')).toBe(false);
    m.app.setStatsHistory({ ...m.app.statsHistory, period: 'year' });
    expect(m.app.layoutChanged('stats')).toBe(true);
    m.app.resetLayout('stats');
    expect(m.app.statsHistory).toEqual(defaultHistoryPrefs());
    m.app.stop();
  });
});

describe('the history cut up by the field of the bars', () => {
  it('splits the open tasks by status and readiness; another figure is one line, another field has no history', () => {
    expect(splitOf('status', 'open')).toBe('split');
    expect(splitOf('state', 'open')).toBe('split');
    expect(splitOf('status', 'ready')).toBe('metric');
    // the fields of the capability history_dimensions
    for (const dim of ['kind', 'prio', 'actor', 'effort', 'value', 'severity']) {
      expect(splitOf(dim, 'open')).toBe('split');
      expect(splitOf(dim, 'ready')).toBe('metric');
    }
    // a field the series does not count per day
    expect(splitOf('tag', 'open')).toBe('none');
    expect(splitOf('project', 'ready')).toBe('none');
  });

  it('cuts by the six fields of history_dimensions: the engine\'s none is the bucket of the bars, the order is the bars\'', () => {
    const point = level('2026-01-02', 6, 3, {
      by_kind: { bug: 1, feature: 2, none: 3 },
      by_prio: { '3': 1, '1': 2, none: 3 },
      by_actor: { cdx: 4, me: 2 },
      by_effort: { XL: 1, XS: 2, days: 1, none: 2 },
      by_value: { '5': 1, '1': 5 },
      by_severity: { high: 1, none: 5 },
    });
    const d = doc([bare('2026-01-01'), point]);
    const cut = (dim: Parameters<typeof splitSeriesOf>[1]) => splitSeriesOf(d, dim, bucketsOf(dim));
    expect(cut('kind').buckets).toEqual(['feature', 'bug', NONE]);
    expect(cut('prio').buckets).toEqual(['1', '3', NONE]);
    expect(cut('actor').buckets).toEqual(['me', 'cdx']);
    expect(cut('effort').buckets).toEqual(['XS', 'XL', 'days', NONE]);
    expect(cut('value').buckets).toEqual(['5', '1']);
    expect(cut('severity').buckets).toEqual(['high', NONE]);
    expect(cut('prio').points[1]?.values).toMatchObject({ '1': 2, '3': 1, [NONE]: 3 });
    // the day before the first row stays a gap
    expect(cut('prio').points[0]?.values).toBeNull();
  });

  it('keeps a point without the fields a gap, never zeros: older rows next to newer ones, and a history with none', () => {
    const old = level('2026-01-01', 4, 2);
    const fresh = level('2026-01-02', 4, 2, { by_prio: { '1': 4 } });
    const mixed = doc([old, fresh]);
    expect(coverageOf(mixed, 'prio')).toBe('some');
    expect(splitSeriesOf(mixed, 'prio', bucketsOf('prio')).points.map((p) => p.values)).toEqual([null, { '1': 4 }]);
    expect(coverageOf(doc([fresh]), 'prio')).toBe('all');
    expect(coverageOf(doc([old, bare('2026-01-02')]), 'prio')).toBe('none');
    // a day before the series is not a point that lacks the fields
    expect(coverageOf(doc([bare('2026-01-01'), fresh]), 'prio')).toBe('all');
    // the status never needs the capability
    expect(coverageOf(doc([old]), 'status')).toBe('all');
  });

  it('adds the counts of several areas only where every area that knows the day has them', () => {
    const a = doc([level('2026-01-01', 2, 1, { by_kind: { bug: 2 } }), level('2026-01-02', 2, 1, { by_kind: { bug: 1, none: 1 } })], { area: 'a' });
    // b has the counts on the second day only (its first row is older than the capability)
    const b = doc([level('2026-01-01', 3, 1), level('2026-01-02', 3, 1, { by_kind: { bug: 2, task: 1 } })], { area: 'b' });
    // c has no row yet on the first day: it adds nothing there, the others decide
    const c = doc([bare('2026-01-01'), level('2026-01-02', 1, 1, { by_kind: { task: 1 } })], { area: 'c' });
    const sum = sumHistories([a, b, c]);
    expect(sum?.points[0]?.open).toBe(5);
    expect(sum?.points[0]?.by_kind).toBeUndefined();
    expect(sum?.points[1]?.by_kind).toMatchObject({ bug: 3, none: 1, task: 2 });
    expect(coverageOf(sum as History, 'kind')).toBe('some');
    // the sum of a and c (both have it where they know the day) has it on both days
    expect(sumHistories([a, c])?.points[0]?.by_kind).toEqual({ bug: 2 });
    // the documents are as they were
    expect(a.points[1]?.by_kind).toEqual({ bug: 1, none: 1 });
  });

  it('takes the counts per value of every known day, in the order of the bars, a value no day counts left out', () => {
    const series = splitSeriesOf(
      doc([bare('2026-01-01'), level('2026-01-02', 4, 2), level('2026-01-03', 5, 3, { by_status: { open: 3, doing: 1, review: 1 } })]),
      'status',
      ['doing', 'decision', 'blocked', 'open', 'parked'],
    );
    // blocked, decision and parked are 0 on every day: no band; a value the bars do not know comes after them
    expect(series.buckets).toEqual(['doing', 'open', 'review']);
    expect(series.points[0]).toEqual({ day: '2026-01-01', recorded: false, values: null });
    expect(series.points[2]?.values).toMatchObject({ open: 3, doing: 1, review: 1 });
  });

  it('stacks the bands from the base line up; a hidden value is left out, a day without figures breaks every band', () => {
    const series = {
      buckets: ['a', 'b'],
      points: [
        { day: 'd1', recorded: true, values: { a: 2, b: 2 } },
        { day: 'd2', recorded: true, values: { a: 4, b: 4 } },
        { day: 'd3', recorded: false, values: null },
        { day: 'd4', recorded: true, values: { a: 1, b: 3 } },
      ],
    };
    const chart = stackChartOf(series, new Set(), 300, 100);
    expect(chart.max).toBe(8);
    expect(chart.layers.map((l) => l.bucket)).toEqual(['a', 'b']);
    // a: from 0 to its value; b: on top of a (its top edge is the total)
    expect(chart.layers[0]?.line).toBe('M0 75L100 50M300 87.5');
    expect(chart.layers[1]?.line).toBe('M0 50L100 0M300 50');
    // two runs: the gap at d3 closes the band before it, the single day after it is drawn a little wide
    expect(chart.layers[1]?.area).toBe('M0 50L100 0L100 50L0 75ZM298 50L302 50L302 87.5L298 87.5Z');
    expect(chart.ticks[0]).toEqual({ value: 0, y: 100 });

    const without = stackChartOf(series, new Set(['a']), 300, 100);
    expect(without.layers.map((l) => l.bucket)).toEqual(['b']);
    expect(without.max).toBe(4);
    expect(stackChartOf(series, new Set(['a', 'b']), 300, 100).layers).toEqual([]);
  });
});

describe('a day chosen in the history', () => {
  it('has a choice for every figure: the two counted per day show their tasks, a level the tasks changed', () => {
    expect(Object.keys(DAY_CHOICE).toSorted()).toEqual([...HISTORY_METRICS].toSorted());
    expect(DAY_CHOICE.created).toBe('created');
    expect(DAY_CHOICE.done).toBe('finished');
    expect(DAY_CHOICE.ready).toBe('updated');
    expect(DAY_CHOICE.open).toBe('updated');
  });

  it('stands for itself, or for its week cut to the window', () => {
    const days = windowOf('30d', '2026-12-24', { since: '', until: '' });
    expect(daysOfPoint('2026-12-01', days)).toEqual({ since: '2026-12-01', until: '2026-12-01' });
    const weeks = { since: '2026-01-07', until: '2026-12-24', resolution: 'week' as const };
    expect(daysOfPoint('2026-06-01', weeks)).toEqual({ since: '2026-06-01', until: '2026-06-07' });
    // the first week began before the window, the last one ends after it
    expect(daysOfPoint('2026-01-05', weeks)).toEqual({ since: '2026-01-07', until: '2026-01-11' });
    expect(daysOfPoint('2026-12-21', weeks)).toEqual({ since: '2026-12-21', until: '2026-12-24' });
  });

  it('shows the tasks changed in the days in the list, with the days in the filter and the rest of it kept', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history'];
    await m.app.start(null);
    m.app.setView('statshistory');
    m.app.filter = { ...m.app.filter, areas: ['pub'] };
    m.app.showHistoryDays('updated', { since: '2026-06-01', until: '2026-06-07' });
    expect(m.app.view).toBe('list');
    expect(m.app.filter.areas).toEqual(['pub']);
    expect(m.app.filter.dates).toEqual({ updated: { from: '2026-06-01', to: '2026-06-07' } });
  });

  it('shows the tasks made on the day in the list, and the finished ones in the view Done', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [...(m.hub.capabilities ?? []), 'history', 'finished'];
    await m.app.start(null);
    m.app.setView('statshistory');
    m.app.showHistoryDays('created', { since: '2026-06-03', until: '2026-06-03' });
    expect(m.app.view).toBe('list');
    expect(m.app.filter.dates).toEqual({ created: { from: '2026-06-03', to: '2026-06-03' } });

    m.app.setView('statshistory');
    m.app.showHistoryDays('finished', { since: '2026-06-04', until: '2026-06-04' });
    expect(m.app.view).toBe('done');
    expect(m.app.finishedPrefs).toMatchObject({ preset: 'custom', from: '2026-06-04', to: '2026-06-04' });
  });

  it('leaves the page where it is when the engine has no finished tasks to show', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = (m.hub.capabilities ?? []).filter((c) => c !== 'finished');
    await m.app.start(null);
    m.app.setView('stats');
    m.app.showHistoryDays('finished', { since: '2026-06-04', until: '2026-06-04' });
    expect(m.app.view).toBe('stats');
  });
});
