<script lang="ts">
  // The boards among the files of a task, a plan or a project, as the engine lists them (`assets`): a board drawn on the
  // page's own surface is `assets/boards/<name>.ink.json`, and ✎ opens it there again, saved on the version it read
  // (`BoardEditor`, a chunk of its own). A preview alone (`.svg`, `.png` of a board made elsewhere) offers nothing to
  // draw on.
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import Lazy from './Lazy.svelte';

  let { app, owner, id, assets }: { app: App; owner: 'task' | 'plan' | 'project'; id: string; assets: readonly string[] } = $props();

  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  /** The names of the boards that can be drawn on, sorted, each once. */
  const names = $derived(
    [...new Set(assets.flatMap((a) => /^assets\/boards\/([^/]+)\.ink\.json$/.exec(a)?.[1] ?? []))]
      .filter((n) => !n.includes('..'))
      .toSorted(),
  );
  const canDraw = $derived(app.canAttach && !app.readOnly);
  let open = $state<string | null>(null);
</script>

{#if canDraw && names.length > 0}
  <ul class="boards" aria-label={t('minutes.kind.board')}>
    {#each names as name (name)}
      <li data-board={name}>
        <span translate="no">{name}</span>
        <!-- Not disabled while its board is open: the dialog gives the focus back to this button when it closes. -->
        <button type="button" class="small" aria-label={t('minutes.board.edit', { name })} title={t('minutes.board.edit', { name })} onclick={() => (open = open ?? name)}
          >✎</button
        >
      </li>
    {/each}
  </ul>
{/if}
{#if open !== null}
  {#key open}
    <Lazy {app} load={() => import('./BoardEditor.svelte')} words={false} extra={{ owner, id, name: open, onclose: () => (open = null) }} onfailed={() => (open = null)} />
  {/key}
{/if}

<style>
  .boards {
    list-style: none;
    margin: 0.1rem 0 0;
    padding: 0;
    display: grid;
    gap: 0.2rem;
  }
  li {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    overflow-wrap: anywhere;
  }
  .small {
    padding: 0.05rem 0.4rem;
  }
</style>
