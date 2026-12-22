// The calendars of a vault under addresses of this PC (`GET/POST /api/tasks/time_feed?calendar=`), for a calendar program
// that subscribes to addresses. The address is a secret: the state never holds it, the hub tells it only when it was just
// made or the person asks for it, and the page keeps it no longer than the dialog is open.

import { chosenOf, type TimeCalendar } from './timeExport';

/** Which days the address shows, and whether titles. */
export interface TimeFeedWish {
  back: number;
  ahead: number;
  titles: 'busy' | 'full';
}

/** Where in the local network the address answers too; only when the person said so. */
export interface TimeFeedNet {
  /** The address of this PC it answers at; null: on this PC only. */
  at: string | null;
  /** The addresses of this PC in local networks now, with the name of the network card. */
  choices: { address: string; name: string }[];
  /** Why it does not answer there now. */
  error: string | null;
  /** This PC has the address, but in another network than the one it was chosen in: it answers there after a new word only. */
  elsewhere: boolean;
  /** Its listener there holds the port: only then is it said to answer. */
  listening: boolean;
}

export interface TimeFeedState {
  /** null: the address is off. */
  feed: TimeFeedWish | null;
  /** This system can keep the secret. */
  keyring: boolean;
  /** Why the address does not answer now; null: it does (or it is off). */
  error: string | null;
  /** When a program last asked it (RFC 3339); null: not since the hub started. */
  asked: string | null;
  /** Only in the answer that tells it. */
  address: string | null;
  /** The same in the local network, where it answers there. */
  netAddress: string | null;
  /** null: a hub that answers on this PC only. */
  net: TimeFeedNet | null;
  /** All calendars of the vault whose address is on. */
  chosen: TimeCalendar[];
}

/** What the hub is told: switch it on or change it, answer in the local network too (null: no more), make a new address, switch it off, or tell the address. */
export type TimeFeedOrder = { on: TimeFeedWish } | { net: string | null } | { renew: true } | { off: true } | { address: true };

const record = (doc: unknown): Record<string, unknown> | null => (typeof doc === 'object' && doc !== null ? (doc as Record<string, unknown>) : null);
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function parseNet(doc: unknown): TimeFeedNet | null {
  const n = record(doc);
  if (n === null) return null;
  const choices = (Array.isArray(n['choices']) ? n['choices'] : []).flatMap((c: unknown) => {
    const address = text(record(c)?.['address']);
    return address === null ? [] : [{ address, name: text(record(c)?.['name']) ?? '' }];
  });
  return { at: text(n['at']), choices, error: text(n['error']), elsewhere: n['elsewhere'] === true, listening: n['listening'] === true };
}

/** What the hub answers, or null for anything else. */
export function parseTimeFeed(doc: unknown): TimeFeedState | null {
  const d = record(doc);
  if (d === null || d['kind'] !== 'hub.time_feed') return null;
  const f = record(d['feed']);
  const feed: TimeFeedWish | null =
    f !== null && typeof f['back'] === 'number' && typeof f['ahead'] === 'number'
      ? { back: f['back'], ahead: f['ahead'], titles: f['titles'] === 'full' ? 'full' : 'busy' }
      : null;
  return { feed, keyring: d['keyring'] === true, error: text(d['error']), asked: text(d['asked']), address: text(d['address']), netAddress: text(d['net_address']), net: parseNet(d['net']), chosen: chosenOf(d['chosen']) };
}
