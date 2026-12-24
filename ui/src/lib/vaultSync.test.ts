import { describe, expect, it } from 'vitest';
import { translate } from './i18n';
import { lookedAtText, parseVaultSync, vaultSyncLines, type VaultSync } from './vaultSync';

const answer = (more: Record<string, unknown>): VaultSync =>
  parseVaultSync({ schema: 1, kind: 'hub.vault_sync', state: 'known', behind: 0, held: null, reason: null, looked_at: 7, ...more });
const said = (more: Record<string, unknown>): string[] => vaultSyncLines(answer(more)).map((l) => translate('en', l.key, { n: l.n ?? 0 }));

describe('the state of the vault against its server', () => {
  it('says how many commits it lies behind and why the hub leaves it there, one or many', () => {
    expect(said({ behind: 101, held: { reason: 'changed', count: 2 } })).toEqual([
      'The vault is 101 commits behind its server: what you see here is not the newest state.',
      'The hub does not update it, because 2 files in the vault are changed or new and not committed.',
    ]);
    expect(said({ behind: 1, held: { reason: 'own_commits', count: 1 } })).toEqual([
      'The vault is 1 commit behind its server: what you see here is not the newest state.',
      'The hub does not update it, because 1 commit made here does not go upon those of the server cleanly.',
    ]);
  });

  it('has nothing to say of a vault that is current, has nothing to follow, or was not looked at yet', () => {
    expect(said({})).toEqual([]);
    expect(said({ state: 'none' })).toEqual([]);
    expect(said({ state: 'looking' })).toEqual([]);
    expect(vaultSyncLines(null)).toEqual([]);
  });

  it('a server that is not reached is not known, never current, with what the last look had found', () => {
    expect(said({ state: 'unknown', reason: 'unreachable' })).toEqual(['The server of the vault cannot be reached: whether it has anything newer is not known.']);
    expect(said({ state: 'unknown', reason: 'unreachable', behind: 3 })[1]).toBe('When last seen, the vault was at least 3 commits behind.');
  });

  it('has a sentence in both languages for every reason', () => {
    for (const lang of ['de', 'en'] as const) {
      for (const reason of ['machine', 'vault', 'branch', 'busy', 'locked', 'own_commits', 'changed', 'writing', 'refused']) {
        const line = vaultSyncLines(answer({ behind: 2, held: { reason, count: 2 } }))[1]!;
        expect(line.key).toBe(`vaultsync.held.${reason}`);
        expect(translate(lang, line.key, { n: 2 })).not.toMatch(/vaultsync|\{/);
      }
      for (const reason of ['unreachable', 'no_git', 'failed']) {
        expect(translate(lang, vaultSyncLines(answer({ state: 'unknown', reason }))[0]!.key)).not.toContain('vaultsync');
      }
    }
  });

  it('reads strictly: a state it does not know is unknown, a reason it does not know still holds the vault', () => {
    expect(answer({ state: 'sparkling' })).toMatchObject({ state: 'unknown', reason: 'failed' });
    expect(answer({ behind: 2, held: { reason: '<b>', count: -1 } }).held).toEqual({ reason: 'refused', count: 0 });
    expect(answer({ behind: 'x', looked_at: 'now' })).toMatchObject({ behind: 0, lookedAt: null });
    expect(() => parseVaultSync({ kind: 'hub.repos' })).toThrow();
    expect(() => parseVaultSync(null)).toThrow();
  });

  it('the time of the last look has its day', () => {
    expect(lookedAtText(new Date(2026, 11, 21, 9, 5).getTime(), 'de')).toMatch(/21\.12\.26.*09:05/);
  });
});
