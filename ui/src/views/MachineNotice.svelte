<script lang="ts">
  // While a machine is chosen, a page that does not narrow by it says so, with the way back: its numbers are of all
  // machines and must not be read as those of the chosen one.
  import type { App } from '../lib/app.svelte';
  import { ALL_MACHINES, NO_MACHINE } from '../lib/machineChoice';
  import { machinesText } from '../lib/machinesTexts';
  import { markHidden } from '../lib/text';

  let { app }: { app: App } = $props();

  // Whether the page shows the choice itself (or each machine): the finished view and the page of the machines, the list
  // while the finished tasks are shown below it, Today while its tile with the choice is shown.
  const narrows = $derived(
    app.view === 'done' ||
      app.view === 'machines' ||
      (app.view === 'list' && app.showFinished && app.can('finished')) ||
      (app.view === 'today' && !app.hiddenTiles.includes('daily')),
  );
  const name = $derived(app.machine === NO_MACHINE ? machinesText(app.lang, 'machines.unknown') : markHidden(app.machine));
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
