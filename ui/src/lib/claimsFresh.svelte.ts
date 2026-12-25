// How fresh the claims of other machines are (`tasks.claims_refresh`): when the page asks, and what it says of the answer.
// The engine asks `origin` and says when it last answered; the hub reads the vault again when the claims are others. The
// page only asks now and then while it is looked at, and lets the engine's age grow until the next answer: it judges no
// claim by it.

import type { ClaimsRefresh } from './contract';
import { ago, translate, type Lang } from './i18n';

/** Between two questions of a page that is looked at. The engine asks `origin` at most once a minute, whoever asks. */
export const CLAIMS_EVERY_MS = 3 * 60_000;
/** The same for a page that got the focus back: sooner, the answer would be the one it has. */
export const CLAIMS_FOCUS_MS = 60_000;
/** A vault that does not share its claims: it is looked at again, but seldom (each look starts an engine). */
export const CLAIMS_UNSHARED_MS = 30 * 60_000;
/** Older than this, it is said over every view, not only in the detail of a task. */
export const CLAIMS_OLD_MS = 10 * 60_000;

export interface ClaimsFreshHost {
  now(): number;
  /** Is there a hub to ask, an engine that knows the question, and somebody looking? */
  asks(): boolean;
  ask(): Promise<ClaimsRefresh>;
}

export class ClaimsFresh {
  #doc = $state.raw<{ doc: ClaimsRefresh; at: number } | null>(null);
  #now = $state(0);
  #askedAt: number | null = null;
  #asking = false;

  constructor(private readonly host: ClaimsFreshHost) {}

  /** The clock of the page, twice a minute (`focused`: the window is back): asks when it is time. */
  async beat(focused = false): Promise<void> {
    this.#now = this.host.now();
    if (this.#asking || !this.host.asks()) return;
    const every = this.#doc?.doc.shared === false ? CLAIMS_UNSHARED_MS : focused ? CLAIMS_FOCUS_MS : CLAIMS_EVERY_MS;
    if (this.#askedAt !== null && this.#now - this.#askedAt < every) return;
    this.#askedAt = this.#now;
    this.#asking = true;
    try {
      const doc = await this.host.ask();
      this.#now = this.host.now();
      this.#doc = { doc, at: this.#now };
    } catch {
      // The answer before stands, and grows old by itself.
    } finally {
      this.#asking = false;
    }
  }

  /** How long ago `origin` last answered, in milliseconds; null: it never did, or nothing is known. */
  get age(): number | null {
    const age = this.#doc?.doc.age;
    return this.#doc === null || age === undefined ? null : age * 1000 + Math.max(0, this.#now - this.#doc.at);
  }

  /** What is known is old, or nothing is known of claims that are shared. */
  get old(): boolean {
    if (!this.#doc?.doc.shared) return false;
    return this.age === null || this.age > CLAIMS_OLD_MS;
  }

  /** The sentence for the person; '' where there is nothing to say (no answer yet, a vault that shares no claims). */
  text(lang: Lang): string {
    const doc = this.#doc?.doc;
    if (!doc) return '';
    if (!doc.shared) return doc.problem === undefined ? '' : translate(lang, 'claim.fresh.problem', { why: doc.problem });
    if (this.age === null) return translate(lang, 'claim.fresh.never');
    return translate(lang, doc.reached === false ? 'claim.fresh.unreached' : 'claim.fresh.known', { age: ago(lang, this.age) });
  }
}
