// Who works on a task now (capability `claims`): the engine writes `claim` into each entry of the snapshot (who, since,
// until, and whether it has run out by the time of the document). The page judges no time (rule WEB-13): an expired
// claim is no claim. Whether a claim is "own" is the name this browser was given for its reservations (Defaults ...):
// without one, every valid claim is somebody else's.

import type { Op } from './api';
import type { TaskEntry } from './contract';
import { translate, type Lang } from './i18n';

/** The classes of the claim filter: a claim under this browser's name, one of somebody else, none (free or expired). */
export const CLAIM_CLASSES = ['own', 'foreign', 'none'] as const;
export type ClaimClass = (typeof CLAIM_CLASSES)[number];

export function isClaimClass(value: unknown): value is ClaimClass {
  return typeof value === 'string' && (CLAIM_CLASSES as readonly string[]).includes(value);
}

/**
 * The status a task shows: `doing` while a valid claim holds it, else the status of its file. A `decision` stays one:
 * it waits for an answer, whoever holds it. The engine's rule (`claims.shown_status` of tasks.nvim): since `claim`
 * writes no status into the file, the claim is the sign that somebody works on it. What the page shows, filters and
 * counts as "doing" goes by this; what it writes (a form, a column of the board) stays the file's status.
 */
export function shownStatus(task: { status?: string | undefined; claim?: TaskEntry['claim'] | undefined }): string | undefined {
  return validClaim(task) && task.status !== 'decision' ? 'doing' : task.status;
}

/** The claim of a task while it holds (the engine's `expired` is false), else null. */
export function validClaim(task: Pick<TaskEntry, 'claim'>): NonNullable<TaskEntry['claim']> | null {
  const claim = task.claim;
  return claim && !claim.expired ? claim : null;
}

/** The class of a task's claim for `me` (the name of this browser, `''` for none). */
export function claimClass(task: Pick<TaskEntry, 'claim'>, me: string): ClaimClass {
  const claim = task.claim;
  if (!claim || claim.expired) return 'none';
  return me !== '' && claim.by === me ? 'own' : 'foreign';
}

/**
 * The job of an agent of ai-desktop that holds the claim: such a claim is named `ai-desktop:<job>` (ai-desktop's
 * docs/JOBS.md); null for any other name.
 */
export function agentJob(by: string | undefined): string | null {
  const found = /^ai-desktop:([A-Za-z0-9._-]{1,64})$/.exec(by ?? '');
  return found ? (found[1] ?? null) : null;
}

/** What an agent did to a task between two lists of the engine. */
export interface AgentNews {
  kind: 'claimed' | 'finished' | 'released' | 'expired';
  id: string;
  title: string;
  job: string;
}

/**
 * The feedback of the agents between the list `before` and the list `after`: a task an agent took, one it held that is
 * no longer open (finished; a finished task leaves the list of open tasks), one it gave back, one whose claim ran out.
 * Only the engine's words are read (the claim and its `expired`); nothing is judged by a clock here (WEB-13).
 */
export function agentNews(before: readonly TaskEntry[], after: readonly TaskEntry[]): AgentNews[] {
  const was = new Map(before.map((t) => [t.id, t]));
  const now = new Map(after.map((t) => [t.id, t]));
  const news: AgentNews[] = [];
  for (const task of after) {
    const job = agentJob(task.claim?.by);
    const old = was.get(task.id);
    if (!old || job === null || task.claim?.expired) continue;
    if (agentJob(old.claim?.by) !== job || old.claim?.expired) news.push({ kind: 'claimed', id: task.id, title: task.title, job });
  }
  for (const task of before) {
    const job = agentJob(task.claim?.by);
    if (job === null || task.claim?.expired) continue;
    const next = now.get(task.id);
    if (!next || next.status === 'done') news.push({ kind: 'finished', id: task.id, title: task.title, job });
    else if (agentJob(next.claim?.by) !== job) news.push({ kind: 'released', id: task.id, title: next.title, job });
    else if (next.claim?.expired) news.push({ kind: 'expired', id: task.id, title: next.title, job });
  }
  return news;
}

/** A name a claim can have (as the engine takes it): 1 to 64 letters, digits and `. _ : - @`; `''` is no name. */
export function cleanClaimName(text: string): string {
  const name = text.trim();
  return /^[A-Za-z0-9._:@-]{1,64}$/.test(name) ? name : '';
}

/**
 * The engine's counts by status (`counts.by_status`, the files' statuses) as the tasks show them: every task of
 * `tasks` that a valid claim shows as `doing` moves from its file's status to `doing`. The engine's numbers stay the
 * ground; only the tasks the snapshot names are moved, so a count is never below zero from here.
 */
export function shownCounts(byStatus: Readonly<Record<string, number>>, tasks: readonly TaskEntry[]): Record<string, number> {
  const out: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [status, n] of Object.entries(byStatus)) out[status] = n;
  for (const task of tasks) {
    const file = task.status;
    // The one way a shown status differs from the file's: a claim makes it doing.
    if (file === undefined || shownStatus(task) === file) continue;
    out[file] = Math.max(0, (out[file] ?? 0) - 1);
    out['doing'] = (out['doing'] ?? 0) + 1;
  }
  return out;
}

/**
 * What the action "claim" does on `task` for `me` (the name of this browser): `claim` takes a free task (or one whose
 * claim ran out), `release` gives back one of `me`; `no_name` without a name (it is set in the options), `foreign` when
 * somebody else holds it: that claim is never passed over from here, the page names its holder and its end.
 */
export type ClaimStep = 'claim' | 'release' | 'no_name' | 'foreign';

export function claimStep(task: Pick<TaskEntry, 'claim'>, me: string): ClaimStep {
  const kind = claimClass(task, me);
  if (kind === 'own') return 'release';
  if (kind === 'foreign') return 'foreign';
  return me === '' ? 'no_name' : 'claim';
}

/**
 * The operations as `me` sends them: one on a task that a valid claim of `me` holds says so (`by`), else the engine takes
 * it for somebody else's and refuses it. Every other operation stays as it is, a foreign claim is never passed over.
 */
export function asClaimant(ops: readonly Op[], tasks: readonly TaskEntry[], me: string): Op[] {
  if (me === '') return [...ops];
  const mine = new Set(tasks.filter((t) => claimClass(t, me) === 'own').map((t) => t.id));
  return ops.map((op) => ('id' in op && !('by' in op) && typeof op.id === 'string' && mine.has(op.id) ? { ...op, by: me } : op));
}

type Claim = NonNullable<TaskEntry['claim']>;

/** The machine of a claim with its role, `STEVESPC (private)`; the one of the two that is known, `''` for neither. */
export function claimMachine(claim: Claim, lang: Lang): string {
  const role = claim.role === undefined ? '' : translate(lang, `claim.role.${claim.role}`);
  if (!claim.host) return role;
  return role === '' ? claim.host : `${claim.host} (${role})`;
}

/** Where the work of a claim happens: the words said by hand, else repository, worktree and branch; `''` for nothing. */
export function claimWhere(claim: Claim, lang: Lang): string {
  const where = claim.where;
  if (!where) return '';
  if (where.text) return where.text;
  const parts: string[] = [];
  if (where.repo) parts.push(where.repo);
  if (where.worktree) parts.push(translate(lang, 'claim.worktree', { name: where.worktree }));
  if (where.branch) parts.push(translate(lang, 'claim.branch', { name: where.branch }));
  return parts.join(', ');
}

/** The end of a claim (UTC in the document) as the local time of the page; a text that is no time stays as it is. */
export function claimUntil(until: string, lang: Lang, timeZone?: string): string {
  const at = new Date(until);
  if (Number.isNaN(at.getTime())) return until;
  return new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) }).format(at);
}

/**
 * The command that goes on with the chat of a claim. Only for an id in the form Claude Code gives (a UUID): the id
 * comes from a file and ends up in a terminal, so no other text is put into a command.
 */
export function chatCommand(id: string): string | null {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? `claude --resume ${id}` : null;
}
