// The length of the lunch break of Worktime, per vault (Stefan's choice of 2026-12-14: minutes typed in, 30 until then),
// kept in the preferences of the page like the grid (`calendarGrid.svelte.ts`). Loaded with Worktime only.

import type { App } from './app.svelte';
import { vaultKey } from './lists';
import { LUNCH_MAX, LUNCH_MIN, LUNCH_MINUTES } from './timeEnd';

const KEY = 'tasks-desktop.lunch';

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

/** The memory of each app (the tests make many), a plain object. */
const kept = new WeakMap<App, { memory: Map<string, number> }>();

// What a reader depends on, made once with the module. Not a `$state` per app made on the first read: that read is often
// in a `$derived` of a view, and Svelte does not track a state made in the run of the reaction that reads it
// (`current_sources`), so that reader never saw a change (lib/prefsReactive.dom.svelte.test.ts).
const seen = $state({ changes: 0 });

function boxOf(app: App): { memory: Map<string, number> } {
  const known = kept.get(app);
  if (known) return known;
  let text: string | null = null;
  try {
    text = app.env.prefs.getItem(KEY);
  } catch {
    // storage that cannot be read: the default
  }
  const box = { memory: parseLunchMemory(text) };
  kept.set(app, box);
  return box;
}

/** The length of a lunch break in the vault the hub reads, in minutes. */
export function lunchLength(app: App): number {
  void seen.changes;
  return boxOf(app).memory.get(vaultKey(app.vaultList?.active)) ?? LUNCH_MINUTES;
}

/** Choose the length for the vault the hub reads, and keep it for the next start; a length out of bounds is refused. */
export function setLunchLength(app: App, minutes: number): void {
  if (!isLength(minutes)) return;
  const box = boxOf(app);
  const next = new Map(box.memory);
  next.set(vaultKey(app.vaultList?.active), minutes);
  box.memory = next;
  seen.changes += 1;
  try {
    app.env.prefs.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // storage that cannot be written: the choice holds for this page
  }
}
