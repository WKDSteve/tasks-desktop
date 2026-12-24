// The grid chosen for the hour grid, per vault (`gridStep`): a view setting kept in the preferences of the page. Loaded
// with the calendar and the hour grid only, so the start of the page carries none of it.

import type { App } from './app.svelte';
import { DEFAULT_GRID, parseGridMemory, serializeGridMemory, type GridName } from './gridStep';
import { KeptPerVault } from './keptChoice.svelte';

const kept = new KeptPerVault<GridName>('tasks-desktop.grid', parseGridMemory, DEFAULT_GRID, serializeGridMemory);

/** The grid of the vault the hub reads: what a drag, a key and a new range snap to. */
export function calendarGrid(app: App): GridName {
  return kept.read(app);
}

/** Choose the grid of the vault the hub reads, and keep it for the next start. */
export function setCalendarGrid(app: App, grid: GridName): void {
  kept.change(app, () => grid);
}
