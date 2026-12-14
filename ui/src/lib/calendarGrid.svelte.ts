// The grid chosen for the hour grid, per vault (`gridStep`): a view setting kept in the preferences of the page, read
// once for each app. Loaded with the calendar and the hour grid only, so the start of the page carries none of it.

import type { App } from './app.svelte';
import { DEFAULT_GRID, parseGridMemory, serializeGridMemory, type GridName } from './gridStep';
import { vaultKey } from './lists';

const KEY = 'tasks-desktop.grid';

/** The memory of each app (the tests make many); a new Map on every change, so a reader sees it. */
const kept = new WeakMap<App, { memory: Map<string, GridName> }>();

function boxOf(app: App): { memory: Map<string, GridName> } {
  const known = kept.get(app);
  if (known) return known;
  let text: string | null = null;
  try {
    text = app.env.prefs.getItem(KEY);
  } catch {
    // storage that cannot be read: the default
  }
  const box = $state({ memory: parseGridMemory(text) });
  kept.set(app, box);
  return box;
}

/** The grid of the vault the hub reads: what a drag, a key and a new range snap to. */
export function calendarGrid(app: App): GridName {
  return boxOf(app).memory.get(vaultKey(app.vaultList?.active)) ?? DEFAULT_GRID;
}

/** Choose the grid of the vault the hub reads, and keep it for the next start. */
export function setCalendarGrid(app: App, grid: GridName): void {
  const box = boxOf(app);
  const next = new Map(box.memory);
  next.set(vaultKey(app.vaultList?.active), grid);
  box.memory = next;
  try {
    app.env.prefs.setItem(KEY, serializeGridMemory(next));
  } catch {
    // storage that cannot be written: the choice holds for this page
  }
}
