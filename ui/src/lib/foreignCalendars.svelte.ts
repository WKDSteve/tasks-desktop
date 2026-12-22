// What the calendar and the hour grid share of the calendars of other programs: which sources are hidden (kept in the
// preferences of this page), the events read last, the event whose details are open, and how one becomes an entry of the
// person's own (never by itself: it opens the form, which asks to be saved). One per app; loaded with the
// views that show them, so the start of the page carries none of it.

import type { App } from './app.svelte';
import type { TimeEntryItem } from './contract';
import { formOfEvent, originOf, parseHidden, serializeHidden, takenKeys, takeProblem, type ForeignEvent, type ForeignRead, type SourceIcon } from './foreignCalendars';
import { chordWatch } from './keymap';

const KEY = 'tasks-desktop.calendars-hidden';

export class ForeignCalendars {
  /** The sources not shown, by id. */
  hidden = $state.raw<ReadonlySet<string>>(new Set());
  /** The last reading; null: none yet, or of another vault. */
  read = $state.raw<ForeignRead | null>(null);
  /** The event whose details are open. */
  open = $state.raw<ForeignEvent | null>(null);
  /**
   * The events of the sources that are shown. A getter, not a `$derived`: this object is made by the first view that asks
   * and outlives it, and a `$derived` belongs to that view, so it keeps its last value for good once the view is gone
   * (`derived_inert`). The views derive from it themselves.
   */
  get shown(): ForeignEvent[] {
    return (this.read?.sources ?? []).filter((s) => !this.hidden.has(s.id)).flatMap((s) => s.events);
  }

  /** The keys of the events the entries on view were made from. */
  taken = $state.raw<ReadonlySet<string>>(new Set());
  /** The symbol of each source, by its id. */
  icons = $state.raw<ReadonlyMap<string, SourceIcon>>(new Map());
  private readonly ofChord = chordWatch();

  constructor(private readonly app: App) {
    try {
      this.hidden = new Set(parseHidden(app.env.prefs.getItem(KEY)));
    } catch {
      // storage that cannot be read: every source is shown
    }
  }

  iconOf(e: ForeignEvent): SourceIcon {
    return this.icons.get(e.source) ?? 'general';
  }

  /** The entries of the day of an event, asked now; null: they could not be read. */
  async dayOf(e: ForeignEvent): Promise<readonly TimeEntryItem[] | null> {
    try {
      return (await this.app.timeEntriesIn(e.date, e.date)).items;
    } catch {
      return null;
    }
  }

  /**
   * Open the form of an entry filled with an event; nothing is written before the person saves it. An event that cannot
   * become one, or is one already, opens its details, which say why.
   */
  async take(e: ForeignEvent): Promise<void> {
    if (!this.app.canEditTime) {
      this.open = e;
      return;
    }
    const items = takeProblem(e) === null ? await this.dayOf(e) : null;
    if (items === null || takenKeys(items).has(e.key)) {
      this.open = e;
      return;
    }
    this.open = null;
    this.app.openTimeEntry(formOfEvent(this.app.timeArea, e), null, { days: [e.date], items }, originOf(e));
  }

  /** The key `t` on an event: `take`. The chord of the page (`g t`) stays the page's. */
  key(event: KeyboardEvent, e: ForeignEvent): void {
    if (this.ofChord(event) || event.key !== 't' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    void this.take(e);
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
