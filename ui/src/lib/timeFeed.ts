// The calendar entries under an address of this PC (`GET/POST /api/tasks/time_feed`), for a calendar program that
// subscribes to addresses. The address is a secret: the state never holds it, the hub tells it only when it was just
// made or the person asks for it, and the page keeps it no longer than the dialog is open.

/** Which days the address shows, and whether titles. */
export interface TimeFeedWish {
  back: number;
  ahead: number;
  titles: 'busy' | 'full';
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
}

/** What the hub is told: switch it on or change it, make a new address, switch it off, or tell the address. */
export type TimeFeedOrder = { on: TimeFeedWish } | { renew: true } | { off: true } | { address: true };

const record = (doc: unknown): Record<string, unknown> | null => (typeof doc === 'object' && doc !== null ? (doc as Record<string, unknown>) : null);
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** What the hub answers, or null for anything else. */
export function parseTimeFeed(doc: unknown): TimeFeedState | null {
  const d = record(doc);
  if (d === null || d['kind'] !== 'hub.time_feed') return null;
  const f = record(d['feed']);
  const feed: TimeFeedWish | null =
    f !== null && typeof f['back'] === 'number' && typeof f['ahead'] === 'number'
      ? { back: f['back'], ahead: f['ahead'], titles: f['titles'] === 'full' ? 'full' : 'busy' }
      : null;
  return { feed, keyring: d['keyring'] === true, error: text(d['error']), asked: text(d['asked']), address: text(d['address']) };
}
