<script lang="ts">
  // The card "Effort and value" of the statistics: a table of the open tasks the filter keeps, the values as rows and
  // the efforts as columns, each cell with its number and a tint of one colour that follows it. A cell opens its tasks
  // in the list. The counting is `lib/statsGrid.ts`.
  import Info from 'appkit-ui/Info.svelte';
  import type { App } from '../lib/app.svelte';
  import { translate } from '../lib/i18n';
  import type { CardTable } from '../lib/statsExport';
  import { countAt, stepOf, worthFilter, worthOf } from '../lib/statsGrid';
  import { gridText, type GridKey } from '../lib/statsGridTexts';
  import { gridSvgOf } from '../lib/statsSvg';
  import { bucketLabel } from '../lib/statsWords';
  import StatsCard from './StatsCard.svelte';

  let { app }: { app: App } = $props();
  const t = (key: GridKey, params: Record<string, string | number> = {}) => gridText(app.lang, key, params);

  const tasks = $derived(app.shown);
  const grid = $derived(worthOf(tasks, app.ranges));
  const effortName = (effort: string): string => bucketLabel(app.lang, 'effort', effort);
  let table: HTMLTableElement | undefined = $state();
  let section: HTMLElement | undefined = $state();

  function open(effort: string, value: number): void {
    app.openStatsInList(worthFilter(app.filter, tasks, app.ranges.efforts, effort, value));
  }

  function tables(): CardTable[] {
    return [
      {
        title: t('worth.title'),
        headers: [`${t('worth.value')} / ${t('worth.effort')}`, ...grid.efforts.map(effortName)],
        rows: grid.values.map((value) => [String(value), ...grid.efforts.map((effort) => String(countAt(grid, effort, value)))]),
      },
      ...(grid.without > 0 ? [{ title: t('left.what'), headers: [t('left.what')], rows: [[t('worth.without', { n: grid.without })]] }] : []),
    ];
  }

  function svg(): string | null {
    return table && section ? gridSvgOf(table, getComputedStyle(section).backgroundColor, t('worth.title')) : null;
  }
</script>

<StatsCard {app} card="worth" title={t('worth.title')} {tables} svg={tasks.length > 0 ? svg : undefined} bind:section>
  {#snippet head()}
    <Info hint={t('worth.hint')} label={translate(app.lang, 'hint.about', { what: t('worth.title') })} />
  {/snippet}
  {#if tasks.length === 0}
    <p class="note" role="status">{translate(app.lang, 'stats.empty')}</p>
  {:else}
    <table aria-labelledby="stats-worth" bind:this={table}>
      <thead>
        <tr>
          <th scope="col" rowspan="2">{t('worth.value')}</th>
          <th scope="colgroup" colspan={grid.efforts.length}>{t('worth.effort')}</th>
        </tr>
        <tr>
          {#each grid.efforts as effort (effort)}<th scope="col">{effortName(effort)}</th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each grid.values as value (value)}
          <tr>
            <th scope="row">{value}</th>
            {#each grid.efforts as effort (effort)}
              {@const n = countAt(grid, effort, value)}
              <td>
                {#if n > 0}
                  <button
                    type="button"
                    class="cell step-{stepOf(n, grid.most)}"
                    data-cell="{effort}-{value}"
                    aria-label={t('worth.cell', { effort: effortName(effort), value, n })}
                    onclick={() => open(effort, value)}>{n}</button
                  >
                {:else}
                  <span class="cell zero">0</span>
                {/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
    {#if grid.without > 0}<p class="note" data-note="worth-without">{t('worth.without', { n: grid.without })}</p>{/if}
  {/if}
</StatsCard>

<style>
  table {
    inline-size: 100%;
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 2px;
    font-variant-numeric: tabular-nums;
  }
  th {
    padding: 0.15rem;
    color: var(--muted);
    font-size: 0.85rem;
    font-weight: 400;
    text-align: center;
    overflow-wrap: anywhere;
  }
  td {
    padding: 0;
  }
  .cell {
    display: grid;
    place-items: center;
    inline-size: 100%;
    min-block-size: 2.2rem;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    font-variant-numeric: tabular-nums;
  }
  button.cell {
    cursor: pointer;
  }
  button.cell:hover {
    outline: 2px solid var(--text);
    outline-offset: -2px;
  }
  .zero {
    background: none;
    color: var(--muted);
  }
  .step-1 {
    background: color-mix(in srgb, var(--accent) 10%, var(--surface));
  }
  .step-2 {
    background: color-mix(in srgb, var(--accent) 20%, var(--surface));
  }
  .step-3 {
    background: color-mix(in srgb, var(--accent) 30%, var(--surface));
  }
  .step-4 {
    background: color-mix(in srgb, var(--accent) 40%, var(--surface));
  }
  @media (hover: none), (any-pointer: coarse) {
    .cell {
      min-block-size: 44px;
    }
  }
  .note {
    margin: 0.5rem 0 0;
    color: var(--muted);
    font-size: 0.85rem;
  }
</style>
