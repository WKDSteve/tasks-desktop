// The layer "Time" of the calendar, per vault: whether the calendar has it at all (Options), whether it is shown (the
// switch of its bar) and the type its filter asks for. How the page looks, nothing of the vault: kept in the preferences
// of the page like the length of the lunch break (`lunchLength.svelte.ts`). Loaded with the calendar and the options.

import type { App } from './app.svelte';
import { KeptPerVault } from './keptChoice.svelte';

/** No name of a type is longer; what is, was not written here. */
const TYPE_MAX = 100;

export interface TimeLayer {
  /** The calendar has the layer; off, its bar goes too and the entries are not read for it. */
  on: boolean;
  /** The switch of its bar. */
  shown: boolean;
  /** The type its filter asks for, '' for all. */
  type: string;
}

const FIRST: TimeLayer = { on: true, shown: true, type: '' };

/** The layer of each vault, read back (a list of `[vault, layer]`); damaged pairs go, the rest stays. */
export function parseTimeLayers(text: string | null): Map<string, TimeLayer> {
  const out = new Map<string, TimeLayer>();
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    return out;
  }
  if (!Array.isArray(raw)) return out;
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') continue;
    const layer = pair[1] as Partial<TimeLayer> | null;
    if (typeof layer?.on !== 'boolean' || typeof layer.shown !== 'boolean') continue;
    if (typeof layer.type !== 'string' || layer.type.length > TYPE_MAX) continue;
    out.set(pair[0], { on: layer.on, shown: layer.shown, type: layer.type });
  }
  return out;
}

const kept = new KeptPerVault<TimeLayer>('tasks-desktop.calendar-time', parseTimeLayers, FIRST);

/** The layer in the vault the hub reads. */
export function timeLayer(app: App): TimeLayer {
  return kept.read(app);
}

/** Change the layer of the vault the hub reads, and keep it for the next start. */
export function setTimeLayer(app: App, change: Partial<TimeLayer>): void {
  kept.change(app, (layer) => ({ ...layer, ...change }));
}
