<script lang="ts">
  // Options, "Calendar address": the address a calendar program subscribes to, and the one place where the person lets it
  // answer in the local network too, each calendar on a word of its own. Everything is in the section; the hub judges every order again.
  import type { App } from '../lib/app.svelte';
  import type { TimeCalendar } from '../lib/timeExport';
  import { timeExportTexts } from '../lib/timeExportTexts';
  import CalendarChoice from './CalendarChoice.svelte';
  import TimeFeedSection from './TimeFeedSection.svelte';

  let { app }: { app: App } = $props();
  let calendar = $state<TimeCalendar>('work');
  let addresses = $state<TimeCalendar[]>([]);
</script>

<div data-calendar-address>
  <p class="muted">{timeExportTexts.t(app.lang, 'time_feed.dialog.info')}</p>
  {#if app.canExportCalendars}
    <CalendarChoice lang={app.lang} name="calendar-address" {addresses} bind:calendar />
  {/if}
  {#key calendar}
    <TimeFeedSection {app} {calendar} network onchosen={(chosen) => (addresses = chosen)} />
  {/key}
</div>

<style>
  .muted {
    color: var(--muted);
    margin: 0 0 0.75rem;
  }
</style>
