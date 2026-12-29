<script lang="ts">
  // A sync service left conflict copies of files the snapshot lists (`sync_conflicts`, capability
  // `snapshot_sync_conflicts`): a copy is no task and is in no list, so without this nobody would see that two machines
  // wrote the same file. The popover of the field in the status bar (PageStatus.svelte); the check says what to do.
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';

  let { app, close }: { app: Pick<App, 'lang' | 'snapshot' | 'can' | 'openChecks'>; close: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const copies = $derived(app.snapshot?.sync_conflicts ?? []);
  const SHOWN = 5;
  function check(): void {
    close();
    void app.openChecks();
  }
</script>

<div class="copies">
  <p>{t('synccopies.count', { n: copies.length })}</p>
  <ul>
    {#each copies.slice(0, SHOWN) as c (c.file)}
      <li>
        <code translate="no">{markHidden(c.file)}</code>
        {t(c.original_there ? 'synccopies.of' : 'synccopies.of_gone', { original: markHidden(c.original) })}
      </li>
    {/each}
  </ul>
  {#if copies.length > SHOWN}<p>{t('synccopies.more', { n: copies.length - SHOWN })}</p>{/if}
  {#if app.can('check')}<button type="button" onclick={check}>{t('check.open')}</button>{/if}
</div>

<style>
  .copies {
    max-width: 30rem;
    overflow-wrap: anywhere;
  }
  p,
  ul {
    margin: 0.15rem 0;
  }
</style>
