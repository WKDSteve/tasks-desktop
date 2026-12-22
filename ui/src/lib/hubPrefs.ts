// The preferences of the page of a hub that can read several vaults: what belongs to a vault (the view, the order, the
// folds, ...) is kept under its name, the rest is the person's.
//
// The page reads its preferences before the hub has said which vault it reads, and it does not wait for that: the vault
// of the last time is remembered in this browser, and its values are the ones the page starts with. When the hub names
// another one (chosen in another browser, or in its settings), the values of that one are read then (`App.loadVaults`).

import { filterVaultOf } from './filter';
import { VAULT_KEYS, vaultKeyOf } from './vaultKeys';

/** The vault this browser read last on the hub. */
export const LAST_VAULT_KEY = 'tasks-desktop.vault';

const FILTER_KEY = 'tasks-desktop.filter';

/**
 * The keys kept per vault here. Two of `VAULT_KEYS` keep their vault themselves: the named lists hold the lists of every
 * vault by its name in one value (lists.ts; moved to one vault, those of the others were gone), and the drafts of the
 * minutes have a key of their vault already, with a take-over that merges (`takeOverDrafts`).
 */
export const HUB_VAULT_KEYS: readonly string[] = VAULT_KEYS.filter(
  (key) => key !== 'tasks-desktop.lists' && key !== 'tasks-desktop.minutes-drafts',
);

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** What the page tells its preferences about the vaults of the hub. */
export interface VaultScope {
  /**
   * The hub reads `vault` (`null`: it has no list of vaults): the values are those of this vault from now on. True when
   * one of them is another than before, so that the page has to read them again.
   */
  read(vault: string | null): boolean;
  /** The page is about to load again for `vault`: the next one starts with its values, this one keeps its own. */
  next(vault: string): void;
}

export class HubPrefs implements VaultScope {
  /** `null`: not known yet, or a hub without a list of vaults; the values are under the plain keys then. */
  #vault: string | null = null;

  constructor(private readonly store: Store) {
    try {
      this.#vault = store.getItem(LAST_VAULT_KEY);
    } catch {
      // storage blocked: there are no values either
    }
  }

  getItem(key: string): string | null {
    return this.store.getItem(this.#keyOf(key));
  }

  setItem(key: string, value: string): void {
    this.store.setItem(this.#keyOf(key), value);
  }

  read(vault: string | null): boolean {
    if (vault === this.#vault) return false;
    const before = this.#values();
    if (vault === null) this.store.removeItem(LAST_VAULT_KEY);
    else {
      this.#takeOver(vault);
      this.store.setItem(LAST_VAULT_KEY, vault);
    }
    this.#vault = vault;
    return this.#values().some((value, i) => value !== before[i]);
  }

  next(vault: string): void {
    this.store.setItem(LAST_VAULT_KEY, vault);
  }

  #keyOf(key: string): string {
    return this.#vault !== null && HUB_VAULT_KEYS.includes(key) ? vaultKeyOf(key, this.#vault) : key;
  }

  #values(): (string | null)[] {
    return HUB_VAULT_KEYS.map((key) => this.getItem(key));
  }

  /**
   * What was kept before it was kept per vault (the plain keys) goes to the first vault that reads it, and the plain keys
   * go: no other vault reads them. A filter says which vault it was made in and goes to that one. Everything is copied
   * before anything is removed: a storage that is full loses nothing.
   */
  #takeOver(vault: string): void {
    const plain = HUB_VAULT_KEYS.filter((key) => this.store.getItem(key) !== null);
    for (const key of plain) {
      const old = this.store.getItem(key) as string;
      const to = vaultKeyOf(key, (key === FILTER_KEY ? filterVaultOf(old) : null) ?? vault);
      if (this.store.getItem(to) === null) this.store.setItem(to, old);
    }
    for (const key of plain) this.store.removeItem(key);
  }
}
