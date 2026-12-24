// @vitest-environment jsdom
// The choices kept per vault (the grid of the calendar, the length of the lunch break, the mark before the length) are
// read from `$derived`s of the views. The first read of a store may happen inside such a `$derived`; a state made in the
// run of the reaction that reads it is not tracked by Svelte (`current_sources`), so that reader never saw a change.
// Each store here is read first in a `$derived` and then changed: the reader must follow.
import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import { make } from './appDouble';
import { calendarGrid, setCalendarGrid } from './calendarGrid.svelte';
import { setTimeLayer, timeLayer } from './calendarTime.svelte';
import { durationMark, setDurationMark } from './durationMark.svelte';
import { lunchLength, setLunchLength } from './lunchLength.svelte';

/** What a `$derived` that reads `read` first shows, after `change`. */
function followed<T>(read: () => T, change: () => void): { before: T; after: T } {
  let seen: T | undefined;
  const stop = $effect.root(() => {
    const value = $derived(read());
    $effect(() => {
      seen = value;
    });
  });
  flushSync();
  const before = seen as T;
  change();
  flushSync();
  const after = seen as T;
  stop();
  return { before, after };
}

describe('a store kept per vault, read first in a $derived', () => {
  it('the grid of the calendar', () => {
    const m = make({ token: 't' });
    expect(followed(() => calendarGrid(m.app), () => setCalendarGrid(m.app, 'half'))).toEqual({ before: 'quarter', after: 'half' });
  });

  it('the length of the lunch break', () => {
    const m = make({ token: 't' });
    expect(followed(() => lunchLength(m.app), () => setLunchLength(m.app, 45))).toEqual({ before: 30, after: 45 });
  });

  it('the layer Time of the calendar', () => {
    const m = make({ token: 't' });
    expect(followed(() => timeLayer(m.app).shown, () => setTimeLayer(m.app, { shown: false }))).toEqual({ before: true, after: false });
  });

  it('the mark before the length', () => {
    const m = make({ token: 't' });
    expect(followed(() => durationMark(m.app).kind, () => setDurationMark(m.app, { kind: 'char', char: '⏱' }))).toEqual({ before: 'builtin', after: 'char' });
  });
});
