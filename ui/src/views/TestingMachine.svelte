<script lang="ts">
  // "Show in testing-desktop" in the details of a machine (`MachinesView.svelte`): the hub starts testing-desktop at the
  // page of that machine, which shows what testing.nvim ran there. Only on the PC; nothing is written.
  import type { App } from '../lib/app.svelte';
  import { ApiError } from '../lib/api';

  let { app, name, here }: { app: App; name: string; here: boolean } = $props();

  // The words stand here, not in the language files: the start of the page does not carry them.
  const WORDS = {
    en: {
      label: 'Show test runs in testing-desktop',
      opened: 'testing-desktop opens.',
      testing_absent: 'testing-desktop is not installed on this computer. Install it, then press the button again.',
      testing_old: 'The installed testing-desktop cannot show a machine yet. Update it, then press the button again.',
      failed: 'testing-desktop could not be opened. Start it yourself, then press the button again.',
    },
    de: {
      label: 'Testläufe in testing-desktop zeigen',
      opened: 'testing-desktop öffnet sich.',
      testing_absent: 'testing-desktop ist auf diesem Rechner nicht installiert. Installieren, dann noch einmal drücken.',
      testing_old: 'Das installierte testing-desktop kann noch keinen Rechner zeigen. Aktualisieren, dann noch einmal drücken.',
      failed: 'testing-desktop ließ sich nicht öffnen. Von Hand starten, dann noch einmal drücken.',
    },
  } as const;
  const w = $derived(WORDS[app.lang === 'de' ? 'de' : 'en']);

  // testing.nvim lists the computer it runs on as `this`, whatever its name is there. What the hub takes:
  // `testing_commits::is_machine`; a name of another form has no button.
  const asked = $derived(here ? 'this' : name);
  const plain = $derived(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(asked));

  let said = $state<'opened' | 'testing_absent' | 'testing_old' | 'failed' | null>(null);
  let busy = false;

  async function show(): Promise<void> {
    if (busy) return;
    busy = true;
    said = null;
    try {
      await app.env.hub.showTestingMachine(asked);
      said = 'opened';
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      said = code === 'testing_absent' || code === 'testing_old' ? code : 'failed';
    } finally {
      busy = false;
    }
  }
</script>

{#if plain}
  <p>
    <button type="button" data-testid="testing-machine" onclick={() => void show()}>{w.label}</button>
    <span class="said" role="status">{said ? w[said] : ''}</span>
  </p>
{/if}

<style>
  p {
    margin: 0;
  }
  button {
    min-height: 2rem;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  .said {
    color: var(--muted);
  }
</style>
