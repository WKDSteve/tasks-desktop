// @vitest-environment jsdom
// The choices kept in the preferences of the page, with two pages of one browser: two apps on one storage, and the event
// `storage` the browser gives the other page. Each store starts a change from what is kept now and follows the other page.
import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import type { App } from './app.svelte';
import { make } from './appDouble';
import { calendarGrid, setCalendarGrid } from './calendarGrid.svelte';
import { setTimeLayer, timeLayer } from './calendarTime.svelte';
import { durationMark, setDurationMark } from './durationMark.svelte';
import { foreignOf } from './foreignCalendars.svelte';
import { MAX_LISTS } from './lists';
import { lunchLength, setLunchLength } from './lunchLength.svelte';

/** What the browser tells the other pages after a write; `null` for a storage that was cleared. */
const told = (key: string | null): void => {
  window.dispatchEvent(new StorageEvent('storage', { key }));
};
const two = (): { prefs: Map<string, string>; a: App; b: App } => {
  const prefs = new Map<string, string>();
  return { prefs, a: make({ token: 't', prefs }).app, b: make({ token: 't', prefs }).app };
};

const CHAR = { kind: 'char', char: '⏱' } as const;
const PER_VAULT: [string, string, unknown, (app: App) => unknown, (app: App) => void, unknown][] = [
  ['the grid of the calendar', 'tasks-desktop.grid', 'hour', calendarGrid, (app) => setCalendarGrid(app, 'half'), 'half'],
  ['the length of the lunch break', 'tasks-desktop.lunch', 60, lunchLength, (app) => setLunchLength(app, 45), 45],
  ['the mark before the length', 'tasks-desktop.duration-mark', { kind: 'char', char: 'h' }, durationMark, (app) => setDurationMark(app, CHAR), CHAR],
  [
    'the layer Time',
    'tasks-desktop.calendar-time',
    { on: true, shown: false, type: 'work' },
    timeLayer,
    (app) => setTimeLayer(app, { shown: false }),
    { on: true, shown: false, type: '' },
  ],
];

describe.each(PER_VAULT)('%s, with two pages', (_, key, ofOther, read, choose, chosen) => {
  it('the choice of one page shows in the other', () => {
    const { a, b } = two();
    let seen: unknown;
    const stop = $effect.root(() => {
      const value = $derived(read(b));
      $effect(() => {
        seen = value;
      });
    });
    flushSync();
    expect(seen).not.toEqual(chosen);
    choose(a);
    told(key);
    flushSync();
    expect(seen).toEqual(chosen);
    // cleared by another page: as at first
    a.env.prefs.setItem(key, '');
    told(null);
    flushSync();
    expect(seen).not.toEqual(chosen);
    stop();
  });

  it('a choice keeps what another page kept for another vault since, and drops only what is damaged', () => {
    const { prefs, a } = two();
    read(a);
    prefs.set(key, JSON.stringify([['work', ofOther], ['broken', { kind: 7 }], 'x']));
    choose(a);
    expect(JSON.parse(prefs.get(key)!)).toEqual([
      ['work', ofOther],
      ['', chosen],
    ]);
  });
});

describe('a choice of several parts, with two pages', () => {
  it('the layer Time: the type of one page and the switch of the other', () => {
    const { a, b } = two();
    timeLayer(b);
    setTimeLayer(a, { type: 'break' });
    setTimeLayer(b, { shown: false });
    expect(timeLayer(b)).toEqual({ on: true, shown: false, type: 'break' });
  });

  it('the hidden calendars of other programs: each page hides its own, both stay hidden', () => {
    const { a, b } = two();
    const [first, second] = [foreignOf(a), foreignOf(b)];
    expect([...second.hidden]).toEqual([]);
    first.show('one', false);
    second.show('two', false);
    told('tasks-desktop.calendars-hidden');
    expect([...first.hidden].toSorted()).toEqual(['one', 'two']);
    second.show('one', true);
    told('tasks-desktop.calendars-hidden');
    expect([...first.hidden]).toEqual(['two']);
  });
});

describe('the saved filters, with two pages', () => {
  const names = (app: App): string[] => app.lists.map((l) => l.name);

  it('each page saves and deletes its own, and both show them', async () => {
    const prefs = new Map<string, string>();
    const [a, b] = [make({ token: 't', prefs }).app, make({ token: 't', prefs }).app];
    await a.start(null);
    await b.start(null);
    expect(names(b)).toEqual([]);
    expect(a.saveList('One')).toBe('saved');
    // before the event is there
    expect(b.saveList('Two')).toBe('saved');
    told('tasks-desktop.lists');
    expect(names(a)).toEqual(['One', 'Two']);
    prefs.set('tasks-desktop.lists', JSON.stringify({ ...JSON.parse(prefs.get('tasks-desktop.lists')!), work: [{ name: 'Theirs', filter: '', sort: 'default' }] }));
    a.deleteList('One');
    told('tasks-desktop.lists');
    expect(names(b)).toEqual(['Two']);
    expect(Object.keys(JSON.parse(prefs.get('tasks-desktop.lists')!)).toSorted()).toEqual(['main', 'work']);
    a.stop();
    b.stop();
  });

  it('says "full" by what is kept now, and then takes nothing away', async () => {
    const prefs = new Map<string, string>();
    const { app } = make({ token: 't', prefs });
    await app.start(null);
    expect(names(app)).toEqual([]);
    const many = Array.from({ length: MAX_LISTS }, (_, i) => ({ name: `L${i}`, filter: '', sort: 'default' }));
    prefs.set('tasks-desktop.lists', JSON.stringify({ main: many }));
    expect(app.saveList('One more')).toBe('full');
    expect(names(app)).toHaveLength(MAX_LISTS);
    app.stop();
  });
});

describe('a storage that cannot be written', () => {
  it('the choices hold for this page, upon what another page keeps, and are kept once it can', () => {
    const { prefs, a } = two();
    const write = a.env.prefs.setItem;
    a.env.prefs.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    setTimeLayer(a, { type: 'break' });
    prefs.set('tasks-desktop.calendar-time', JSON.stringify([['work', { on: false, shown: true, type: '' }]]));
    told('tasks-desktop.calendar-time');
    expect(timeLayer(a).type).toBe('break');
    a.env.prefs.setItem = write;
    setTimeLayer(a, { shown: false });
    expect(JSON.parse(prefs.get('tasks-desktop.calendar-time')!)).toEqual([
      ['work', { on: false, shown: true, type: '' }],
      ['', { on: true, shown: false, type: 'break' }],
    ]);
  });
});
