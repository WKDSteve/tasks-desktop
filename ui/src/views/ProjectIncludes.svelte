<script lang="ts">
  // What an overview project includes (capability `project_includes`): the projects it names, in the order of its file,
  // each with its status and how far its learning paths are, and the sum of everything below it. The engine counts
  // (`includes[].paths_*`, `with_included`; rule WEB-13): the sum is not that of the rows, a path below two of them
  // counts once. Nothing is drawn for a project that names none, nor with an engine without the capability.
  import type { App } from '../lib/app.svelte';
  import Info from 'appkit-ui/Info.svelte';
  import { translate, type Key } from '../lib/i18n';
  import type { Project } from '../lib/projects';
  import { markHidden } from '../lib/text';

  let { app, project }: { app: App; project: Project } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  type Paths = { paths_total?: number; paths_done?: number; paths_percent?: number };

  // Only an open project has a page: a finished one is in no list of the snapshot, its row says its state alone.
  const open = $derived(new Set(app.projects.map((p) => p.id)));

  function statusText(status: string | undefined): string {
    if (status === undefined) return '';
    return status === 'done' ? t('plan.finished_mark') : t(`plan.status.${status}` as Key);
  }
</script>

{#snippet figures(of: Paths, name: string)}
  {#if of.paths_total !== undefined}
    {@const text = t('project.includes_paths', { done: of.paths_done ?? 0, total: of.paths_total, pct: of.paths_percent ?? 0 })}
    <span
      class="bar"
      role="meter"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={of.paths_percent ?? 0}
      aria-valuetext={text}
      aria-label={name}><span class="fill" style:width={`${of.paths_percent ?? 0}%`}></span></span
    >
    <span class="muted small">{text}</span>
  {:else}
    <span class="muted small">{t('project.includes_no_paths')}</span>
  {/if}
{/snippet}

{#if project.includes}
  <section class="card" aria-label={t('project.includes')}>
    <h3 class="eyebrow">
      {t('project.includes')} ({project.includes.length})
      <Info hint={t('hint.project.includes')} label={t('hint.about', { what: t('project.includes') })} />
    </h3>
    {#if project.with_included}
      <div class="row sum" data-sum>
        <span class="name">{t('project.includes_sum')}</span>
        {@render figures(project.with_included, t('project.includes_sum'))}
      </div>
    {/if}
    <ul>
      {#each project.includes as part (part.id)}
        {@const name = markHidden(part.title ?? part.id)}
        <li class="row" data-part={part.id} data-kind={part.kind}>
          <span class="name">
            {#if open.has(part.id)}
              <button type="button" class="link" onclick={() => app.openProject(part.id)}>{name}</button>
            {:else}
              <span>{name}</span>
            {/if}
            {#if part.kind === 'unknown'}
              <span class="tag warn" data-hint={t('hint.project.includes_unknown')}>{t('project.includes_unknown')}</span>
            {:else if part.status}
              <span class="tag">{statusText(part.status)}</span>
            {/if}
          </span>
          {#if part.kind !== 'unknown'}{@render figures(part, name)}{/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.9rem 1rem;
  }
  .eyebrow {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    margin: 0 0 0.5em;
  }
  ul {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  /* The name, the bar and the figures below each other in columns; on a narrow page the figures go under the name. */
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(6rem, 14rem) minmax(0, 14rem);
    align-items: center;
    gap: 0.2rem 0.75rem;
    padding: 0.35rem 0;
    border-top: 1px solid var(--border);
  }
  .sum {
    border-top: 0;
    font-weight: 600;
  }
  .name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .bar {
    height: 0.45rem;
    border-radius: 999px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--ok);
  }
  .small {
    font-size: 0.8rem;
    font-weight: 400;
  }
  .muted {
    color: var(--muted);
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    text-align: start;
  }
  .tag {
    font-size: 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 0.35rem;
  }
  .tag.warn {
    border-style: dashed;
  }
  @media (max-width: 40rem) {
    .row {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .name {
      grid-column: 1 / -1;
    }
  }
</style>
