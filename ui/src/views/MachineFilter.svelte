<script lang="ts">
  // The choice of a machine for the finished tasks: all, each machine that a task names, those that name none. It is
  // kept in the app, so every place that follows it shows the same one. A tile that comes folded: its head says what is
  // chosen, so a restriction is never hidden. It stands only where something follows the choice (machineNarrows.ts).
  // The names come from the engine; no phone gets them.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { ALL_MACHINES, NO_MACHINE } from '../lib/machineChoice';
  import { machineNames } from '../lib/machineNames';
  import { machinesText, type MachinesKey } from '../lib/machinesTexts';
  import { markHidden } from '../lib/text';

  let { app, note }: { app: App; note?: MachinesKey } = $props();
  const t = (key: MachinesKey, params: Record<string, string> = {}) => machinesText(app.lang, key, params);

  // `null` until the engine said which machines there are.
  let names = $state<string[] | null>(null);
  $effect(() => {
    void app.snapshot?.rev;
    void app.today;
    if (!app.can('machines')) return;
    untrack(() => {
      void machineNames(app)
        ?.then((known) => (names = known))
        .catch(() => undefined);
    });
  });
  // The chosen one stays in the row while the names are not there, so it can always be taken off.
  const choices = $derived(
    [...new Set([...(names ?? []), ...(app.machine === ALL_MACHINES || app.machine === NO_MACHINE ? [] : [app.machine])])].toSorted(),
  );
  const chosen = $derived(
    app.machine === ALL_MACHINES
      ? t('machines.all')
      : app.machine === NO_MACHINE
        ? t('machines.unknown')
        : markHidden(app.machineLabel(app.machine)),
  );
  // A kept choice of a machine that no finished task names (renamed, or another vault): said, never just an empty list.
  const gone = $derived(
    names !== null && app.machine !== ALL_MACHINES && app.machine !== NO_MACHINE && !names.some((n) => n.toLowerCase() === app.machine.toLowerCase()),
  );
</script>

{#if app.can('machines') && (choices.length > 0 || app.machine !== ALL_MACHINES)}
  <div class="machine-filter" class:narrowed={app.machine !== ALL_MACHINES} role="group" aria-label={t('machines.choice')}>
    <details open={app.machineOpen} ontoggle={(e) => app.setMachineOpen(e.currentTarget.open)}>
      <summary>{t('machines.choice')}: <span class="chosen">{chosen}</span></summary>
      <div class="choices">
        <button type="button" aria-pressed={app.machine === ALL_MACHINES} onclick={() => app.setMachine(ALL_MACHINES)}>{t('machines.all')}</button>
        {#each choices as name (name)}
          <button type="button" aria-pressed={app.machine === name} onclick={() => app.setMachine(name)}>{markHidden(app.machineLabel(name))}</button>
        {/each}
        <button type="button" aria-pressed={app.machine === NO_MACHINE} onclick={() => app.setMachine(NO_MACHINE)}>{t('machines.unknown')}</button>
      </div>
    </details>
    {#if !app.machineOpen && app.machine !== ALL_MACHINES}
      <button type="button" class="restore" onclick={() => app.setMachine(ALL_MACHINES)}>{t('machines.all')}</button>
    {/if}
    {#if gone}<p role="alert">{t('machines.gone', { name: app.machineLabel(app.machine) })}</p>{/if}
    {#if note && app.machine !== ALL_MACHINES}<p class="muted" role="status">{t(note)}</p>{/if}
  </div>
{/if}

<style>
  .machine-filter {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    gap: 0.35rem;
    min-width: 0;
    padding: 0.3rem 0.6rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .machine-filter.narrowed {
    border-color: var(--accent);
  }
  details {
    flex: 1 1 8rem;
    min-width: 0;
  }
  summary {
    min-height: 2rem;
    align-content: center;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .chosen {
    font-weight: 600;
  }
  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    padding: 0.35rem 0;
  }
  button {
    min-height: 2rem;
    padding: 0.2rem 0.6rem;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  button[aria-pressed='true'] {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
    font-weight: 600;
  }
  p {
    flex-basis: 100%;
    margin: 0;
  }
  /* On paper the head stays (it says whose numbers these are), the buttons do not. */
  @media print {
    .choices,
    .restore {
      display: none;
    }
  }
  @media (forced-colors: active) {
    button[aria-pressed='true'] {
      outline: 2px solid Highlight;
    }
  }
</style>
