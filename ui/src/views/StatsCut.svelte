<script lang="ts">
  // The field the statistics are cut up by, and the order of the areas. It stands in the side bar beside the views of
  // the statistics (SideReview), and in the card itself where a window shows one card alone (no side bar there).
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { STAT_DIMS, STAT_SORTS } from '../lib/stats';
  import { dimHint } from '../lib/statsWords';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
</script>

<div class="cut">
  <div class="dims" role="group" aria-label={t('stats.by')}>
    {#each STAT_DIMS as dim (dim)}
      <button
        type="button"
        class="dim"
        aria-pressed={app.statsDim === dim}
        data-dim={dim}
        data-hint={dimHint(app.lang, dim)}
        onclick={() => app.setStats(dim, app.statsSort)}>{t(`stats.dim.${dim}` as Key)}</button
      >
    {/each}
  </div>
  <label class="sort" data-hint={t('hint.form.stats.sort')}>
    <span>{t('stats.sort')}</span>
    <select value={app.statsSort} onchange={(e) => app.setStats(app.statsDim, e.currentTarget.value as (typeof STAT_SORTS)[number])}>
      {#each STAT_SORTS as sort (sort)}
        <option value={sort}>{t(`stats.sort.${sort}` as Key)}</option>
      {/each}
    </select>
  </label>
</div>

<style>
  .cut {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }
  .dims {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem;
  }
  .dim {
    padding: 0.15rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--text);
    cursor: pointer;
  }
  .dim[aria-pressed='true'] {
    border-color: var(--accent);
    font-weight: 600;
  }
  .sort {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.4rem;
    color: var(--muted);
  }
  select {
    max-inline-size: 100%;
  }
</style>
