// The finished tasks of one question for a view that needs each of them (the timeline "actual", the task calendar, the
// learning statistics before their series),
// kept while the view is open. The first page is shown as soon as it is there (the newest tasks), the rest follows in
// a few larger steps. A change of the Backlog while pages are read does not begin anew: the reading comes to its end,
// what it found is shown, and then the question is asked once more. What was read whole stays until the new answer is
// whole too, so nothing is taken away and filled up again. The pages are asked one after the other, so another question
// of the page waits for one of them at most.

import { untrack } from 'svelte';
import type { FinishedQuery } from './api';
import type { App } from './app.svelte';
import { readFinished, type FinishedRead } from './finishedRead';

export type FinishedQuestion = Omit<FinishedQuery, 'offset' | 'limit'>;

/**
 * What tells that the finished tasks may be others: a write of this page, the hub's word that a Backlog changed, and
 * which tasks are open (the web variant has no such word; a task finished or opened again changes the list). Not every
 * change of an open task: that moves no finished one, and a year is many pages.
 */
function standOf(app: App): string {
  return `${app.writes}|${app.finishedTick}|${(app.snapshot?.tasks ?? []).map((x) => x.id).toSorted().join(' ')}`;
}

/** Make it while a component is set up: its effects live as long as the component. */
export class FinishedFeed {
  /** What was read; while the first reading of a question runs, the newest part of it. */
  read = $state.raw<FinishedRead | null>(null);
  /** Not one page of the question could be read. */
  failed = $state(false);
  /** Pages are being read. */
  loading = $state(false);
  readonly #app: App;
  #key: string | null = null;
  /** The question was answered once: a new reading replaces it only when it is whole. */
  #held = false;
  #again = false;
  #abort: AbortController | null = null;

  /** `question`: what is asked, null for nothing; read as a derived value is. */
  constructor(app: App, question: () => FinishedQuestion | null) {
    this.#app = app;
    const key = $derived(JSON.stringify(question()));
    const stand = $derived(standOf(app));
    $effect(() => {
      void stand;
      const asked = JSON.parse(key) as FinishedQuestion | null;
      untrack(() => this.#ask(key, asked));
    });
    // A list that is not whole (a page failed) is tried again with the next change of the vault, whatever it is.
    $effect(() => {
      void app.snapshot?.rev;
      const asked = JSON.parse(key) as FinishedQuestion | null;
      untrack(() => {
        if (asked !== null && key === this.#key && !this.#abort && !this.#held) this.#start(asked);
      });
    });
    $effect(() => () => this.#abort?.abort());
  }

  #ask(key: string, question: FinishedQuestion | null): void {
    if (question === null) {
      this.#abort?.abort();
      this.#abort = null;
      this.#key = null;
      this.read = null;
      this.failed = false;
      this.loading = false;
      return;
    }
    if (key === this.#key) {
      if (this.#abort) this.#again = true;
      else this.#start(question);
      return;
    }
    this.#abort?.abort();
    this.#key = key;
    this.#held = false;
    this.failed = false;
    this.#start(question);
  }

  #start(question: FinishedQuestion): void {
    const abort = new AbortController();
    this.#abort = abort;
    this.#again = false;
    this.loading = true;
    const show = this.#held ? undefined : (part: FinishedRead): void => void (this.read = part);
    void readFinished((q, signal) => this.#app.finished(q, signal), question, abort.signal, undefined, show).then((got) => {
      if (abort.signal.aborted) return;
      this.#abort = null;
      // a new reading that broke off takes nothing away from one that was whole
      if (!this.#held || got?.complete) this.read = got;
      this.#held = this.read?.complete === true;
      this.failed = this.read === null;
      if (this.#again) this.#start(question);
      else this.loading = false;
    });
  }
}
