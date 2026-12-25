// The milestones of the areas the filter keeps, for a picture of days (timeline, calendar): read when the view is set
// up and again when the vault or the filter changes (`tasks.milestones`). A view without the capability reads nothing.
// What was read stays while a new answer is on its way and when one fails: a mark does not flicker away.

import { untrack } from 'svelte';
import type { App } from './app.svelte';
import type { MilestoneEntry } from './contract';

/** Make it while a component is set up: its effect lives as long as the component. */
export class MilestoneFeed {
  #all = $state.raw<MilestoneEntry[]>([]);
  readonly #app: App;

  constructor(app: App) {
    this.#app = app;
    $effect(() => {
      const offered = app.capabilities !== null && app.can('milestones');
      // one area or one group is asked of the engine; several names are a choice the page makes among all of them
      const area = app.filter.areas.length > 0 ? app.finishedArea : undefined;
      // a milestone made or changed here is in no figure of the tasks: every write is a reason to ask again
      void app.writes;
      void app.snapshot?.rev;
      if (!offered || app.phase !== 'ready') return;
      const abort = new AbortController();
      void untrack(() => app.milestones(area, abort.signal)).then(
        (doc) => {
          if (!abort.signal.aborted) this.#all = doc.items;
        },
        () => undefined,
      );
      return () => abort.abort();
    });
  }

  /** The milestones the filter keeps. */
  get items(): MilestoneEntry[] {
    const app = this.#app;
    if (!(app.capabilities !== null && app.can('milestones'))) return [];
    if (app.filter.areas.length === 0 || app.finishedArea !== undefined) return this.#all;
    const kept = new Set(app.matchAreas);
    return this.#all.filter((m) => kept.has(m.area));
  }
}
