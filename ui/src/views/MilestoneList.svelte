<script lang="ts">
  // The milestones that stand on one place of the timeline (one day, or days too narrow to tell apart): a small dialog
  // with each of them, its state in words and its day; one opens the milestone.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import type { MilestoneMark as Mark } from '../lib/milestones';
  import MilestoneMark from './MilestoneMark.svelte';

  let { app, marks, onopen, onclose }: { app: App; marks: readonly Mark[] | null; onopen: (id: string) => void; onclose: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const uid = $props.id();

  let dialog: HTMLDialogElement | undefined = $state();
  $effect(() => {
    if (!dialog) return;
    if (marks !== null && !dialog.open) dialog.showModal();
    if (marks === null && dialog.open) dialog.close();
  });
</script>

<dialog
  bind:this={dialog}
  use:closeOnBackdrop
  aria-labelledby="{uid}-title"
  onclose={() => {
    if (marks !== null) onclose();
  }}
  data-milestone-list
>
  <h2 id="{uid}-title">{t('stats.ms.title')}</h2>
  <ul>
    {#each marks ?? [] as mark (`${mark.milestone.id}:${mark.kind}`)}
      <li>
        <MilestoneMark
          {app}
          {mark}
          titled
          onopen={(id) => {
            onclose();
            onopen(id);
          }}
        />
        <small aria-hidden="true">{t(`stats.ms.when.${mark.kind}_short`, { day: app.showDate(mark.day) })}</small>
      </li>
    {/each}
  </ul>
  <button type="button" onclick={() => dialog?.close()}>{t('stats.ms.close')}</button>
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(26rem, calc(100vw - 2rem));
    max-height: calc(100vh - 2rem);
    overflow: auto;
    box-sizing: border-box;
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
  }
  ul {
    list-style: none;
    margin: 0 0 0.75rem;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  dialog > button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font: inherit;
    cursor: pointer;
  }
  small {
    color: var(--muted);
  }
</style>
