// The layer "Time" of the calendar, per vault: whether the calendar has it at all (Options), whether it is shown (the
// switch of its bar) and the type its filter asks for. How the page looks, nothing of the vault: kept in the preferences
// of the page like the length of the lunch break (`lunchLength.svelte.ts`). Loaded with the calendar and the options.

import type { App } from './app.svelte';
import { vaultKey } from './lists';

const KEY = 'tasks-desktop.calendar-time';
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

/** The memory of each app (the tests make many), a plain object. */
const kept = new WeakMap<App, { memory: Map<string, TimeLayer> }>();

// What a reader depends on, made once with the module: see lunchLength.svelte.ts (a state made on the first read is not
// tracked by the reaction that reads it).
const seen = $state({ changes: 0 });

function boxOf(app: App): { memory: Map<string, TimeLayer> } {
  const known = kept.get(app);
  if (known) return known;
  let text: string | null = null;
  try {
    text = app.env.prefs.getItem(KEY);
  } catch {
    // storage that cannot be read: the default
  }
  const box = { memory: parseTimeLayers(text) };
  kept.set(app, box);
  return box;
}

/** The layer in the vault the hub reads. */
export function timeLayer(app: App): TimeLayer {
  void seen.changes;
  return boxOf(app).memory.get(vaultKey(app.vaultList?.active)) ?? FIRST;
}

/** Change the layer of the vault the hub reads, and keep it for the next start. */
export function setTimeLayer(app: App, change: Partial<TimeLayer>): void {
  const box = boxOf(app);
  const next = new Map(box.memory);
  next.set(vaultKey(app.vaultList?.active), { ...timeLayer(app), ...change });
  box.memory = next;
  seen.changes += 1;
  try {
    app.env.prefs.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // storage that cannot be written: the choice holds for this page
  }
}
