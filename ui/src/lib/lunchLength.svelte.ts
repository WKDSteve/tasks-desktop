// The length of the lunch break of Worktime, per vault (Stefan's choice of 2026-12-14: minutes typed in, 30 until then),
// kept in the preferences of the page like the grid (`calendarGrid.svelte.ts`). Loaded with Worktime only.

import type { App } from './app.svelte';
import { KeptPerVault } from './keptChoice.svelte';
import { LUNCH_MAX, LUNCH_MIN, LUNCH_MINUTES } from './timeEnd';

const isLength = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= LUNCH_MIN && (x as number) <= LUNCH_MAX;

/** The length of each vault, read back (a list of `[vault, minutes]`); damaged pairs go, the rest stays. */
export function parseLunchMemory(text: string | null): Map<string, number> {
  const out = new Map<string, number>();
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    return out;
  }
  if (!Array.isArray(raw)) return out;
  for (const pair of raw) {
    if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && isLength(pair[1])) out.set(pair[0], pair[1]);
  }
  return out;
}

const kept = new KeptPerVault<number>('tasks-desktop.lunch', parseLunchMemory, LUNCH_MINUTES);

/** The length of a lunch break in the vault the hub reads, in minutes. */
export function lunchLength(app: App): number {
  return kept.read(app);
}

/** Choose the length for the vault the hub reads, and keep it for the next start; a length out of bounds is refused. */
export function setLunchLength(app: App, minutes: number): void {
  if (isLength(minutes)) kept.change(app, () => minutes);
}
