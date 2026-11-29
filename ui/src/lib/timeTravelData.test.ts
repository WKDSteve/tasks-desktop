import { describe, expect, it } from 'vitest';
import { activityOf, activityRow } from './appDouble';
import { createPlayer, play, windowAt } from './timeTravel';
import { emptySeries, followSeries, openOf, seriesOf, sinceOf, standOf, sumActivities } from './timeTravelData';

const doc = (area: string | undefined, rows: [number, number][]) =>
  activityOf(
    { ...(area !== undefined ? { area } : {}), since: '2026-01-01', until: `2026-01-0${rows.length}`, by: 'day' },
    rows.map(([c, f], i) => activityRow(`2026-01-0${i + 1}`, c, f)),
  );

describe('sumActivities', () => {
  it('adds the rows of the same day; one document is itself, none is null', () => {
    expect(sumActivities([])).toBeNull();
    const a = doc('a', [
      [1, 0],
      [2, 1],
    ]);
    expect(sumActivities([a])).toBe(a);
    const sum = sumActivities([
      a,
      doc('b', [
        [0, 3],
        [1, 1],
      ]),
    ]);
    expect(sum?.rows.map((r) => [r.created, r.finished, r.balance])).toEqual([
      [1, 3, 2],
      [3, 2, -1],
    ]);
    expect(sum?.total.created).toBe(4);
    expect(sum?.area).toBeUndefined();
  });
});

describe('seriesOf', () => {
  it("walks back from today's open tasks by the engine's created and finished", () => {
    // day 1: +2 created, day 2: 1 finished, day 3: 1 created 2 finished; 10 open at the end of day 3
    const s = seriesOf(
      doc(undefined, [
        [2, 0],
        [0, 1],
        [1, 2],
      ]),
      10,
    );
    expect(s?.days.map((d) => d.open)).toEqual([12, 11, 10]);
    expect(s?.days.map((d) => d.day)).toEqual(['2026-01-01', '2026-01-02', '2026-01-03']);
  });

  it('says no open tasks when the count is not known, and takes no series by week', () => {
    expect(seriesOf(doc(undefined, [[1, 0]]), null)?.days[0]?.open).toBeNull();
    expect(seriesOf({ ...doc(undefined, [[1, 0]]), by: 'week' }, 3)).toBeNull();
  });
});

describe('standOf', () => {
  const s = seriesOf(
    doc(undefined, [
      [2, 0],
      [0, 1],
      [1, 2],
      [3, 0],
    ]),
    5,
  )!;

  it('adds the days of a window of the player and takes the open tasks at its end', () => {
    const w = windowAt(2, 2); // days 1..2
    expect(standOf(s, w.from, w.to)).toEqual({ from: '2026-01-02', to: '2026-01-03', created: 1, finished: 3, balance: 2, open: 2 });
    expect(standOf(s, 0, 0)).toEqual({ from: '2026-01-01', to: '2026-01-01', created: 2, finished: 0, balance: -2, open: 4 });
  });

  it('cuts a window to the series and takes a fraction for its day', () => {
    expect(standOf(s, -5, 99)?.created).toBe(6);
    expect(standOf(s, 1.7, 1.2)?.to).toBe('2026-01-02');
    expect(standOf({ ...s, days: [] }, 0, 1)).toBeNull();
  });
});

describe('followSeries', () => {
  it('holds a playing player and takes the span of the new series', () => {
    const p = play(createPlayer({ span: 10, pos: 4 }));
    expect(p.playing).toBe(true);
    const next = followSeries(p, emptySeries('2026-01-01', '2026-01-03'));
    expect(next.playing).toBe(false);
    expect(next.span).toBe(2);
    expect(next.pos).toBe(2);
  });
});

describe('the window and the open tasks', () => {
  it('counts the first day of a window of n days ending today', () => {
    expect(sinceOf('2026-03-01', 1)).toBe('2026-03-01');
    expect(sinceOf('2026-03-01', 120)).toBe('2025-11-02');
  });

  it('adds the open tasks of the areas asked, all for the whole vault, null for one not known', () => {
    const areas = [
      { name: 'a', open: 3 },
      { name: 'b', open: 4 },
    ];
    expect(openOf([undefined], areas)).toBe(7);
    expect(openOf(['b'], areas)).toBe(4);
    expect(openOf(['a', 'c'], areas)).toBeNull();
    expect(openOf([undefined], [{ name: 'a' }])).toBeNull();
    expect(openOf([undefined], [])).toBeNull();
  });

  it('an empty series is zero on every day', () => {
    const e = emptySeries('2026-01-30', '2026-02-02');
    expect(e.days.map((d) => d.day)).toEqual(['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']);
    expect(e.days.every((d) => d.open === 0 && d.created === 0)).toBe(true);
  });
});
