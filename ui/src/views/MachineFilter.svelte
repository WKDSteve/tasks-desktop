<script lang="ts">
  // The choice of a machine above the finished tasks: all, each machine that a task names, those that name none. It is
  // kept in the app, so every view of the finished tasks follows it. The names come from the engine; no phone gets them.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { ALL_MACHINES, NO_MACHINE } from '../lib/machineChoice';
  import { machinesText, type MachinesKey } from '../lib/machinesTexts';
  import { markHidden } from '../lib/text';
  import { addDays } from '../lib/calendar';

  let { app, note }: { app: App; note?: MachinesKey } = $props();
  const t = (key: MachinesKey, params: Record<string, string> = {}) => machinesText(app.lang, key, params);

  // `null` until the engine said which machines there are.
  let names = $state<string[] | null>(null);
  let asked = 0;
  $effect(() => {
    void app.snapshot?.rev;
    if (!app.can('machines')) return;
    const mine = ++asked;
    untrack(() => {
      // the machines of the longest window the engine counts (800 days), not only those of the last weeks
      app
        .machines({ since: addDays(app.today, -799), until: app.today })
        .then((doc) => {
          if (mine === asked) names = doc.machines.map((m) => m.name ?? '').filter((n) => n !== '');
        })
        .catch(() => undefined);
    });
  });
  // The chosen one stays in the row while the names are not there, so it can always be taken off.
  const choices = $derived(
    [...new Set([...(names ?? []), ...(app.machine === ALL_MACHINES || app.machine === NO_MACHINE ? [] : [app.machine])])].toSorted(),
  );
  // A kept choice of a machine that no finished task names (renamed, or another vault): said, never just an empty list.
  const gone = $derived(
    names !== null && app.machine !== ALL_MACHINES && app.machine !== NO_MACHINE && !names.some((n) => n.toLowerCase() === app.machine.toLowerCase()),
  );
</script>

{#if app.can('machines') && (choices.length > 0 || app.machine !== ALL_MACHINES)}
  <div class="machine-filter" role="group" aria-label={t('machines.choice')}>
    <span class="muted">{t('machines.choice')}</span>
    <button type="button" aria-pressed={app.machine === ALL_MACHINES} onclick={() => app.setMachine(ALL_MACHINES)}>{t('machines.all')}</button>
    {#each choices as name (name)}
      <button type="button" aria-pressed={app.machine === name} onclick={() => app.setMachine(name)}>{markHidden(name)}</button>
    {/each}
    <button type="button" aria-pressed={app.machine === NO_MACHINE} onclick={() => app.setMachine(NO_MACHINE)}>{t('machines.unknown')}</button>
    {#if gone}<p role="alert">{t('machines.gone', { name: app.machine })}</p>{/if}
    {#if note && app.machine !== ALL_MACHINES}<p class="muted" role="status">{t(note)}</p>{/if}
  </div>
{/if}

<style>
  .machine-filter {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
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
  @media (forced-colors: active) {
    button[aria-pressed='true'] {
      outline: 2px solid Highlight;
    }
  }
</style>
