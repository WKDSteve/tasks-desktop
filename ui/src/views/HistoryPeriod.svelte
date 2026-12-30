<script lang="ts">
  // The period the history of the statistics is drawn of: in the side bar (SideReview), and in the card itself where a
  // window shows one card alone (no side bar there).
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { HISTORY_PERIODS, type HistoryPeriod, type HistoryPrefs } from '../lib/statsHistory';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const prefs = $derived(app.statsHistory);
  const choose = (patch: Partial<HistoryPrefs>): void => app.setStatsHistory({ ...prefs, ...patch });
</script>

<div class="bar">
  <label class="field" data-hint={t('hint.form.stats.history.period')}
    >{t('stats.history')}
    <select value={prefs.period} data-history-period onchange={(e) => choose({ period: e.currentTarget.value as HistoryPeriod })}>
      {#each HISTORY_PERIODS as period (period)}
        <option value={period}>{t(`stats.history.period.${period}` as Key)}</option>
      {/each}
    </select>
  </label>
  {#if prefs.period === 'custom'}
    <label class="field" data-hint={t('hint.form.period.from')}
      >{t('done.from')} <input type="date" value={prefs.since} oninput={(e) => choose({ since: e.currentTarget.value })} /></label
    >
    <label class="field" data-hint={t('hint.form.period.to')}
      >{t('done.to')} <input type="date" value={prefs.until} oninput={(e) => choose({ until: e.currentTarget.value })} /></label
    >
  {/if}
</div>

<style>
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.75rem;
  }
  .field {
    display: grid;
    gap: 0.15rem;
    min-inline-size: 0;
    font-size: 0.85rem;
  }
  select,
  input {
    max-inline-size: 100%;
  }
</style>
