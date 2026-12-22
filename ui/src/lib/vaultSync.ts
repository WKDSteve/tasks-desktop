// How far the vault lies behind its server (`hub.vault_sync`): the hub looks from time to time and follows by itself when
// nothing can be lost. The page only has something to say when the vault stays behind, or when nobody knows.

import type { Key } from './i18n';

/** Why the hub does not move the vault forward although the server is ahead. */
export type HeldReason = 'machine' | 'vault' | 'branch' | 'busy' | 'locked' | 'own_commits' | 'changed' | 'writing' | 'refused';
/** Why nobody knows how far the vault lies behind. */
export type UnknownReason = 'unreachable' | 'no_git' | 'failed';

export interface VaultSync {
  /** `none`: nothing to follow (no git, no server); `looking`: the first look is not over. */
  state: 'none' | 'looking' | 'known' | 'unknown';
  /** Commits of the server that are not here (`unknown`: what the last look had found). */
  behind: number;
  held: { reason: HeldReason; count: number } | null;
  reason: UnknownReason | null;
  /** When the server answered last, in milliseconds since 1970; null: not since the hub was started. */
  lookedAt: number | null;
}

const STATES: readonly unknown[] = ['none', 'looking', 'known', 'unknown'];
const HELD: readonly unknown[] = ['machine', 'vault', 'branch', 'busy', 'locked', 'own_commits', 'changed', 'writing', 'refused'];
const UNKNOWN: readonly unknown[] = ['unreachable', 'no_git', 'failed'];

const count = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);

/** Read an answer of the hub, refusing what is not one. A state this page does not know is `unknown`, never current. */
export function parseVaultSync(value: unknown): VaultSync {
  const doc = (value ?? {}) as Record<string, unknown>;
  if (doc['kind'] !== 'hub.vault_sync') throw new Error('not the state of the vault of the hub');
  const state = STATES.includes(doc['state']) ? (doc['state'] as VaultSync['state']) : 'unknown';
  const held = doc['held'] as Record<string, unknown> | null | undefined;
  return {
    state,
    behind: count(doc['behind']),
    // A reason this page does not know is still one: the vault stays where it is.
    held: held ? { reason: HELD.includes(held['reason']) ? (held['reason'] as HeldReason) : 'refused', count: count(held['count']) } : null,
    reason: state === 'unknown' ? (UNKNOWN.includes(doc['reason']) ? (doc['reason'] as UnknownReason) : 'failed') : null,
    lookedAt: count(doc['looked_at']) || null,
  };
}

/** One sentence of the notice. */
export interface Line {
  key: Key;
  n?: number;
}

type Counted = 'vaultsync.behind' | 'vaultsync.held.own_commits' | 'vaultsync.held.changed' | 'vaultsync.at_least';

/** A sentence with a number: one has its own words. */
const counted = (key: Counted, n: number): Line => ({ key: n === 1 ? `${key}_one` : key, n });

function heldLine(held: NonNullable<VaultSync['held']>): Line {
  if (held.reason === 'own_commits' || held.reason === 'changed') return counted(`vaultsync.held.${held.reason}`, held.count);
  return { key: `vaultsync.held.${held.reason}` };
}

/** What the notice says, sentence by sentence; nothing for a vault that is current or has nothing to follow. */
export function vaultSyncLines(sync: VaultSync | null): Line[] {
  if (sync?.state === 'known' && sync.behind > 0) {
    const lines = [counted('vaultsync.behind', sync.behind)];
    if (sync.held) lines.push(heldLine(sync.held));
    return lines;
  }
  if (sync?.state === 'unknown') {
    const lines: Line[] = [{ key: `vaultsync.unknown.${sync.reason ?? 'failed'}` }];
    if (sync.behind > 0) lines.push(counted('vaultsync.at_least', sync.behind));
    return lines;
  }
  return [];
}

/** The time of the last answer in the language of the page, with its day: it may be of yesterday. */
export function lookedAtText(ms: number, lang: string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ms));
}
