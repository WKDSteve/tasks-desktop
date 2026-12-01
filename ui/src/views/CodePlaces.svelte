<script lang="ts">
  // The section "Betrifft" of the detail: the places in code the task names (`code:`), loaded only for a task that
  // names some (`Detail.svelte`, a chunk of its own; its few words stand here, not in the language files). The engine
  // resolves each place and the hub says whether it opens (`GET code`): per repo a chip with its link to GitHub, below
  // it the places with "In docmap" (the generated page of the repo at the node, opened by the hub) where the map names
  // the place and this machine has the page, the mark "outdated" where the map no longer names it, and the file on
  // GitHub. The web variant and a phone have no `open`: there it is the list and GitHub only.
  import type { App } from '../lib/app.svelte';
  import { ApiError, type CodePlacesAnswer } from '../lib/api';
  import { byRepo, fileHref, placeLabel } from '../lib/codePlaces';
  import { markHidden } from '../lib/text';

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

  const repos = $derived(found ? byRepo(found.places) : []);

  async function open(place: string): Promise<void> {
    try {
      await app.env.hub.openCodePlace(task.id, place);
    } catch (error) {
      app.say('error', 'editor.failed', { message: error instanceof ApiError ? error.message : '' });
    }
  }
</script>

{#if repos.length > 0}
  <section class="code-places" aria-label={words.title} data-code-places>
    <h3>{words.title}</h3>
    {#each repos as group (group.repo)}
      <div class="repo" role="group" aria-label={words.repo(group.repo)} data-code-repo={group.repo}>
        <div class="repo-head">
          <span class="chip" translate="no">{markHidden(group.repo)}</span>
          {#if group.github}
            <a href={group.github} target="_blank" rel="noopener noreferrer" data-hint={words.githubHint} data-code-github
              >{words.github}</a
            >
          {/if}
        </div>
        <ul>
          <!-- by position: a list edited by hand may name a place twice -->
          {#each group.places as place, i (i)}
            {@const file = place.path === '' ? null : fileHref(place.github_file)}
            <li data-code-place={place.place}>
              <code translate="no">{markHidden(placeLabel(place))}</code>
              {#if place.docmap === 'stale'}
                <!-- focusable: its hint says what "outdated" means, on hover and on focus -->
                <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                <span class="stale" tabindex="0" data-hint={words.staleHint} data-code-stale>{words.stale}</span>
              {/if}
              {#if place.open}
                <button type="button" data-hint={words.docmapHint} data-code-open onclick={() => void open(place.place)}
                  >{words.docmap}</button
                >
              {/if}
              {#if file}
                <a href={file} target="_blank" rel="noopener noreferrer" data-hint={words.fileHint} data-code-file>{words.file}</a>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/each}
  </section>
{:else if failed}
  <p class="note" role="status" data-code-failed>{words.failed}</p>
{/if}

<style>
  .code-places {
    margin: 0.4rem 0 0;
  }
  h3 {
    margin: 0 0 0.3rem;
    font-size: 0.9rem;
  }
  .repo {
    margin: 0 0 0.4rem;
  }
  .repo-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  .chip {
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    padding: 0 0.5rem;
    font-weight: 600;
  }
  ul {
    list-style: none;
    margin: 0.2rem 0 0;
    padding: 0 0 0 0.8rem;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.5rem;
    min-height: 1.6rem;
    overflow-wrap: anywhere;
  }
  .stale {
    color: var(--warn);
    border: 1px solid var(--warn);
    border-radius: var(--radius);
    padding: 0 0.3rem;
    font-size: 0.8rem;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.1rem 0.5rem;
    min-height: 1.5rem;
    cursor: pointer;
  }
  .note {
    color: var(--muted);
    font-size: 0.85rem;
  }
</style>
