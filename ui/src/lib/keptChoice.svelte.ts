// A choice kept in the preferences of the page as one value (a list with a part per vault, or a set), as several modules
// have one. Several pages of the app may be open in one browser, and they share the value: a change starts from what is
// kept now, not from what this page read once, and a change of another page (the event `storage`) shows here at once.

import type { App } from './app.svelte';
import { vaultKey } from './lists';

interface Box<T> {
  value: T;
  /** The count of changes by other pages `value` was read at. */
  at: number;
  /** The changes of this page that could not be written; they hold here, upon whatever is kept. */
  unsaved: ((value: T) => T)[];
}

export class KeptChoice<T> {
  /** The value of each app (the tests make many), plain objects. */
  readonly #boxes = new WeakMap<App, Box<T>>();
  /** How often another page changed the value. */
  #others = 0;
  // What a reader depends on, made once with the module that holds the choice. Not a `$state` per app made on the first
  // read: that read is often in a `$derived` of a view, and Svelte does not track a state made in the run of the reaction
  // that reads it (`current_sources`), so that reader never saw a change (lib/prefsReactive.dom.svelte.test.ts).
  #changes = $state(0);

  /** `parse` takes whatever stands there and drops what is damaged; `write` is its way back. */
  constructor(
    private readonly key: string,
    private readonly parse: (text: string | null) => T,
    private readonly write: (value: T) => string,
  ) {
    if (typeof window === 'undefined') return; // drawn as text (svelte/server)
    window.addEventListener('storage', (e) => {
      // `null`: everything was cleared
      if (e.key !== null && e.key !== key) return;
      this.#others += 1;
      this.#changes += 1;
    });
  }

  read(app: App): T {
    void this.#changes;
    return this.#boxOf(app).value;
  }

  /** Change the value as it is kept now, and keep it for the next start. `by` sets, never toggles: it may run again. */
  change(app: App, by: (value: T) => T): void {
    const box = this.#boxOf(app);
    box.unsaved.push(by);
    box.value = this.#fresh(app, box);
    this.#changes += 1;
    try {
      app.env.prefs.setItem(this.key, this.write(box.value));
      box.unsaved = [];
    } catch {
      // storage that cannot be written: the choice holds for this page
    }
  }

  #boxOf(app: App): Box<T> {
    let box = this.#boxes.get(app);
    if (!box) {
      box = { value: this.parse(null), at: this.#others, unsaved: [] };
      box.value = this.#fresh(app, box);
      this.#boxes.set(app, box);
    } else if (box.at !== this.#others) {
      box.at = this.#others;
      box.value = this.#fresh(app, box);
    }
    return box;
  }

  /** What is kept now, with the changes of this page that could not be written. */
  #fresh(app: App, box: Box<T>): T {
    let kept: T;
    try {
      kept = this.parse(app.env.prefs.getItem(this.key));
    } catch {
      // storage that cannot be read: what was known, or the value of an empty one
      kept = box.value;
    }
    return box.unsaved.reduce((value, by) => by(value), kept);
  }
}

/** A choice with a part per vault, of the vault the hub reads. */
export class KeptPerVault<V> {
  readonly #all: KeptChoice<Map<string, V>>;

  constructor(
    key: string,
    parse: (text: string | null) => Map<string, V>,
    private readonly first: V,
    write: (value: Map<string, V>) => string = (value) => JSON.stringify([...value]),
  ) {
    this.#all = new KeptChoice(key, parse, write);
  }

  read(app: App): V {
    return this.#all.read(app).get(vaultKey(app.vaultList?.active)) ?? this.first;
  }

  /** Change the part of this vault as it is kept now; those of the others stay as they are. */
  change(app: App, by: (value: V) => V): void {
    const vault = vaultKey(app.vaultList?.active);
    this.#all.change(app, (all) => new Map(all).set(vault, by(all.get(vault) ?? this.first)));
  }
}
