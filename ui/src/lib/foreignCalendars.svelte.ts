// What the calendar and the hour grid share of the calendars of other programs: which sources are hidden (kept in the
// preferences of this page), the events read last, and the event whose details are open. One per app; loaded with the
// views that show them, so the start of the page carries none of it.

import type { App } from './app.svelte';
import { parseHidden, serializeHidden, type ForeignEvent, type ForeignRead } from './foreignCalendars';

const KEY = 'tasks-desktop.calendars-hidden';

export class ForeignCalendars {
  /** The sources not shown, by id. */
  hidden = $state.raw<ReadonlySet<string>>(new Set());
  /** The last reading; null: none yet, or of another vault. */
  read = $state.raw<ForeignRead | null>(null);
  /** The event whose details are open. */
  open = $state.raw<ForeignEvent | null>(null);
  /** The events of the sources that are shown. */
  readonly shown = $derived((this.read?.sources ?? []).filter((s) => !this.hidden.has(s.id)).flatMap((s) => s.events));

  constructor(private readonly app: App) {
    try {
      this.hidden = new Set(parseHidden(app.env.prefs.getItem(KEY)));
    } catch {
      // storage that cannot be read: every source is shown
    }
  }

  /** Show or hide a source, and keep it for the next start. */
  show(id: string, on: boolean): void {
    const next = new Set(this.hidden);
    if (on) next.delete(id);
    else next.add(id);
    this.hidden = next;
    try {
      this.app.env.prefs.setItem(KEY, serializeHidden(next));
    } catch {
      // storage that cannot be written: the choice holds for this page
    }
  }
}

const kept = new WeakMap<App, ForeignCalendars>();

/** The one of this app. Call it when a component is set up, not in a `$derived` (a state made there is not tracked). */
export function foreignOf(app: App): ForeignCalendars {
  const known = kept.get(app);
  if (known) return known;
  const made = new ForeignCalendars(app);
  kept.set(app, made);
  return made;
}
