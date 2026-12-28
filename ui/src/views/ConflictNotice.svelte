<script lang="ts">
  // A sync service left conflict copies of files the snapshot lists (`sync_conflicts`, capability
  // `snapshot_sync_conflicts`): a copy is no task and is in no list, so without this line nobody would see that two
  // machines wrote the same file. The sentence is in a region that is always there once loaded, so that a screen reader
  // is told; *Check* (menu Review) says what to do.
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';

  let { app }: { app: Pick<App, 'lang' | 'snapshot'> } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const copies = $derived(app.snapshot?.sync_conflicts ?? []);
  const SHOWN = 5;
</script>

<div role="status">
  {#if copies.length > 0}
    <div class="conflicts">
      <p class="first">{t('synccopies.count', { n: copies.length })}</p>
      <ul>
        {#each copies.slice(0, SHOWN) as c (c.file)}
          <li>
            <code translate="no">{markHidden(c.file)}</code>
            {t(c.original_there ? 'synccopies.of' : 'synccopies.of_gone', { original: markHidden(c.original) })}
          </li>
        {/each}
      </ul>
      {#if copies.length > SHOWN}<p>{t('synccopies.more', { n: copies.length - SHOWN })}</p>{/if}
    </div>
  {/if}
</div>

<style>
  .conflicts {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.4rem 0.75rem;
    margin: 0 0 1rem;
    overflow-wrap: anywhere;
  }
  p,
  ul {
    margin: 0.15rem 0;
  }
  .first {
    color: var(--warn);
    font-weight: 600;
  }
</style>
