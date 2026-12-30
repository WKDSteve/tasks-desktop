// What the view Lists tells the side bar beside it: the lists of the vault as it read them last, the one it shows, and
// how to show another. Loaded with the view.

import type { App } from './app.svelte';
import type { Checklists } from './contract';

export class ListsSide {
  /** null: not read yet. */
  items = $state.raw<Checklists['items'] | null>(null);
  shown = $state<string | null>(null);
  /** Set by the view while it is open. */
  choose = $state.raw<((id: string) => void) | null>(null);
}

const sides = new WeakMap<App, ListsSide>();

export function listsSide(app: App): ListsSide {
  let side = sides.get(app);
  if (!side) sides.set(app, (side = new ListsSide()));
  return side;
}
