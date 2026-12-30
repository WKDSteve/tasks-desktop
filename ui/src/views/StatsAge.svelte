<script lang="ts">
  // The card "Age of the open tasks" of the statistics: a bar per class of age, reckoned from the day a task was made,
  // over the tasks the filter keeps. The classes are of unequal length, so words name them and no axis of time does. A
  // bar opens its tasks in the list. The counting is `lib/statsGrid.ts`.
  import Info from 'appkit-ui/Info.svelte';
  import type { App } from '../lib/app.svelte';
  import { translate } from '../lib/i18n';
  import type { CardTable } from '../lib/statsExport';
  import { ageFilter, agesOf } from '../lib/statsGrid';
  import { ageText, gridText, type GridKey } from '../lib/statsGridTexts';
  import { barsSvgOf } from '../lib/statsSvg';
  import StatsCard from './StatsCard.svelte';

  let { app }: { app: App } = $props();
  const t = (key: GridKey, params: Record<string, string | number> = {}) => gridText(app.lang, key, params);

  const tasks = $derived(app.shown);
  const ages = $derived(agesOf(tasks, app.today));
  const most = $derived(Math.max(1, ...ages.rows.map((r) => r.count)));
  let chart: HTMLElement | undefined = $state();
  let section: HTMLElement | undefined = $state();

  function tables(): CardTable[] {
    return [
      {
        title: t('age.title'),
        headers: [t('age.age'), translate(app.lang, 'stats.total')],
        rows: ages.rows.map((r) => [ageText(app.lang, r.id), String(r.count)]),
      },
      ...(ages.without > 0 ? [{ title: t('left.what'), headers: [t('left.what')], rows: [[t('age.without', { n: ages.without })]] }] : []),
    ];
  }

  function svg(): string | null {
    return chart && section ? barsSvgOf(chart, getComputedStyle(section).backgroundColor, t('age.title'), (el) => el.textContent) : null;
  }
</script>

{#snippet bar(name: string, count: number)}
  <span class="area">{name}</span>
  <span class="track">{#if count > 0}<span class="seg" style:inline-size="{(count / most) * 100}%"></span>{/if}</span>
  <span class="total">{count}</span>
{/snippet}

<StatsCard {app} card="age" title={t('age.title')} {tables} svg={tasks.length > 0 ? svg : undefined} bind:section>
  {#snippet head()}
    <Info hint={t('age.hint')} label={translate(app.lang, 'hint.about', { what: t('age.title') })} />
  {/snippet}
  {#if tasks.length === 0}
    <p class="note" role="status">{translate(app.lang, 'stats.empty')}</p>
  {:else}
    <ul aria-labelledby="stats-age" bind:this={chart}>
      {#each ages.rows as row (row.id)}
        {@const name = ageText(app.lang, row.id)}
        <li>
          {#if row.count > 0}
            <button
              type="button"
              class="row"
              data-age={row.id}
              aria-label={t('age.row', { age: name, n: row.count })}
              onclick={() => app.openStatsInList(ageFilter(app.filter, row.span))}>{@render bar(name, row.count)}</button
            >
          {:else}
            <div class="row">{@render bar(name, 0)}</div>
          {/if}
        </li>
      {/each}
    </ul>
    {#if ages.without > 0}<p class="note" data-note="age-without">{t('age.without', { n: ages.without })}</p>{/if}
  {/if}
</StatsCard>

<style>
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: grid;
    grid-template-columns: 7.5rem minmax(0, 1fr) 2.5rem;
    align-items: center;
    gap: 0.6rem;
    inline-size: 100%;
    min-block-size: 2rem;
    padding: 0.2rem 0;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--text);
    font: inherit;
  }
  button.row {
    cursor: pointer;
  }
  button.row:hover {
    background: var(--surface-2);
  }
  .area {
    text-align: end;
  }
  .track {
    display: block;
    min-inline-size: 0;
  }
  .seg {
    /* the paint of a bar of the statistics (StatsView) reads this */
    --seg: var(--accent);
    display: block;
    block-size: 1.2rem;
    min-inline-size: 3px;
    border-radius: 3px;
  }
  .total {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    text-align: start;
  }
  @media (hover: none), (any-pointer: coarse) {
    .row {
      min-block-size: 44px;
    }
  }
  .note {
    margin: 0.5rem 0 0;
    color: var(--muted);
    font-size: 0.85rem;
  }
</style>
