// @vitest-environment jsdom
// A reload that begins just as the page writes the filter into the address may open the address of before: the page
// leaves a note for it, although nothing waits any more when it goes.
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { make } from './appDouble';
import { freshFilter } from './filter';
import { FILTER_SETTLE_MS } from './history';
import { takeLateAddress } from './lateAddress';
import { trackHistory } from './trackHistory.svelte';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('a filter written into the address just before a reload is there after it', () => {
  const { app } = make();
  const stop = trackHistory(app, window);
  flushSync();
  const before = window.location.hash;
  app.filter = { ...freshFilter(), query: 'board' };
  flushSync();
  vi.advanceTimersByTime(FILTER_SETTLE_MS);
  const written = window.location.hash;
  expect(written).not.toBe(before);

  window.dispatchEvent(new Event('pagehide'));
  stop();
  window.history.replaceState(null, '', `/${before}`);
  takeLateAddress(window, true);
  expect(window.location.hash).toBe(written);
});
