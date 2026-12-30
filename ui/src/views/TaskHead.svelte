<script lang="ts">
  // The buttons at the head of an open task, docked or in the float: show it in the list, pin it as a tab, change its
  // place, open it in a window of its own. Closing is the button of the place (the frame, the dialog).
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { areaOf } from '../lib/shellAreas';

  let { app, docked, onreveal }: { app: App; docked: boolean; onreveal?: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
</script>

{#if app.view !== 'list'}
  <!-- As the entry of the context menu of the same name: the list, at the row of the task, and the task with it. The
       button is gone then: the focus goes on (`onreveal`). -->
  <button
    type="button"
    onclick={() => {
      app.reveal(app.selectedId as string);
      onreveal?.();
    }}>{t('peek.in_list')}</button
  >
{/if}
{#if areaOf(app.view) !== null}
  <button type="button" data-pin-task data-hint={t('hint.ui.peek.pin')} onclick={() => app.pinTask(app.selectedId as string)}>{t('peek.pin')}</button>
{/if}
<button type="button" data-task-place data-hint={t(docked ? 'hint.ui.peek.float' : 'hint.ui.peek.dock')} onclick={() => app.setTaskPlace(docked ? 'float' : 'docked')}
  >{t(docked ? 'peek.float' : 'peek.dock')}</button
>
{#if app.canDetach}
  <button type="button" class="detach" aria-label={t('peek.detach')} data-hint={t('hint.ui.peek.detach')} onclick={() => app.detach(app.selectedId as string)}
    ><span aria-hidden="true">⧉</span></button
  >
{/if}

<style>
  /* Drawn like the buttons of the dialogs: without a background of their own the browser's grey stood behind the light
     text in the dark theme (contrast 4.38, axe wants 4.5). */
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
  .detach {
    padding: 0.3rem 0.55rem;
  }
</style>
