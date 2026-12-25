// A milestone that is reached is congratulated on once: not again after a reload, and in one of the open pages only. What
// was reached at the last look is kept in this browser, per vault; what is reached now and was not then is new. The look
// and the keeping are one step for all pages of this browser (`navigator.locks`): the second page finds the milestone
// known. Whether a milestone is reached is the engine's word (`tasks.milestones`), never judged here.

import type { App } from './app.svelte';
import type { MilestoneEntry, Milestones } from './contract';
import { KeptChoice } from './keptChoice.svelte';

/** What was reached at the last look at a vault: the ids with their days. */
type Known = ReadonlyMap<string, string>;

const LOCK = 'tasks-desktop.milestones-reached';
/** A hub that does not answer must not hold the other pages back. */
const LOOK_MS = 15_000;

/** Read what was kept; damaged parts go. */
export function parseKnown(text: string | null): Map<string, Known> {
  const out = new Map<string, Known>();
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    return out;
  }
  if (!Array.isArray(raw)) return out;
  for (const part of raw as unknown[]) {
    if (!Array.isArray(part) || typeof part[0] !== 'string' || !Array.isArray(part[1])) continue;
    const pairs = (part[1] as unknown[]).filter((p): p is [string, string] => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string');
    out.set(part[0], new Map(pairs));
  }
  return out;
}

const known = new KeptChoice<Map<string, Known>>(LOCK, parseKnown, (all) => JSON.stringify([...all].map(([vault, ids]) => [vault, [...ids]])));
const cheer = new KeptChoice<boolean>('tasks-desktop.milestone-cheer', (text) => text !== 'off', (on) => (on ? 'on' : 'off'));

/** Whether a milestone that is reached is congratulated on (the default: yes). */
export function cheerOn(app: App): boolean {
  return cheer.read(app);
}

/** Switch it. Switched off, nothing is looked at any more; what is reached meanwhile is not made up for later. */
export function setCheer(app: App, on: boolean): void {
  if (!on) known.change(app, () => new Map());
  cheer.change(app, () => on);
}

/** The milestones that are reached and were not at the last look; none at the first look at a vault. */
export function newlyReached(before: Known | undefined, items: readonly MilestoneEntry[]): MilestoneEntry[] {
  if (before === undefined) return [];
  return reachedOf(items).filter((m) => before.get(m.id) !== (m.reached ?? ''));
}

const reachedOf = (items: readonly MilestoneEntry[]): MilestoneEntry[] => items.filter((m) => m.status === 'done');

/** The vault as the engine names it in its answer: never the one of another list that is still on its way. */
const vaultOf = (doc: Pick<Milestones, 'vault'>): string => (doc as { vault?: { id?: string } }).vault?.id ?? '';

/** One look after another, over all pages of this browser; a browser without locks looks at once. */
function alone<T>(run: () => Promise<T>): Promise<T> {
  // the name may be there with nothing behind it
  const locks = globalThis.navigator?.locks as LockManager | undefined;
  return locks ? locks.request(LOCK, run) : run();
}

/**
 * Look at the milestones of the vault, all areas, and keep what is reached: the new ones, or none. The hub is asked
 * while the lock is held, so that no older answer is kept over a newer one.
 */
export async function lookForReached(app: App, signal: AbortSignal): Promise<MilestoneEntry[]> {
  return alone(async () => {
    if (signal.aborted || !cheerOn(app)) return [];
    const own = new AbortController();
    const stop = (): void => own.abort();
    signal.addEventListener('abort', stop);
    const timer = setTimeout(stop, LOOK_MS);
    try {
      const doc = await app.milestones(undefined, own.signal);
      // a page that has moved on does not take the news from the look that follows
      if (own.signal.aborted || !cheerOn(app)) return [];
      const vault = vaultOf(doc);
      const now: Known = new Map(reachedOf(doc.items).map((m) => [m.id, m.reached ?? '']));
      let fresh: MilestoneEntry[] | undefined;
      known.change(app, (all) => {
        fresh ??= newlyReached(all.get(vault), doc.items);
        return new Map(all).set(vault, now);
      });
      return fresh ?? [];
    } catch {
      // no answer: the next look finds it
      return [];
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  });
}
