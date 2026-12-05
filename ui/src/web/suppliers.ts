// The way back of the hand-over (web/handoff.ts): the calendar asks the other pages from disk on the same channel who
// supplies calendar entries (`hello` with `want: 'time-entries'`), shows *Fetch calendar entries ... (<name>)* only when
// one answered (`here` with `supplies: 'time-entries'`), and reads the entries of a span of days from it (`read` with
// `what: 'time-entries'`). The supplier asks its own person before it hands anything over; this page checks what comes
// back like a file of `time-blocks/1` and, beyond that, that it is only what was asked: the days asked for, no time away,
// no breaks and no notes unless asked. It is written only after the person's yes to the engine's dry run in the dialog.
//
// Every page from disk shares the origin, so an answer says nothing about who sent it either: an answer is taken only
// with an id this page asked with, and from the page that it asked.

import { HANDOFF_SCHEMA, judgeBlocks, MAX_HANDOFF_DAYS, type BlocksDoc, type ChannelLike } from './handoff';

/** What a supplier offers to tune, as it said it in `here`. */
export interface SupplierOptions {
  /** `merged` (summed up per case) and `exact` (every measured stretch), in the supplier's order. */
  modes: ('merged' | 'exact')[];
  away: boolean;
  breaks: boolean;
  notes: boolean;
}

/** A page that answered it supplies calendar entries. */
export interface TimeSupplier {
  /** The page (`casedesk-web`): the address of the read. */
  from: string;
  /** Its name for the person (`casedesk`). */
  name: string;
  /** The first day it has, if it said. */
  since: string | null;
  options: SupplierOptions;
}

/** What the calendar asks a supplier for: the days from `since` to `until`, and what comes along. */
export interface TimeQuery {
  since: string;
  until: string;
  mode: 'merged' | 'exact';
  away: boolean;
  breaks: boolean;
  notes: boolean;
}

export type Fetched = { ok: true; doc: BlocksDoc } | { ok: false; code: string; message: string };

/** The suppliers of calendar entries the page can ask (`Env.timeSuppliers`). */
export interface TimeSuppliers {
  /** Ask who supplies calendar entries; the pages that answered within the wait, one per page. */
  find(signal?: AbortSignal): Promise<TimeSupplier[]>;
  /** Read the entries of `query` from `supplier`: its document, checked, or why there is none. */
  fetch(supplier: TimeSupplier, query: TimeQuery, signal?: AbortSignal): Promise<Fetched>;
}

/** How long the calendar waits for the answers to its question (a page that answers later is not shown). */
export const FIND_MS = 800;
/** How long a read waits: the supplier asks its person first. */
export const FETCH_MS = 10 * 60_000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = /^[a-z][a-z0-9-]{0,39}$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/;
const MODES = ['merged', 'exact'] as const;

/** The days from `since` to `until`, both included, or null when that is no span of at most `MAX_HANDOFF_DAYS` days. */
export function spanDays(since: string, until: string): string[] | null {
  if (!DATE.test(since) || !DATE.test(until)) return null;
  const a = Date.parse(`${since}T00:00:00Z`);
  const b = Date.parse(`${until}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  const n = Math.round((b - a) / 86_400_000) + 1;
  if (n > MAX_HANDOFF_DAYS) return null;
  const days = Array.from({ length: n }, (_, i) => new Date(a + i * 86_400_000).toISOString().slice(0, 10));
  return days[0] === since && days.at(-1) === until ? days : null;
}

/** A `here` of a supplier of calendar entries, field by field; null when it is none. */
export function judgeHere(data: unknown): TimeSupplier | null {
  if (!isObj(data) || data['type'] !== 'here' || data['supplies'] !== 'time-entries') return null;
  const from = data['from'];
  const name = data['name'];
  const since = data['since'] ?? null;
  const options = data['options'];
  if (!(typeof from === 'string' && PAGE.test(from)) || from === 'tasks-web') return null;
  if (!(typeof name === 'string' && NAME.test(name))) return null;
  if (!(since === null || (typeof since === 'string' && DATE.test(since)))) return null;
  if (!isObj(options)) return null;
  const modes = options['modes'];
  if (!(Array.isArray(modes) && modes.length > 0 && modes.length <= 2 && modes.every((m) => (MODES as readonly unknown[]).includes(m)))) return null;
  if (new Set(modes).size !== modes.length) return null;
  const flag = (k: string) => options[k] === true;
  if (['away', 'breaks', 'notes'].some((k) => options[k] !== undefined && typeof options[k] !== 'boolean')) return null;
  return { from, name, since, options: { modes: modes as SupplierOptions['modes'], away: flag('away'), breaks: flag('breaks'), notes: flag('notes') } };
}

/**
 * Whether a document a supplier handed over is one (`judgeBlocks`) and only what was asked: no day outside the span, no
 * time away, no break and no note unless asked. The reason, or the document.
 */
export function judgeSupplied(doc: unknown, query: TimeQuery): BlocksDoc | string {
  const judged = judgeBlocks(doc);
  if (typeof judged === 'string') return judged;
  const days = new Set(spanDays(query.since, query.until) ?? []);
  for (const d of judged.days ?? []) if (!days.has(d)) return `a day not asked for: ${d}`;
  for (const [i, e] of judged.entries.entries()) {
    if (!days.has(e.date)) return `entries[${i}]: a day not asked for`;
    if (e.type === 'away' && !query.away) return `entries[${i}]: time away was not asked for`;
    if (e.type === 'break' && !query.breaks) return `entries[${i}]: breaks were not asked for`;
    if (e.note !== undefined && e.note !== '' && !query.notes) return `entries[${i}]: notes were not asked for`;
  }
  return judged;
}

export interface SupplierDeps {
  channel: ChannelLike;
  /** A new id for a question (random: a page that guesses it could answer in the supplier's place). */
  newId(): string;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

/** Ask and read on the channel of the hand-over. */
export function timeSuppliers(deps: SupplierDeps): TimeSuppliers {
  // the questions waiting for answers, by id
  const waiting = new Map<string, (data: Record<string, unknown>) => void>();
  deps.channel.addEventListener('message', (ev) => {
    const data = ev.data;
    if (!isObj(data) || data['schema'] !== HANDOFF_SCHEMA || data['to'] !== 'tasks-web') return;
    const id = data['id'];
    if (typeof id !== 'string') return;
    waiting.get(id)?.(data);
  });
  const post = (body: Record<string, unknown>) => deps.channel.postMessage({ schema: HANDOFF_SCHEMA, from: 'tasks-web', ...body });

  return {
    find(signal) {
      return new Promise((resolve) => {
        const id = deps.newId();
        const found = new Map<string, TimeSupplier>();
        const done = () => {
          waiting.delete(id);
          deps.clearTimer(timer);
          signal?.removeEventListener('abort', done);
          resolve([...found.values()]);
        };
        waiting.set(id, (data) => {
          const supplier = judgeHere(data);
          // one answer per page: the first one counts
          if (supplier && !found.has(supplier.from)) found.set(supplier.from, supplier);
        });
        const timer = deps.setTimer(done, FIND_MS);
        signal?.addEventListener('abort', done);
        post({ to: '*', id, type: 'hello', want: 'time-entries' });
      });
    },

    fetch(supplier, query, signal) {
      return new Promise((resolve) => {
        if (spanDays(query.since, query.until) === null) {
          resolve({ ok: false, code: 'invalid_argument', message: `at most ${MAX_HANDOFF_DAYS} days, the first not after the last` });
          return;
        }
        const id = deps.newId();
        const end = (result: Fetched) => {
          waiting.delete(id);
          deps.clearTimer(timer);
          signal?.removeEventListener('abort', aborted);
          resolve(result);
        };
        const aborted = () => end({ ok: false, code: 'aborted', message: 'the read was cancelled here' });
        waiting.set(id, (data) => {
          // only the answer of the page that was asked
          if (data['type'] !== 'answer' || data['from'] !== supplier.from) return;
          if (data['ok'] !== true) {
            const error = isObj(data['error']) ? data['error'] : {};
            const code = typeof error['code'] === 'string' ? error['code'].slice(0, 40) : 'failed';
            const message = typeof error['message'] === 'string' ? error['message'].slice(0, 300) : '';
            end({ ok: false, code, message });
            return;
          }
          const doc = isObj(data['data']) ? data['data']['doc'] : undefined;
          const judged = judgeSupplied(doc, query);
          end(typeof judged === 'string' ? { ok: false, code: 'invalid_answer', message: judged } : { ok: true, doc: judged });
        });
        const timer = deps.setTimer(() => end({ ok: false, code: 'timeout', message: 'no answer' }), FETCH_MS);
        signal?.addEventListener('abort', aborted);
        post({ to: supplier.from, id, type: 'read', what: 'time-entries', ...query });
      });
    },
  };
}
