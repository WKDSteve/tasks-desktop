// The engine the page asks, which can be another one from one call to the next: a big vault is read into a second engine
// beside the one in use (`VaultSession.complete`, `reloadInto`). The one taken over from is ended once it has answered
// what it was already asked; ended earlier, those questions would never be answered.

import type { WorkerClient } from 'appkit-web/lua-client';

export interface Engine {
  client: Pick<WorkerClient, 'call'>;
  /** End the engine (its worker). */
  close(): void;
}

interface Running {
  engine: Engine;
  calls: number;
  retired: boolean;
}

export class SwappableEngine {
  private current: Running;

  constructor(first: Engine) {
    this.current = { engine: first, calls: 0, retired: false };
  }

  call: WorkerClient['call'] = async (...args) => {
    const asked = this.current;
    asked.calls += 1;
    try {
      return await asked.engine.client.call(...args);
    } finally {
      asked.calls -= 1;
      if (asked.retired && asked.calls === 0) asked.engine.close();
    }
  };

  swap(next: Engine): void {
    const old = this.current;
    this.current = { engine: next, calls: 0, retired: false };
    old.retired = true;
    if (old.calls === 0) old.engine.close();
  }
}
