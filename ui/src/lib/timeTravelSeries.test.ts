// The series of the time travel is asked once per filter and window (concept D6): the questions to the hub are
// counted, as in DailyTileQueries.dom.test.ts. A window of the player is read from memory, never from the hub.
import { afterEach, describe, expect, it } from 'vitest';
import { make } from './appDouble';
import { createPlayer, play, step, tick, windowAt } from './timeTravel';
import { followSeries, standOf } from './timeTravelData';
import { TimeTravelSeries } from './timeTravelSeries.svelte';

let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  made?.app.stop();
  made = undefined;
});

async function ready(capabilities: string[] | null = ['activity']) {
  const m = make({ token: 't', now: new Date('2026-03-10T10:00:00').getTime() });
  made = m;
  m.hub.capabilities = capabilities;
  m.hub.areaList = [
    { name: 'pub', data_class: 'public', open: 50 },
    { name: 'lib', data_class: 'public', open: 20 },
  ];
  await m.app.start(null);
  m.app.hubAreas = m.hub.areaList;
  return m;
}

describe('TimeTravelSeries', () => {
  it('asks once per filter and window; playing and stepping through it ask nothing', async () => {
    const m = await ready();
    const s = new TimeTravelSeries(m.app);
    await Promise.all([s.load(30, '2026-03-10'), s.load(30, '2026-03-10')]);
    await s.load(30, '2026-03-10');
    expect(m.hub.activityCalls).toEqual([{ since: '2026-02-09', until: '2026-03-10', by: 'day' }]);
    expect(s.state).toBe('ready');
    expect(s.series?.days).toHaveLength(30);
    // the whole vault: 70 open today; the double creates one task each day and finishes none
    expect(s.series?.days.at(-1)?.open).toBe(70);
    expect(s.series?.days[0]?.open).toBe(70 - 29);

    let p = play(createPlayer({ span: s.series!.days.length - 1, pos: 0, mode: 'steps' }));
    for (let i = 0; i < 200; i += 1) {
      p = tick(p, 50);
      const w = windowAt(p.pos, p.width);
      expect(standOf(s.series!, w.from, w.to)).not.toBeNull();
    }
    p = step(p, -3);
    const back = windowAt(p.pos, p.width);
    expect(standOf(s.series!, back.from, back.to)).not.toBeNull();
    expect(m.hub.activityCalls).toHaveLength(1);
  });

  it('asks again when the filter changes, one question per area, and the player holds', async () => {
    const m = await ready();
    const s = new TimeTravelSeries(m.app);
    await s.load(10, '2026-03-10');
    const before = s.generation;
    let p = play(createPlayer({ span: 9 }));

    m.app.filter = { ...m.app.filter, areas: ['pub', 'lib'] };
    await s.load(10, '2026-03-10');
    expect(m.hub.activityCalls.slice(1).map((q) => q.area)).toEqual(['lib', 'pub']);
    expect(s.generation).toBe(before + 1);
    p = followSeries(p, s.series!);
    expect(p.playing).toBe(false);
    // two areas, one created each day in each: the rows add up; 70 open today
    expect(s.series?.days.at(-1)).toEqual({ day: '2026-03-10', created: 2, finished: 0, open: 70 });

    // the same filter again asks nothing; another window asks
    await s.load(10, '2026-03-10');
    expect(m.hub.activityCalls).toHaveLength(3);
    await s.load(20, '2026-03-10');
    expect(m.hub.activityCalls).toHaveLength(5);
  });

  it('a filter of many areas asks for the whole vault once and says so', async () => {
    const m = await ready();
    const s = new TimeTravelSeries(m.app);
    m.app.filter = { ...m.app.filter, areas: Array.from({ length: 9 }, (_, i) => `a${i}`) };
    await s.load(5, '2026-03-10');
    expect(m.hub.activityCalls).toEqual([{ since: '2026-03-06', until: '2026-03-10', by: 'day' }]);
    expect(s.series?.whole).toBe(true);
  });

  it('a newer filter stops the question on its way; its answer is never taken', async () => {
    const m = await ready();
    const s = new TimeTravelSeries(m.app);
    let release = () => {};
    m.hub.activityHold = new Promise((r) => (release = r));
    const first = s.load(5, '2026-03-10');
    expect(s.state).toBe('loading');
    m.app.filter = { ...m.app.filter, areas: ['lib'] };
    const second = s.load(5, '2026-03-10');
    release();
    await Promise.all([first, second]);
    expect(s.generation).toBe(1);
    expect(s.series?.days.at(-1)?.open).toBe(20);
  });

  it('without the capability there is no series and nothing is asked', async () => {
    const m = await ready(['finished']);
    const s = new TimeTravelSeries(m.app);
    expect(s.available).toBe(false);
    await s.load();
    expect(s.state).toBe('off');
    expect(s.series).toBeNull();
    expect(m.hub.activityCalls).toHaveLength(0);
  });

  it('a refusal of the engine is said, and the next load asks again', async () => {
    const m = await ready();
    const s = new TimeTravelSeries(m.app);
    m.hub.activityFail = true;
    await s.load(5, '2026-03-10');
    expect(s.state).toBe('failed');
    expect(s.problem).not.toBe('');
    m.hub.activityFail = false;
    await s.load(5, '2026-03-10');
    expect(s.state).toBe('ready');
    expect(m.hub.activityCalls).toHaveLength(2);
  });

  it('another stand asks the same days again, without a hold; a failure keeps those in hand', async () => {
    const m = await ready();
    const s = new TimeTravelSeries(m.app);
    await s.load(5, '2026-03-10', 'a');
    await s.load(5, '2026-03-10', 'a');
    expect(m.hub.activityCalls).toHaveLength(1);
    const { generation } = s;
    // the count of the list in hand counts, not the one the areas were read with
    m.app.snapshot = { ...m.app.snapshot!, areas: [{ name: 'pub', open: 49 }] as never };
    const again = s.load(5, '2026-03-10', 'b');
    expect(s.state).toBe('ready');
    await again;
    expect(m.hub.activityCalls).toHaveLength(2);
    expect(s.series?.days.at(-1)?.open).toBe(69);
    expect(s.generation).toBe(generation);

    m.hub.activityFail = true;
    await s.load(5, '2026-03-10', 'c');
    expect(s.state).toBe('ready');
    expect(s.series?.days.at(-1)?.open).toBe(69);
    m.hub.activityFail = false;
    await s.load(5, '2026-03-10', 'c');
    expect(m.hub.activityCalls).toHaveLength(4);
  });

  it('of another vault is another series: that of the vault before is gone at once', async () => {
    const m = await ready();
    const s = new TimeTravelSeries(m.app);
    await s.load(5, '2026-03-10');
    const { generation } = s;
    m.app.snapshot = { ...m.app.snapshot!, vault: { id: 'another' } };
    const load = s.load(5, '2026-03-10');
    expect(s.series).toBeNull();
    await load;
    expect(m.hub.activityCalls).toHaveLength(2);
    expect(s.generation).toBe(generation + 1);
  });

  it('open tasks that are not known leave the open count out, not a guess', async () => {
    const m = await ready();
    m.app.hubAreas = [{ name: 'pub', data_class: 'public' }];
    const s = new TimeTravelSeries(m.app);
    await s.load(3, '2026-03-10');
    expect(s.series?.days.map((d) => d.open)).toEqual([null, null, null]);
  });
});
