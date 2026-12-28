<script lang="ts">
  // The window "Versions" (Help menu, and a button in "About"): what this app is made of, in the panel every app of the
  // family shows. The build is in the page (`__BUILD__`); what runs is asked anew at each opening, and without an answer
  // the build is still shown.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import VersionsPanel from 'appkit-ui/VersionsPanel.svelte';
  import { versionsLabels } from 'appkit-ui/versions';
  import type { About } from '../lib/about';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { systemOf, versionsOf } from '../lib/versions';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  /** `undefined` while it is asked, `null` when nobody answered. */
  let about = $state.raw<About | null | undefined>(undefined);
  const web = $derived(app.mode === 'web');
  const versions = $derived(about === undefined ? null : versionsOf(about, __BUILD__, web, systemOf(navigator), t));

  $effect(() => {
    if (!dialog) return;
    if (app.versionsOpen && !dialog.open) dialog.showModal();
    if (!app.versionsOpen && dialog.open) dialog.close();
  });
  $effect(() => {
    if (!app.versionsOpen) return;
    // An answer that is still on its way belongs to this opening, not to the next one.
    let gone = false;
    about = undefined;
    app.readAbout().then(
      (doc) => {
        if (!gone) about = doc;
      },
      () => {
        if (!gone) about = null;
      },
    );
    return () => {
      gone = true;
    };
  });
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'versions', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-label={t('kit.versions.title')}
  onclose={() => (app.versionsOpen = false)}
>
  {#if versions}
    <VersionsPanel {versions} labels={versionsLabels((key) => t(key as Key))} id="versions-title" />
  {:else}
    <h2>{t('kit.versions.title')}</h2>
    <p role="status">{t('about.loading')}</p>
  {/if}
  <div class="actions">
    <button type="button" onclick={() => (app.versionsOpen = false)}>{t('about.close')}</button>
  </div>
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(40rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2,
  dialog :global(.kit-versions-title) {
    margin: 0;
    font-size: 1.1rem;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 1rem;
  }
  .actions button,
  dialog :global(.kit-versions-actions button) {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
</style>
