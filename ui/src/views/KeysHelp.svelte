<script lang="ts">
  // What the field "Keys and help" of the status bar opens: the keys of the view that is open, the keys of every page
  // and the way to the documentation. Nothing is listed twice: a view gives its own sentence (lib/viewKeys.ts), the keys
  // that go to a view are the table of the page (lib/keymap.ts).
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { keymap } from '../lib/keymap';
  import { VIEW_KEYS } from '../lib/viewKeys';
  import InboxKeys from './InboxKeys.svelte';
  import type { PageKeys } from './PageStatus.svelte';

  let { app, keys, close }: { app: App; keys: PageKeys; close: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const own = $derived(keys.view === null ? [] : (VIEW_KEYS[keys.view] ?? []));
  function docs(): void {
    close();
    keys.ondocs();
  }
</script>

<div class="keys-help">
  <h2>{t('keys.of', { view: keys.name })}</h2>
  {#if !app.shortcuts}<p class="off">{t('keys.off')}</p>{/if}
  {#if keys.view === 'inbox'}
    <InboxKeys {app} />
  {:else if !__WEB_PAGE__ && keys.view === 'decisions'}
    {#await import('../lib/decisionTexts') then { decisionTexts }}<p>{decisionTexts.t(app.lang, 'decisions.keys')}</p>{:catch}<!-- not loaded: the view shows them itself -->{/await}
  {:else}
    {#each own as key (key)}<p>{t(key)}</p>{:else}<p>{t('keys.none')}</p>{/each}
  {/if}
  <h2>{t('keys.everywhere')}</h2>
  <dl>
    <dt><kbd translate="no">{t('keys.palette.press')}</kbd></dt>
    <dd>{t('keys.palette')}</dd>
    <dt><kbd translate="no">c</kbd></dt>
    <dd>{t('keys.capture')}</dd>
    <dt><kbd translate="no">Esc</kbd></dt>
    <dd>{t('keys.escape')}</dd>
    {#each keys.goes as { key, label } (key)}
      <dt><kbd translate="no">{keymap.chord.prefix}</kbd> <kbd translate="no">{key}</kbd></dt>
      <dd>{label}</dd>
    {/each}
  </dl>
  <button type="button" onclick={docs}>{t('keys.docs')}</button>
</div>

<style>
  h2 {
    margin: 0.6rem 0 0.25rem;
    font-size: 0.95rem;
  }
  h2:first-child {
    margin-block-start: 0;
  }
  p {
    margin: 0.15rem 0;
    overflow-wrap: break-word;
  }
  .off {
    color: var(--warn);
  }
  dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 0.2rem 0.75rem;
    margin: 0 0 0.6rem;
  }
  dd {
    margin: 0;
  }
  kbd {
    font-family: var(--mono);
    font-size: 0.75rem;
    padding: 0.05rem 0.3rem;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
</style>
