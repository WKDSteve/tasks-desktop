<script lang="ts">
  // The keys of the inbox by what they set: over its rows, and in the overview of the keys (KeysHelp.svelte).
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';

  let { app }: { app: Pick<App, 'lang'> } = $props();
  const t = (key: Key) => translate(app.lang, key);
  const EFFORT_KEYS = [['a', 'XS'], ['s', 'S'], ['d', 'M'], ['f', 'L'], ['⇧F', 'XL']] as const;
  const WHO_KEYS = [['m', 'me'], ['p', 'pair'], ['i', 'cdx']] as const;
</script>

<ul class="keys" aria-label={t('inbox.keys.label')}>
  <li><span class="kgroup">{t('inbox.keys.move')}</span><kbd translate="no">j</kbd><kbd translate="no">k</kbd></li>
  <li><span class="kgroup">{t('inbox.keys.prio')}</span><kbd translate="no">1</kbd><kbd translate="no">2</kbd><kbd translate="no">3</kbd></li>
  <li>
    <span class="kgroup">{t('inbox.keys.effort')}</span>
    {#each EFFORT_KEYS as [key, size] (size)}<span class="pair"><kbd translate="no">{key}</kbd>{size}</span>{/each}
  </li>
  <li>
    <span class="kgroup">{t('inbox.keys.who')}</span>
    {#each WHO_KEYS as [key, who] (who)}<span class="pair"><kbd translate="no">{key}</kbd>{t(`inbox.who.${who}` as Key)}</span>{/each}
  </li>
  <li><span class="kgroup">{t('inbox.keys.undo')}</span><kbd translate="no">u</kbd></li>
</ul>

<style>
  .keys {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1.1rem;
    font-size: 0.8rem;
  }
  .keys li {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  .kgroup {
    color: var(--muted);
    margin-right: 0.1rem;
  }
  .pair {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    margin-right: 0.2rem;
  }
  kbd {
    font-family: var(--mono);
    font-size: 0.75rem;
    min-width: 1.4em;
    text-align: center;
    padding: 0.05rem 0.3rem;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-bottom-width: 2px;
    border-radius: var(--radius);
  }
</style>
