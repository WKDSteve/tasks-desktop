// Time zones of meetings (concept 4.7, decision F5): the engine hands `tz` on as written and reckons no zone; the page
// shows a meeting in its own time (this machine's zone) with the original time beside it ("14:00 (08:00 New York)").
// The reckoning itself is `appkit-ui/zones`; here only what reads it onto a meeting of the engine.

import { knownZone, localWall, zoneName } from 'appkit-ui/zones';
import type { MeetingEntry } from './contract';

/** A meeting as this machine sees it, and where its own zone puts it (only when that is another wall time). */
export type LocalMeeting = MeetingEntry & { zoned?: { starts_at: string; tz: string } };

/**
 * A meeting with its beginning and end in this machine's time (`local`): what the calendar draws, compares and drags.
 * An all-day meeting, one without a zone, or one whose zone shows the same wall time stays as it is.
 */
export function localized(m: LocalMeeting, local?: string): LocalMeeting {
  // once is enough: a localized meeting holds this machine's time already
  if (m.zoned || m.all_day || !m.starts_at || m.starts_at.length < 16 || !knownZone(m.tz)) return m;
  const starts = localWall(m.starts_at, m.tz, local);
  const ends = m.ends_at && m.ends_at.length >= 16 ? localWall(m.ends_at, m.tz, local) : m.ends_at;
  if (starts === m.starts_at && ends === m.ends_at) return m;
  return {
    ...m,
    date: starts.slice(0, 10),
    time: starts.slice(11, 16),
    starts_at: starts,
    ends_at: ends,
    zoned: { starts_at: m.starts_at, tz: m.tz },
  };
}

/** The original time beside the own one: `08:00 New York` (with the day when it is another one), or ''. */
export function originalTime(m: Pick<LocalMeeting, 'starts_at' | 'zoned'>): string {
  if (!m.zoned) return '';
  const day = m.zoned.starts_at.slice(0, 10) !== m.starts_at?.slice(0, 10) ? `${m.zoned.starts_at.slice(0, 10)} ` : '';
  return `${day}${m.zoned.starts_at.slice(11, 16)} ${zoneName(m.zoned.tz)}`;
}
