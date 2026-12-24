// The series the player of the time travel plays (concept D6 in the vault): fetched from the engine once per filter
// and window and kept in memory, again when something was made or finished meanwhile. The player asks it for the stand of
// each window (`standOf`), never the hub.

import type { App } from './app.svelte';
import { NO_AREA } from './areaGroups';
import { askFor } from './statsHistory';
import { DEFAULT_DAYS, MAX_DAYS, emptySeries, openOf, seriesOf, sinceOf, sumActivities, type Series } from './timeTravelData';

/**
 * `off`: the engine has no `activity` (the timeline shows no player); `idle`: nothing asked yet; `loading`, `ready`,
 * `failed` (`problem` says why; the next `load` asks again).
 */
export type SeriesState = 'off' | 'idle' | 'loading' | 'ready' | 'failed';

export class TimeTravelSeries {
  state = $state<SeriesState>('idle');
  /** The series of the last answer; kept while a new one loads, so the player can stay drawn. */
  series = $state.raw<Series | null>(null);
  problem = $state('');
  /**
   * Counted up each time a new series replaces the one before (another filter or window): the player then holds and
   * takes the new span (`followSeries`).
   */
  generation = $state(0);

  readonly #app: App;
  /** What the series in hand, or the one on its way, was asked for. */
  #key = '';
  /** The stand of the vault (`load`) the series in hand is of. */
  #stand = '';
  #vault: string | null = null;
  #abort: AbortController | null = null;
  #pending: Promise<void> = Promise.resolve();

  constructor(app: App) {
    this.#app = app;
  }

  /** Whether the engine can say what happened per day: without it there is no player (no dash as a number). */
  get available(): boolean {
    return this.#app.can('activity');
  }

  /**
   * The series of the filter of the list for the `days` days up to `until` (today): asked once per filter and window.
   * The same filter and window again ask nothing (they answer the promise of the first load); another one stops the
   * load on its way and asks anew. The filter's areas (groups resolved) are what the engine is asked; up to eight are
   * asked one by one and added up, more than that is the whole vault (`whole`).
   * `stand` is a word for what is made and finished: with another one the same series is asked again in the background.
   * The one in hand stays meanwhile (and when that fails) and the player goes on: no `generation`, the span is the same.
   */
  load(days: number = DEFAULT_DAYS, until: string = this.#app.today, stand = ''): Promise<void> {
    if (!this.available) {
      this.stop();
      this.state = 'off';
      this.series = null;
      this.#key = '';
      return Promise.resolve();
    }
    const since = sinceOf(until, Math.min(MAX_DAYS, days));
    const chosen = this.#app.matchAreas;
    const nothing = chosen.length > 0 && chosen.every((a) => a === NO_AREA);
    const ask = askFor(chosen.filter((a) => a !== NO_AREA));
    const vault = this.#app.snapshot?.vault?.id ?? null;
    const key = `${JSON.stringify(vault)}|${nothing ? NO_AREA : ask.areas.join(',')}|${since}|${until}`;
    const same = key === this.#key;
    if (same && stand === this.#stand && (this.state === 'loading' || this.state === 'ready')) return this.#pending;
    const again = same && this.state === 'ready' && !nothing;
    this.stop();
    this.#key = key;
    this.#stand = stand;
    // the days of another vault are not shown while its own are on their way
    if (vault !== this.#vault) this.series = null;
    this.#vault = vault;
    if (nothing) {
      this.#take(emptySeries(since, until));
      this.#pending = Promise.resolve();
      return this.#pending;
    }
    const abort = new AbortController();
    this.#abort = abort;
    if (!again) this.state = 'loading';
    const asked = ask.areas;
    this.#pending = Promise.all(
      asked.map((area) => this.#app.activity({ ...(area !== undefined ? { area } : {}), since, until, by: 'day' }, abort.signal)),
    )
      .then((docs) => {
        if (abort.signal.aborted) return;
        const doc = sumActivities(docs);
        const series = doc ? seriesOf(doc, openOf(asked, this.#openAreas()), ask.whole) : null;
        if (!series) throw new Error('the engine answered no days');
        if (again) this.series = series;
        else this.#take(series);
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        if (again) {
          // what is in hand stays; the next load asks again
          this.#stand = '';
          return;
        }
        this.state = 'failed';
        this.problem = error instanceof Error ? error.message : String(error);
        this.#key = '';
      })
      .finally(() => {
        if (this.#abort === abort) this.#abort = null;
      });
    return this.#pending;
  }

  /** The areas with their open tasks: the count of the list in hand, which is newer than the one the areas were read with. */
  #openAreas(): { name: string; open?: number }[] {
    const now = new Map((this.#app.snapshot?.areas ?? []).map((a) => [a.name, a.open]));
    return this.#app.hubAreas.map((a) => {
      const open = now.get(a.name) ?? a.open;
      return { name: a.name, ...(open === undefined ? {} : { open }) };
    });
  }

  /** Stop a load on its way (the view went away); the series in hand stays. */
  stop(): void {
    this.#abort?.abort();
    this.#abort = null;
    if (this.state === 'loading') {
      this.state = this.series ? 'ready' : 'idle';
      this.#key = '';
    }
  }

  #take(series: Series): void {
    this.series = series;
    this.state = 'ready';
    this.problem = '';
    this.generation += 1;
  }
}
