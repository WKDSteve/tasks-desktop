<script lang="ts">
  // While a machine is chosen, a page that does not narrow by it says so, with the way back: its numbers are of all
  // machines and must not be read as those of the chosen one.
  import type { App } from '../lib/app.svelte';
  import { ALL_MACHINES, NO_MACHINE } from '../lib/machineChoice';
  import { pageNarrows } from '../lib/machineNarrows';
  import { machinesText } from '../lib/machinesTexts';
  import { markHidden } from '../lib/text';

  let { app }: { app: App } = $props();

  const narrows = $derived(
    pageNarrows({
      view: app.view,
      showFinished: app.showFinished,
      hiddenTiles: app.hiddenTiles,
      calendarFinished: app.taskCalendarPrefs.finished,
      timelineActual: app.timelineActual,
      ciOpen: app.ciOpen,
      statsCard: app.statsCard,
      statsFolded: app.statsFolded,
      statsTiles: app.statsTiles,
      can: (capability) => app.can(capability),
    }),
  );
  const name = $derived(app.machine === NO_MACHINE ? machinesText(app.lang, 'machines.unknown') : markHidden(app.machineLabel(app.machine)));
</script>

{#if app.can('machines') && app.machine !== ALL_MACHINES && !narrows}
  <p class="machine-notice">
    <span>{machinesText(app.lang, 'machines.elsewhere', { name })}</span>
    <button type="button" onclick={() => app.setMachine(ALL_MACHINES)}>{machinesText(app.lang, 'machines.all')}</button>
  </p>
{/if}

<style>
  .machine-notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: 0 0 0.6rem;
    padding: 0.4rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    overflow-wrap: anywhere;
  }
  button {
    min-height: 2rem;
    padding: 0.2rem 0.6rem;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    cursor: pointer;
  }
</style>
