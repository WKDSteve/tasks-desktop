<script lang="ts">
  // Options, "Calendar address": the address a calendar program subscribes to, and the one place where the person lets it
  // answer in the local network too, each calendar on a word of its own. Everything is in the section; the hub judges every order again.
  import Info from 'appkit-ui/Info.svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import type { TimeCalendar } from '../lib/timeExport';
  import { timeExportTexts } from '../lib/timeExportTexts';
  import CalendarChoice from './CalendarChoice.svelte';
  import TimeFeedSection from './TimeFeedSection.svelte';

  let { app, open, onclose }: { app: App; open: boolean; onclose: () => void } = $props();
  const common = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const title = $derived(timeExportTexts.t(app.lang, 'time_feed.dialog'));

  let dialog: HTMLDialogElement | undefined = $state();
  let calendar = $state<TimeCalendar>('work');
  let addresses = $state<TimeCalendar[]>([]);
  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'calendar-address', moveLabel: common('float.move'), moveHint: common('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="calendar-address-title"
  data-calendar-address
  onclose={() => {
    if (open) onclose();
  }}
>
  <div class="dialog-head">
    <h2 id="calendar-address-title">{title}</h2>
    <Info hint={timeExportTexts.t(app.lang, 'time_feed.dialog.info')} label={common('hint.about', { what: title })} />
  </div>
  {#if open}
    {#if app.canExportCalendars}
      <CalendarChoice lang={app.lang} name="calendar-address" {addresses} bind:calendar />
    {/if}
    {#key calendar}
      <TimeFeedSection {app} {calendar} network onchosen={(chosen) => (addresses = chosen)} />
    {/key}
  {/if}
  <div class="end">
    <button type="button" onclick={onclose} data-calendar-address-close>{timeExportTexts.t(app.lang, 'time_export.close')}</button>
  </div>
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(34rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0;
    font-size: 1.1rem;
  }
  .end {
    display: flex;
    justify-content: flex-end;
    margin-top: 0.75rem;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
</style>
