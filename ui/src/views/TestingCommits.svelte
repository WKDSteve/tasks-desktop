<script lang="ts">
  // "Show CI state in testing-desktop" at a task with commits: loaded only for one (`Detail.svelte`,
  // `FinishedDialog.svelte`), so the start of the page does not carry it. The hub starts testing-desktop at these
  // commits; its page reads their runs. Nothing is written: `ci:` of the task stays as it is.
  import type { App } from '../lib/app.svelte';
  import { ApiError } from '../lib/api';

  let { app, commits }: { app: App; commits: readonly string[] } = $props();

  // The words stand here, not in the language files: the start of the page does not carry them.
  const WORDS = {
    en: {
      label: 'Show CI state in testing-desktop',
      last: 'testing-desktop opens with the last 20 of these commits.',
      opened: 'testing-desktop opens.',
      testing_absent: 'testing-desktop is not installed on this computer. Install it, then press the button again.',
      testing_old: 'The installed testing-desktop cannot show commits yet. Update it, then press the button again.',
      failed: 'testing-desktop could not be opened. Start it yourself, then press the button again.',
    },
    de: {
      label: 'CI-Stand in testing-desktop zeigen',
      last: 'testing-desktop öffnet sich mit den letzten 20 dieser Commits.',
      opened: 'testing-desktop öffnet sich.',
      testing_absent: 'testing-desktop ist auf diesem Rechner nicht installiert. Installieren, dann noch einmal drücken.',
      testing_old: 'Das installierte testing-desktop kann noch keine Commits zeigen. Aktualisieren, dann noch einmal drücken.',
      failed: 'testing-desktop ließ sich nicht öffnen. Von Hand starten, dann noch einmal drücken.',
    },
  } as const;
  const w = $derived(WORDS[app.lang === 'de' ? 'de' : 'en']);

  /** The most commits testing-desktop takes at once. */
  const MAX = 20;
  // What the hub takes (`testing_commits::is_commit`): a line of another form (a branch, a note) is not sent.
  const named = $derived(commits.filter((c) => /^(?!-|\.{1,2}@)[A-Za-z0-9_.-]{1,100}@[0-9a-fA-F]{7,40}$/.test(c)));

  let said = $state<'last' | 'opened' | 'testing_absent' | 'testing_old' | 'failed' | null>(null);
  let busy = false;

  async function show(): Promise<void> {
    if (busy) return;
    busy = true;
    said = null;
    const cut = named.length > MAX;
    try {
      await app.env.hub.showCommitsCi(named.slice(-MAX));
      said = cut ? 'last' : 'opened';
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      said = code === 'testing_absent' || code === 'testing_old' ? code : 'failed';
    } finally {
      busy = false;
    }
  }
</script>

{#if named.length > 0}
  <button type="button" data-testid="commits-ci" onclick={() => void show()}>{w.label}</button>
  <span class="said" role="status">{said ? w[said] : ''}</span>
{/if}

<style>
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    font: inherit;
    font-size: 0.85rem;
    cursor: pointer;
  }
  .said {
    color: var(--muted);
    font-size: 0.85rem;
  }
</style>
