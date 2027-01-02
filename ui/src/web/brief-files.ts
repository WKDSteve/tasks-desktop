// The short report of the web variant: the same `hub.brief` document the Rust hub answers with, but only its texts
// (`ALL/ROADMAP/kurzberichte/`). There are no checkouts and no git log in a browser, so the page counts from the
// `Zahlen:` lines of those texts. The names, the days they speak of and the limits are the ones of the hub
// (`crates/tasks-hub/src/brief.rs`); `brief-files.test.ts` holds the shared cases.

import { MAX_SPAN } from '../lib/brief.ts';

export const BRIEF_DIR = 'ALL/ROADMAP/kurzberichte';
export const MAX_BRIEF_FILE = 256 * 1024;
export const MAX_BRIEF_BYTES = 4 * 1024 * 1024;

const DAY = 86_400;
const pad = (n: number): string => String(n).padStart(2, '0');

const dateOf = (day: number): Date => new Date(day * DAY * 1000);

/** The ISO week a day (days since 1970) is in, as `YYYY-Www`: the week belongs to the year of its Thursday. */
function weekOf(day: number): string {
  const monday = day - ((((day + 3) % 7) + 7) % 7);
  const year = dateOf(monday + 3).getUTCFullYear();
  const first = Date.UTC(year, 0, 1) / 1000 / DAY;
  return `${year}-W${pad(Math.floor((monday + 3 - first) / 7) + 1)}`;
}

/**
 * The names the files of a span (seconds since 1970) can have, newest first: a browser folder is asked name by name.
 * A day more on each side, as the hub does: the page knows the clock of the person, the file names do not.
 */
export function briefNames(since: number, until: number): string[] {
  const names = new Set<string>();
  for (let day = Math.floor(since / DAY) - 1; day <= Math.floor(until / DAY) + 1; day++) {
    if (day < 0) continue;
    const at = dateOf(day);
    const month = `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}`;
    names.add(`${month}-${pad(at.getUTCDate())}.md`).add(`Woche-${weekOf(day)}.md`).add(`Monat-${month}.md`);
  }
  return [...names].sort().reverse();
}

/** `since` and `until` of the query as the hub takes them, or why it refuses them. */
export function briefSpan(since: string | undefined, until: string | undefined): { since: number; until: number } | string {
  const seconds = (v: string | undefined) => (v !== undefined && /^[0-9]{1,11}$/.test(v) ? Number(v) : null);
  const [a, b] = [seconds(since), seconds(until)];
  if (a === null || b === null) return 'since and until are seconds since 1970';
  if (a >= b || b - a > MAX_SPAN / 1000) return 'since comes before until, at most 32 days before';
  return { since: a, until: b };
}

/** The bytes of a file of the folder, or why there are none (`VaultSession.asset`). */
export type ReadAsset = (path: string, maxBytes: number) => Promise<'missing' | 'too_large' | { bytes: Uint8Array }>;

export async function briefDocument(since: number, until: number, read: ReadAsset | undefined): Promise<unknown> {
  const files: { name: string; text: string }[] = [];
  let total = 0;
  for (const name of read ? briefNames(since, until) : []) {
    const file = await read!(`${BRIEF_DIR}/${name}`, MAX_BRIEF_FILE).catch(() => 'missing' as const);
    if (file === 'missing' || file === 'too_large' || total + file.bytes.length > MAX_BRIEF_BYTES) continue;
    total += file.bytes.length;
    try {
      // A file that is no UTF-8 is left out, as the hub leaves it out.
      files.push({ name, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes) });
    } catch {
      continue;
    }
  }
  return { kind: 'hub.brief', repos: [], failed: 0, tasks: null, files, releases: null, releases_unread: 0, rolling: [], others: [], mine: [] };
}
