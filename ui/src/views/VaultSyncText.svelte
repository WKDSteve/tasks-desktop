<script lang="ts">
  // The vault lies behind its server and the hub does not move it forward, or nobody knows whether it does: what the
  // page shows may be old. The popover of the field in the status bar (PageStatus.svelte): how far, why, and when the
  // server answered last.
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { lookedAtText, vaultSyncLines } from '../lib/vaultSync';

  let { app }: { app: Pick<App, 'lang' | 'vaultSyncState'> } = $props();
  const t = (key: Key, params?: Record<string, string | number>) => translate(app.lang, key, params);
  const sync = $derived(app.vaultSyncState.doc);
</script>

<div class="vault-sync">
  {#each vaultSyncLines(sync) as line (line.key)}
    <p>{t(line.key, { n: line.n ?? 0 })}</p>
  {/each}
  <p class="muted">
    {sync?.lookedAt ? t('vaultsync.looked', { at: lookedAtText(sync.lookedAt, app.lang) }) : t('vaultsync.never')}
  </p>
</div>

<style>
  .vault-sync {
    max-width: 26rem;
  }
  p {
    margin: 0.15rem 0;
    overflow-wrap: break-word;
  }
</style>
