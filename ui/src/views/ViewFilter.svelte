<script lang="ts">
  // The filter of a view (the statistics, the plan, the calendars, the timeline): the filter bar of the list (FilterBar:
  // search, quick filters, "More filters", the chips), in a fold of its own, remembered per view. The statistics start
  // unfolded, the others folded. It is the one filter of the page, so what is chosen here holds in the list and the
  // other way round. Folded, one line says how many tasks are counted, and the strip of the other views (FilterNote)
  // names what is on. What only the list needs (the order, the areas set apart, the finished tasks below the list,
  // the export of the rows) is not here: the statistics count, they have no rows to order or export. The saved filters
  // are (they come with the bar): a filter saved in one view is loaded in any other.
  import type { App, FilterView } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import FilterBar from './FilterBar.svelte';
  import FilterNote from './FilterNote.svelte';

  let { app, view = 'stats' }: { app: App; view?: FilterView | 'stats' } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const open = $derived(app.filterOpen(view));
  const countKey: Key = $derived(view === 'stats' ? 'stats.filter.count' : view === 'plan' ? 'view.filter.count.plan' : 'view.filter.count');
</script>

<section class="filter" aria-label={t(`view.filter.label.${view}`)}>
  <div class="head">
    <button
      type="button"
      class="fold"
      aria-expanded={open}
      aria-controls={open ? `${view}-filter-body` : undefined}
      data-hint={t(view === 'stats' ? 'hint.stats.filter' : 'hint.view.filter')}
      onclick={() => app.setFilterOpen(view, !open)}
      ><span class="chevron" aria-hidden="true">{open ? '▾' : '▸'}</span>{t('stats.filter')}</button
    >
    <!-- A live region only while the bar is unfolded: folded, the strip below says the same numbers and is one. -->
    <span class="count" role={open ? 'status' : undefined} data-testid="{view}-filter-count"
      >{t(countKey, { shown: app.shown.length, total: app.tasks.length })}</span
    >
  </div>
  {#if open}
    <div id="{view}-filter-body" class="body">
      <FilterBar {app} />
    </div>
  {/if}
</section>
{#if !open}
  <FilterNote {app} plan={view === 'plan'} />
{/if}

<style>
  .filter {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.8rem;
    padding: 0.35rem 0.6rem;
    font-size: 0.9rem;
  }
  .fold {
    display: inline-flex;
    align-items: baseline;
    gap: 0.35rem;
    padding: 0.1rem 0.3rem;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .chevron {
    color: var(--muted);
  }
  .count {
    color: var(--muted);
  }
  .body {
    border-top: 1px solid var(--border);
  }
  /* The last line of the bar is the edge of the card. */
  .body > :global(:last-child) {
    border-bottom: 0;
  }
</style>
