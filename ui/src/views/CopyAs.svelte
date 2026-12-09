<script lang="ts">
  // A copy of a text of the page (a task's body, a document, a rule, a learning path) with its format beside it: rich
  // text, the links written out, or as it is (lib/copyAs.ts; the conversion is the kit's, `appkit-ui/copy`). The choice
  // is one for every copy of a text and kept in this browser (`app.copyFormat`); the button copies in the format shown.
  // How it went is told in a toast, the page's live region. `text` is read when the button is pressed.
  import type { App } from '../lib/app.svelte';
  import { COPY_CHOICES, COPY_NAMES, readCopyFormat } from '../lib/copyAs';
  import { translate, type Key } from '../lib/i18n';

  let { app, name, text }: { app: App; name: string; text: () => string } = $props();
  const t = (key: Key) => translate(app.lang, key);
  const id = $props.id();
  // The kit is loaded once a copy is offered, so the click writes at once (App.preloadCopy).
  $effect(() => {
    void app.preloadCopy().catch(() => undefined);
  });
</script>

<span class="copy-as" data-copy-as={name}>
  <button type="button" data-copy-text data-hint={t('hint.ui.copyas.button')} onclick={() => void app.copyAs(text())}>{t('copyas.button')}</button>
  <label for="{id}-format">{t('copyas.as')}</label>
  <select
    id="{id}-format"
    aria-label={t('copyas.choice')}
    data-copy-format
    data-hint={t('hint.ui.copyas.choice')}
    value={app.copyFormat}
    onchange={(e) => app.setCopyFormat(readCopyFormat(e.currentTarget.value))}
  >
    {#each COPY_CHOICES as format (format)}
      <option value={format} title={t(COPY_NAMES[format].hint)}>{t(COPY_NAMES[format].name)}</option>
    {/each}
  </select>
</span>

<style>
  .copy-as {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.4rem;
    font-weight: normal;
  }
  /* The button and its word smaller; the choice keeps the size of a field (16 px at least, iOS zooms in below). */
  .copy-as button,
  .copy-as label {
    font-size: 0.85rem;
  }
  /* The colours of the page, not the browser's button face (too little contrast in the dark theme). */
  .copy-as button {
    padding: 0.15rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    color: var(--text);
    background: var(--surface-2);
    cursor: pointer;
  }
</style>
