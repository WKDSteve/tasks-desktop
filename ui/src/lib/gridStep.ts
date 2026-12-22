// What the hour grid of the calendar and of the day plan is cut into (Stefan's wish of 2026-12-14): the step a drag, a
// key and a new range snap to, and the lines drawn; one choice per vault, kept in the preferences of the page. Pure; the
// choice itself is kept by `calendarGrid.svelte.ts`. Neither is in the start of the page: only the calendar and the hour
// grid load them.

/** The grids to choose from, finest first; `quarter` is the one of before. */
export const GRIDS = ['minute', 'quarter', 'half', 'hour', 'day'] as const;
export type GridName = (typeof GRIDS)[number];
export const DEFAULT_GRID: GridName = 'quarter';

/** The minutes a drag, a key and a new range snap to; null for `day`: the time stays, only the day changes. */
export function stepOf(grid: GridName): number | null {
  return grid === 'minute' ? 1 : grid === 'quarter' ? 15 : grid === 'half' ? 30 : grid === 'hour' ? 60 : null;
}

/**
 * The height of an hour in pixels: the grid zooms with its step (Stefan's choice of 2026-12-14, one setting). A minute
 * is 3.2 px in the grid of a minute; the quarter hour keeps the 48 px of before; whole days fit on one screen.
 */
export function pxPerHour(grid: GridName): number {
  return grid === 'minute' ? 192 : grid === 'quarter' ? 48 : grid === 'half' ? 40 : grid === 'hour' ? 32 : 24;
}

/** The shortest height a block is drawn with: one line of text, whatever the zoom. */
export const MIN_DRAWN_PX = 20;

/** The minutes `MIN_DRAWN_PX` stands for in a grid: what the layout puts side by side by (`drawnEnd`). */
export const minDrawnMinutes = (grid: GridName): number => (MIN_DRAWN_PX * 60) / pxPerHour(grid);

/** The least height of the line of an open entry: that of any button of the page (the size of a target, basic rules). */
export const OPEN_LINE_PX = 24;

/** The minutes the line of an open entry stands for: one step of the grid, but at least `OPEN_LINE_PX`. */
export const openLineMinutes = (grid: GridName): number => Math.max((OPEN_LINE_PX * 60) / pxPerHour(grid), stepOf(grid) ?? 0);

/** The minutes between two lines of the grid: the step, but at least a quarter hour (a line a minute is no line). */
export function lineOf(grid: GridName): number {
  const step = stepOf(grid);
  return step === null ? 60 : Math.max(15, step);
}

const isGrid = (x: unknown): x is GridName => typeof x === 'string' && (GRIDS as readonly string[]).includes(x);

/** The grid of each vault, read back (a list of `[vault, grid]`); damaged pairs go, the rest stays. */
export function parseGridMemory(text: string | null): Map<string, GridName> {
  const out = new Map<string, GridName>();
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    return out;
  }
  if (!Array.isArray(raw)) return out;
  for (const pair of raw) {
    if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && isGrid(pair[1])) out.set(pair[0], pair[1]);
  }
  return out;
}

export const serializeGridMemory = (memory: ReadonlyMap<string, GridName>): string => JSON.stringify([...memory]);
