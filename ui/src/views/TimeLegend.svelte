<script lang="ts">
  // The legend of the calendar entries that are no meetings: the colour is the category (as the engine groups the
  // types), the mark tells the types of a category apart. The words come from the engine's lists (`time_types`).
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { categoryLabel, colourClass, infoOf, markOf, offeredGroups, typeLabel, typeWords } from '../lib/timeTypes';
  import { timeTypesTexts } from '../lib/timeTypesTexts';
  import TimeTypesNote from './TimeTypesNote.svelte';

  // `study`: the private study time is on view too; `used`: the types on view (a hidden or an unknown one is named then)
  let { app, study = false, used = new Set() }: { app: App; study?: boolean; used?: ReadonlySet<string> } = $props();
  const t = (key: Key) => translate(app.lang, key);
  const groups = $derived(offeredGroups(app.timeBook, used).filter((g) => g.category !== null));
  const unknown = $derived([...used].filter((x) => infoOf(app.timeBook, x) === undefined).toSorted());
  const mark = (type: string): string => markOf(app.timeBook, type, (x) => t(`time.mark.${x}` as Key));
</script>

<TimeTypesNote {app} />
<details class="timelegend" data-time-legend>
  <summary>{t('time.marks')}</summary>
  <div class="groups">
  {#each groups as group (group.category)}
    <span class="group {colourClass(app.timeBook, group.types[0]!.name)}">
      <span class="swatch" aria-hidden="true"></span>
      <span class="gname">{categoryLabel(app.timeBook, group.category ?? '', app.lang) ?? group.category}:</span>
      {#each group.types as info (info.name)}
        <span class="item" data-time-legend-type={info.name}>
          {#if mark(info.name) !== ''}<b class="mark" aria-hidden="true">{mark(info.name)}</b>{/if}
          {typeLabel(app.timeBook, info.name, app.lang)}
        </span>
      {/each}
    </span>
  {/each}
  {#if unknown.length > 0}
    <span class="group tc-unknown" data-time-legend-unknown>
      <span class="swatch" aria-hidden="true"></span>
      {#each unknown as type (type)}<span class="item">{typeWords(app.timeBook, type, app.lang, t('time.type.unknown'))}</span>{/each}
    </span>
  {/if}
  {#if study}
    <span class="group tc-study" data-time-legend-study>
      <span class="swatch" aria-hidden="true"></span>
      <span class="item"><b class="mark" aria-hidden="true">{t('time.mark.study')}</b> {t('time.legend.study')}</span>
    </span>
  {/if}
  {#if app.canOpenTime}
    <span class="group" data-time-legend-open>
      <span class="swatch open" aria-hidden="true"></span>
      <span class="item">{t('time.legend.open')}</span>
    </span>
  {/if}
  {#if app.canOpenStart}
    <span class="group" data-time-legend-open-start>
      <span class="swatch open" aria-hidden="true"></span>
      <span class="item">{t('time.legend.open_start')}</span>
    </span>
  {/if}
  </div>
  {#if app.canEditTimeTypes}
    <button type="button" class="manage" onclick={() => app.options.open('time_types')} data-time-types-open="legend">{timeTypesTexts.t(app.lang, 'types.manage')}</button>
  {/if}
</details>

<style>
  .timelegend {
    margin: 0.35rem 0;
    font-size: 0.75rem;
    color: var(--muted);
  }
  summary {
    cursor: pointer;
  }
  .groups {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    margin-block-start: 0.25rem;
  }
  .manage {
    margin-block-start: 0.4rem;
    min-block-size: 1.5rem;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  .group {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.15rem 0.5rem;
  }
  .swatch {
    inline-size: 0.8rem;
    block-size: 0.8rem;
    align-self: center;
    border: 1px solid var(--time-color, var(--muted));
    background: color-mix(in srgb, var(--time-color, var(--muted)) 40%, var(--surface));
  }
  .swatch.open {
    border: 2px dashed var(--time-open);
    background: color-mix(in srgb, var(--time-open) 16%, var(--surface));
  }
  .gname {
    font-weight: 600;
  }
  .mark {
    display: inline-block;
    min-inline-size: 1.1em;
    text-align: center;
    border: 1px solid currentcolor;
    border-radius: 3px;
    padding: 0 0.15em;
    font-size: 0.85em;
  }
</style>
