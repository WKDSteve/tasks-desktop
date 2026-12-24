<script lang="ts">
  // The question before an export (a file, the clipboard, the printer) takes something of areas that are not released:
  // which they are and why, and what may leave - everything, only the released part, or nothing. Asked for every export:
  // an answer is not kept, so nothing of a private area leaves without a word (docs/SECURITY.md).
  import { flushSync } from 'svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { floating } from '../lib/floating';
  import type { App } from '../lib/app.svelte';
  import { exportAskTexts, type ExportAskKey } from '../lib/exportAskTexts';
  import type { Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';
  import { NO_AREAS } from '../lib/viewExport';

  let { app }: { app: App } = $props();
  const t = (key: ExportAskKey | Key, params: Record<string, string | number> = {}) => exportAskTexts.t(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  const ask = $derived(app.exportAsk);
  const privates = $derived(ask?.areas.filter((a) => a.isPrivate).map((a) => markHidden(a.name)) ?? []);
  const unclassified = $derived(ask?.areas.filter((a) => !a.isPrivate).map((a) => markHidden(a.name)) ?? []);

  $effect(() => {
    if (!dialog) return;
    if (ask && !dialog.open) dialog.showModal();
    if (!ask && dialog.open) dialog.close();
  });

  /** The dialog is gone before the export runs: it would stand on the paper of the printer otherwise. */
  function answer(all: boolean): void {
    const asked = flushSync(() => app.takeExportAsk());
    asked?.go(all ? new Set(asked.areas.map((a) => a.name)) : NO_AREAS);
  }
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'export-ask', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="export-ask-title"
  onclose={() => app.takeExportAsk()}
>
  {#if ask}
    <h2 id="export-ask-title">{t('exportask.title')}</h2>
    <p>{t('exportask.lead')}</p>
    <dl>
      {#if privates.length > 0}
        <dt>{t('exportask.private', { n: privates.length })}</dt>
        <dd translate="no">{privates.join(', ')}</dd>
      {/if}
      {#if unclassified.length > 0}
        <dt>{t('exportask.unclassified', { n: unclassified.length })}</dt>
        <dd translate="no">{unclassified.join(', ')}</dd>
      {/if}
    </dl>
    {#if ask.noClasses}<p class="note">{t('exportask.no_classes')}</p>{/if}
    <div class="actions">
      <button type="button" onclick={() => app.takeExportAsk()}>{t('dialog.cancel')}</button>
      {#if ask.some}<button type="button" data-ask="some" onclick={() => answer(false)}>{t('exportask.some')}</button>{/if}
      <button type="button" class="primary" data-ask="all" onclick={() => answer(true)}>{t('exportask.all')}</button>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(32rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
  }
  p {
    margin: 0 0 0.6rem;
  }
  dl {
    margin: 0 0 0.6rem;
  }
  dt {
    font-weight: 600;
  }
  dd {
    margin: 0 0 0.5rem;
    overflow-wrap: anywhere;
  }
  .note {
    color: var(--muted);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.8rem;
    cursor: pointer;
  }
  .primary {
    border-color: var(--accent);
  }
</style>
