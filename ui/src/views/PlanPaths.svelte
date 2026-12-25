<script lang="ts">
  // The learning paths of the chosen plan (capability `path_plan`): a line of their own under the stages of the plan,
  // apart from its tasks and their figures. Every figure is the engine's (`plans[].learning_paths`), also which open path
  // belongs to an earlier stage: a hint, nothing waits for it. Only the titles are read from the list of the paths.
  import { untrack } from 'svelte';
  import Info from 'appkit-ui/Info.svelte';
  import type { App } from '../lib/app.svelte';
  import type { PathEntry, Snapshot } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';

  let { app, paths }: { app: App; paths: NonNullable<NonNullable<Snapshot['plans']>[number]['learning_paths']> } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  // The entries by id. Until they are read (or when they cannot be) a path is named by its id.
  let entries = $state.raw<ReadonlyMap<string, PathEntry>>(new Map());
  $effect(() => {
    // a write or a change of the vault brings a new snapshot, and may have renamed a path
    void app.snapshot;
    if (paths.open.length === 0) return;
    const abort = new AbortController();
    untrack(() => app.paths(abort.signal)).then(
      (answer) => {
        if (!abort.signal.aborted) entries = new Map(answer.items.map((entry) => [entry.id, entry]));
      },
      () => undefined,
    );
    return () => abort.abort();
  });
  const titleOf = (id: string): string => markHidden(entries.get(id)?.title ?? id);
  const phaseOf = (id: string): string => markHidden(entries.get(id)?.phase ?? '');
</script>

<div class="plan-paths" data-plan-paths>
  <p class="row">
    <span class="label">{t('plan.paths')}</span>
    <span data-plan-paths-progress>{t('plan.paths.progress', { done: paths.done, total: paths.total, percent: paths.percent })}</span>
    {#each paths.open as id (id)}
      <button type="button" class="chip" data-path={id} aria-label={t('plan.paths.open', { path: titleOf(id) })} onclick={() => app.openPath(id)}
        >{titleOf(id)}{#if phaseOf(id) !== ''}<span class="phase">{phaseOf(id)}</span>{/if}</button
      >
    {/each}
    <Info hint={t('hint.plan.paths')} label={t('hint.about', { what: t('plan.paths') })} />
  </p>
  {#if paths.earlier.length > 0}
    <p class="earlier" data-plan-paths-earlier>{t('plan.paths.earlier', { paths: paths.earlier.map(titleOf).join(', ') })}</p>
  {/if}
</div>

<style>
  .plan-paths {
    display: grid;
    gap: 0.25rem;
  }
  p {
    margin: 0;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  .label,
  .earlier,
  .phase {
    color: var(--muted);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 1.6rem;
    max-width: 100%;
    padding: 0.1rem 0.5rem;
    font: inherit;
    color: var(--text);
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow-wrap: anywhere;
    text-align: start;
    cursor: pointer;
  }
</style>
