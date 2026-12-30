// What the side bar of the area Office and the view beside it share: the day a calendar stands on, and what narrows
// the calendar, the meetings and the contacts. For as long as the view is open (it puts it back when it is left);
// what is kept for longer (the layer of the calendar entries) has its own place. Loaded with the views.

import type { App } from './app.svelte';
import { NO_CONTACT_FILTER, type ContactFilter } from './contacts';
import { NO_LIST_FILTER, type MeetingListFilter } from './meetingList';
import { NO_FILTER, type MeetingFilter } from './timeGrid';

/** The day a calendar stands on, and the days it shows. */
export class Place {
  /** Any day of what is shown; null: today, which moves on with the page. */
  day = $state<string | null>(null);
  from = $state('');
  to = $state('');
  /** The day pressed in the small month: a new object for each press, so that the same day counts again. */
  asked = $state.raw<{ readonly day: string } | null>(null);

  go(day: string): void {
    this.day = day;
    this.asked = { day };
  }
  shows(from: string | undefined, to: string | undefined): void {
    this.from = from ?? '';
    this.to = to ?? '';
  }
  leave(): void {
    this.day = null;
    this.asked = null;
    this.shows('', '');
  }
}

export class OfficeSide {
  readonly calendar = new Place();
  readonly taskcalendar = new Place();
  readonly worktime = new Place();

  /** The layer of the meetings in the calendar, and which of them. */
  showMeetings = $state(true);
  calendarFilter = $state<MeetingFilter>({ ...NO_FILTER });
  /** The types of the entries on view: a hidden one among them is still offered. */
  usedTypes = $state.raw<ReadonlySet<string>>(new Set());

  meetingFilter = $state<MeetingListFilter>({ ...NO_LIST_FILTER });
  meetingChoices = $state.raw<{ areas: string[]; tags: string[] }>({ areas: [], tags: [] });
  contactFilter = $state<ContactFilter>({ ...NO_CONTACT_FILTER });
  contactChoices = $state.raw<{ orgs: string[]; tags: string[]; areas: string[] }>({ orgs: [], tags: [], areas: [] });

  /** The place of `view`, or null for a view without a day of its own. */
  placeOf(view: string): Place | null {
    return view === 'calendar' ? this.calendar : view === 'taskcalendar' ? this.taskcalendar : view === 'worktime' ? this.worktime : null;
  }
}

const sides = new WeakMap<App, OfficeSide>();

export function officeSide(app: App): OfficeSide {
  let side = sides.get(app);
  if (!side) sides.set(app, (side = new OfficeSide()));
  return side;
}
