// How far the vault lies behind its server, as the hub said it last. A part of the state of the page of its own.

import { ApiError } from '../api';
import type { VaultSync } from '../vaultSync';

export interface VaultSyncHost {
  /** Whether this page has a hub to ask (not the web variant). */
  asks(): boolean;
  vaultSync(): Promise<VaultSync>;
}

export class VaultSyncState {
  /** What the hub said last; null: not asked yet, or it cannot say (an older hub, the web variant). */
  doc = $state.raw<VaultSync | null>(null);
  #seq = 0;

  constructor(private readonly host: VaultSyncHost) {}

  /** Read it (the stream opened, or says that there is a new look). An answer a newer read overtook is dropped. */
  async read(): Promise<void> {
    if (!this.host.asks()) return;
    const seq = ++this.#seq;
    try {
      const doc = await this.host.vaultSync();
      if (seq === this.#seq) this.doc = doc;
    } catch (error) {
      // An older hub has no such answer. Any other failure leaves what was said: the stream opens again and asks.
      if (seq === this.#seq && error instanceof ApiError && error.status === 404) this.doc = null;
    }
  }
}
