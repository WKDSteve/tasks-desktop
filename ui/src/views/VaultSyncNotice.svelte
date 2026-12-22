<script lang="ts">
  // The vault lies behind its server and the hub does not move it forward, or nobody knows whether it does: what the
  // page shows may be old, so it says so, and why. The sentences are in a region that is always there, so that a screen
  // reader is told when they appear; the time changes with every look and stands outside of it.
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { lookedAtText, vaultSyncLines } from '../lib/vaultSync';

  let { app }: { app: Pick<App, 'lang' | 'hubState' | 'vaultSyncState'> } = $props();
  const t = (key: Key, params?: Record<string, string | number>) => translate(app.lang, key, params);
  const sync = $derived(app.vaultSyncState.doc);
  // A hub that is gone knows nothing any more: its own notice stands there.
  const lines = $derived(app.hubState === 'here' ? vaultSyncLines(sync) : []);
</script>

<div class="vault-sync" class:shown={lines.length > 0} class:unknown={sync?.state === 'unknown'}>
  <div role="status">
    {#each lines as line, i (line.key)}
      <p class:first={i === 0}>{t(line.key, { n: line.n ?? 0 })}</p>
    {/each}
  </div>
  {#if lines.length > 0}
    <p class="muted">
      {sync?.lookedAt ? t('vaultsync.looked', { at: lookedAtText(sync.lookedAt, app.lang) }) : t('vaultsync.never')}
    </p>
  {/if}
</div>

<style>
  .vault-sync.shown {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.4rem 0.75rem;
    margin: 0 0 1rem;
  }
  p {
    margin: 0.15rem 0;
    overflow-wrap: break-word;
  }
  .first {
    color: var(--warn);
    font-weight: 600;
  }
  .unknown .first {
    font-weight: 400;
  }
</style>
