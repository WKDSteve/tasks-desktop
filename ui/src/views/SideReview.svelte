<script lang="ts">
  // The sections of the side bar of the area Review, by the view beside it: the statistics have the period of the
  // history, the field they are cut up by and the areas of the one filter (Acceptance has those too); the finished
  // tasks and the decisions ask the engine for one period and one area.
  import type { App } from '../lib/app.svelte';
  import { areaOptions, areasNote } from '../lib/areaOptions';
  import { decisionTexts } from '../lib/decisionTexts';
  import { PERIODS } from '../lib/decisions';
  import { areaLabel } from '../lib/filter';
  import { PRESETS, type Preset } from '../lib/finished';
  import { translate, type Key } from '../lib/i18n';
  import type { SideId } from '../lib/sideBar';
  import CheckRows from './CheckRows.svelte';
  import HistoryPeriod from './HistoryPeriod.svelte';
  import SideRows from './SideRows.svelte';
  import StatsCut from './StatsCut.svelte';

  let { app, section }: { app: App; section: SideId; onopened?: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const nameOf = (name: string): string => (app.shortAreas ? areaLabel(name, app.allAreaNames) : name);
  const every = $derived({ id: '', title: t('nav.all') });
  // The areas with a decision, and the one chosen although it has none any more.
  const decided = $derived([...new Set([...Object.keys(app.decisionsOpen), ...(app.decisionsArea ? [app.decisionsArea] : [])])].toSorted());
  const prefs = $derived(app.finishedPrefs);
</script>

{#if section === 'cut'}
  <div class="part"><StatsCut {app} /></div>
{:else if section === 'period'}
  <div class="part">
    {#if app.view === 'done'}
      <label class="field" data-hint={t('hint.form.period')}
        ><span class="sr-only">{t('done.period')}</span>
        <select value={prefs.preset} data-done-period onchange={(e) => app.setFinishedPrefs({ ...prefs, preset: e.currentTarget.value as Preset })}>
          {#each PRESETS as p (p)}<option value={p}>{t(`done.preset.${p}` as Key)}</option>{/each}
        </select>
      </label>
      {#if prefs.preset === 'custom'}
        <label class="field" data-hint={t('hint.form.period.from')}
          >{t('done.from')} <input type="date" value={prefs.from} oninput={(e) => app.setFinishedPrefs({ ...prefs, from: e.currentTarget.value })} /></label
        >
        <label class="field" data-hint={t('hint.form.period.to')}
          >{t('done.to')} <input type="date" value={prefs.to} oninput={(e) => app.setFinishedPrefs({ ...prefs, to: e.currentTarget.value })} /></label
        >
      {/if}
    {:else if app.view === 'decisions'}
      <label class="field" data-hint={decisionTexts.t(app.lang, 'decisions.hint.period')}
        ><span class="sr-only">{t('done.period')}</span>
        <select bind:value={app.decisionsPeriod} data-decisions-period>
          {#each PERIODS as p (p)}<option value={p}>{decisionTexts.t(app.lang, `decisions.period.${p || 'all'}`)}</option>{/each}
        </select>
      </label>
    {:else}
      <HistoryPeriod {app} />
    {/if}
  </div>
{:else if app.view === 'done'}
  <SideRows
    {app}
    label={t('nav.areas')}
    rows={[every, ...app.allAreaNames.map((name) => ({ id: name, title: nameOf(name) }))]}
    current={app.doneArea ?? ''}
    onpick={(id) => (app.doneArea = id === '' ? undefined : id)}
  />
{:else if app.view === 'decisions'}
  <SideRows
    {app}
    label={t('nav.areas')}
    rows={[every, ...decided.map((name) => ({ id: name, title: nameOf(name), suffix: String(app.decisionsOpen[name] ?? 0) }))]}
    current={app.decisionsArea}
    onpick={(id) => (app.decisionsArea = id)}
  />
{:else}
  <CheckRows
    label={t('nav.areas')}
    options={areaOptions(app)}
    selected={app.filter.areas}
    onchange={(areas) => (app.filter = { ...app.filter, areas })}
    note={areasNote(app)}
    searchLabel={t('multi.search')}
    resetLabel={t('multi.reset')}
    hint={t('hint.ui.list.areas')}
    searchHint={t('hint.ui.side.search')}
  />
{/if}

<style>
  .part {
    display: grid;
    /* not wider than the side bar, however long an option of a select is */
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;
    padding: 0.1rem 0.6rem 0.6rem;
  }
  .field {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.15rem;
    min-inline-size: 0;
    font-size: 0.85rem;
  }
  select,
  input {
    max-inline-size: 100%;
  }
</style>
