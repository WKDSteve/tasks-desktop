<script lang="ts">
  // The card "Sums per area" of the statistics: the open tasks that match the filter, summed up by area as the engine
  // reckons them (`list` with `group_by` `area`, capability `list_query`): how many, how many days of effort, and from
  // how many tasks with an effort. The page asks with the words of the filter the engine's list takes (`areaSums.ts`)
  // and says when the filter holds more than those words carry; it reckons no sum of days itself.
  import type { App } from '../lib/app.svelte';
  import { sumsOf, sumsTotal, type AreaSum } from '../lib/areaSums';
  import { areaLabel } from '../lib/filter';
  import { translate, type Key } from '../lib/i18n';
  import type { CardTable } from '../lib/statsExport';
  import { markHidden } from '../lib/text';
  import StatsCard from './StatsCard.svelte';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const sums = $derived(sumsOf(app.filter));
  // Asked again when the words change or the vault does; a change of the filter the words do not carry asks nothing.
  const asked = $derived(JSON.stringify(sums.query));
  let rows = $state.raw<AreaSum[] | null>(null);
  let failed = $state(false);

  $effect(() => {
    const query = JSON.parse(asked) as typeof sums.query;
    void app.snapshot?.rev;
    const controller = new AbortController();
    app.env.hub
      .listGroups(query, controller.signal)
      .then((doc) => {
        // An answer to words that have changed since (already on its way when it was called off) is not shown.
        if (controller.signal.aborted) return;
        rows = doc.groups ?? [];
        failed = false;
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        rows = null;
        failed = true;
      });
    return () => controller.abort();
  });

  const total = $derived(rows === null ? null : sumsTotal(rows));
  const nameOf = (area: string): string => markHidden(areaLabel(area, app.allAreaNames));
  const days = (n: number): string => t('stats.sums.days_of', { days: n.toLocaleString(app.lang) });
  const exportArea = (area: string): string => (app.areaMayLeave(area) ? nameOf(area) : t('stats.card.hidden_area'));

  function tables(): CardTable[] {
    if (rows === null || total === null) return [];
    const headers = [t('stats.area'), t('stats.sums.tasks'), t('stats.sums.days'), t('stats.sums.with_effort')];
    const line = (area: string, s: AreaSum) => [area, String(s.count), String(s.days), String(s.with_effort)];
    return [{ headers, rows: [...rows.map((r) => line(exportArea(r.area), r)), line(t('stats.all_areas'), total)] }];
  }
</script>

<StatsCard {app} card="sums" title={t('stats.sums')} {tables}>
  {#if sums.left.length > 0}
    <p class="note" data-note="sums-left">{t('stats.sums.left')}</p>
  {/if}
  {#if failed}
    <p class="note" role="status">{t('stats.sums.failed')}</p>
  {:else if rows !== null && total !== null}
    {#if rows.length === 0}
      <p class="note" role="status">{t('stats.sums.none')}</p>
    {:else}
      <!-- A narrow window scrolls the table in its own box, which the keyboard can reach. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="scroll" tabindex="0">
        <table aria-labelledby="stats-sums" data-sums>
          <thead>
            <tr>
              <th scope="col">{t('stats.area')}</th>
              <th scope="col" class="num">{t('stats.sums.tasks')}</th>
              <th scope="col" class="num">{t('stats.sums.days')}</th>
            </tr>
          </thead>
          <tbody>
            {#each rows as row (row.area)}
              <tr>
                <th scope="row">{nameOf(row.area)}</th>
                <td class="num">{row.count}</td>
                <td class="num">{days(row.days)} <span class="from">{t('stats.sums.from', { n: row.with_effort })}</span></td>
              </tr>
            {/each}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{t('stats.all_areas')}</th>
              <td class="num">{total.count}</td>
              <td class="num">{days(total.days)} <span class="from">{t('stats.sums.from', { n: total.with_effort })}</span></td>
            </tr>
          </tfoot>
        </table>
      </div>
    {/if}
  {/if}
</StatsCard>

<style>
  .note {
    margin: 0 0 0.5rem;
    color: var(--muted);
  }
  .scroll {
    overflow-x: auto;
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th,
  td {
    padding: 0.25rem 0.6rem;
    border-bottom: 1px solid var(--line);
    text-align: left;
    white-space: nowrap;
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .from {
    color: var(--muted);
  }
  tbody tr:hover,
  tbody tr:focus-within {
    background: var(--surface-2);
  }
  tfoot th,
  tfoot td {
    border-bottom: 0;
    border-top: 2px solid var(--line);
  }
</style>
