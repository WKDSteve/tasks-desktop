<script lang="ts">
  // Worktime, "Calendar file": the hub writes the calendars of the vault as `.ics` files into folders of this PC and
  // answers at an address of this PC. The person picks the calendar here (where the engine writes more than the work
  // time); its file and its address are the two parts below, each asked anew for the calendar that is picked.
  import Info from 'appkit-ui/Info.svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import type { TimeCalendar } from '../lib/timeExport';
  import { timeExportTexts, type TimeExportKey } from '../lib/timeExportTexts';
  import CalendarChoice from './CalendarChoice.svelte';
  import TimeFeedSection from './TimeFeedSection.svelte';
  import TimeFileSection from './TimeFileSection.svelte';

  let { app, open, onclose }: { app: App; open: boolean; onclose: () => void } = $props();
  const t = (key: TimeExportKey) => timeExportTexts.t(app.lang, key);
  const common = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let calendar = $state<TimeCalendar>('work');
  let files = $state<TimeCalendar[]>([]);
  let addresses = $state<TimeCalendar[]>([]);

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'time-export', moveLabel: common('float.move'), moveHint: common('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="time-export-title"
  data-time-export
  onclose={() => {
    if (open) onclose();
  }}
>
  <div class="dialog-head">
    <h2 id="time-export-title">{t('time_export.title')}</h2>
    <Info hint={t('time_export.info')} label={common('hint.about', { what: t('time_export.title') })} />
  </div>
  {#if open}
    {#if app.canExportCalendars}
      <CalendarChoice lang={app.lang} name="time-export" {files} {addresses} bind:calendar />
    {/if}
    {#key calendar}
      <TimeFileSection {app} {calendar} {onclose} onchosen={(chosen) => (files = chosen)} />
      <TimeFeedSection {app} {calendar} onchosen={(chosen) => (addresses = chosen)} />
    {/key}
  {/if}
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
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
  }
</style>
