<script lang="ts">
  // The section "Betrifft" of the detail: the places in code the task names (`code:`), loaded only for a task that
  // names some (`Detail.svelte`, a chunk of its own; its few words stand here, not in the language files). The engine
  // resolves each place and the hub says whether it opens (`GET code`): per repo a chip with its link to GitHub, below
  // it the places with "In docmap" (the generated page of the repo at the node, opened by the hub) where the map names
  // the place and this machine has the page, the mark "outdated" where the map no longer names it, and the file on
  // GitHub. The web variant and a phone have no `open`: there it is the list and GitHub only. The kit draws it
  // (`appkit-ui/CodePlaces.svelte`, with the link checks); the app loads, shows a failure and gives the words.
  import type { App } from '../lib/app.svelte';
  import { ApiError, type CodePlacesAnswer } from '../lib/api';
  import KitCodePlaces from 'appkit-ui/CodePlaces.svelte';

  let { app, task }: { app: App; task: { id: string; code?: readonly string[] } } = $props();

  const words = $derived(
    app.lang === 'de'
      ? {
          title: 'Betrifft',
          repo: (name: string) => `Repo ${name}`,
          github: 'GitHub',
          githubHint: 'Öffnet das Repo auf GitHub in einem neuen Tab',
          file: 'Datei',
          fileHint: 'Öffnet die Datei auf GitHub in einem neuen Tab',
          docmap: 'In docmap',
          docmapHint: 'Öffnet die Karte des Repos (docmap) an dieser Stelle im Browser',
          stale: 'veraltet',
          staleHint: 'Die Karte des Repos (docmap) kennt diese Stelle nicht mehr: verschoben, umbenannt oder entfernt?',
          failed: 'Die Stellen im Code konnten nicht gelesen werden.',
        }
      : {
          title: 'Affects',
          repo: (name: string) => `Repo ${name}`,
          github: 'GitHub',
          githubHint: 'Opens the repo on GitHub in a new tab',
          file: 'File',
          fileHint: 'Opens the file on GitHub in a new tab',
          docmap: 'In docmap',
          docmapHint: 'Opens the map of the repo (docmap) at this place in the browser',
          stale: 'outdated',
          staleHint: 'The map of the repo (docmap) no longer knows this place: moved, renamed or gone?',
          failed: 'The places in code could not be read.',
        },
  );

  let found = $state<CodePlacesAnswer | null>(null);
  let failed = $state(false);
  // Asked again when the task or its places change (a new list after an edit).
  const key = $derived(`${task.id}\n${(task.code ?? []).join('\n')}`);
  $effect(() => {
    void key;
    const id = task.id;
    if ((task.code ?? []).length === 0) {
      found = null;
      failed = false;
      return;
    }
    let current = true;
    app.env.hub.codePlaces(id).then(
      (answer) => {
        if (!current) return;
        found = answer;
        failed = false;
      },
      () => {
        if (!current) return;
        found = null;
        failed = true;
      },
    );
    return () => {
      current = false;
    };
  });


  async function open(place: string): Promise<void> {
    try {
      await app.env.hub.openCodePlace(task.id, place);
    } catch (error) {
      app.say('error', 'editor.failed', { message: error instanceof ApiError ? error.message : '' });
    }
  }
</script>

{#if found && found.places.length > 0}
  <KitCodePlaces places={found.places} labels={words} onopen={(place) => void open(place)} />
{:else if failed}
  <p class="note" role="status" data-code-failed>{words.failed}</p>
{/if}

<style>
  .note {
    color: var(--muted);
    font-size: 0.85rem;
  }
</style>
