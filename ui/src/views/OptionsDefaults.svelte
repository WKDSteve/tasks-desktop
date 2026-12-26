<script lang="ts">
  // The tab "Defaults" of the dialog Options: where the page starts and what it shows without a choice of the person's
  // own (`lib/defaults.ts`), the layout of the views, and everything back as it came. Kept in this browser at once;
  // nothing here writes to the vault.
  import { LAYOUT_VIEWS, type App } from '../lib/app.svelte';
  import { START_VIEWS, parseDefaults } from '../lib/defaults';
  import { isStatsView } from '../lib/statsViews';
  import { activeFilters, parseFilter } from '../lib/filter';
  import { translate, type Key } from '../lib/i18n';
  import { SORT_GROUPS } from '../lib/sort';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  // A view of the statistics is named with its family ("Statistics: Areas"); the layout is the whole family's.
  const viewName = (view: string): string =>
    isStatsView(view) ? t('stats.heading', { view: t(`nav.${view}` as Key) }) : t(`nav.${view}` as Key);
  const layoutName = (view: string): string => (view === 'stats' ? t('stats.title') : t(`nav.${view}` as Key));
  // The start views an engine has to serve with a capability, as the menu offers them only then.
  const NEEDS = new Map([
    ['tree', 'projects'],
    ['statshistory', 'history'],
    ['decisions', 'decisions'],
  ]);
  const offeredStart = (view: string): boolean => {
    const need = NEEDS.get(view);
    return need === undefined || app.can(need) || app.defaults.startView === view;
  };

  /** How many choices the default filter holds (0: none). */
  const filterChoices = $derived(app.defaults.filter ? activeFilters(parseFilter(app.defaults.filter)).length : 0);
  /** How many choices the filter shown now holds. */
  const shownChoices = $derived(activeFilters(app.filter).length);
  let confirmReset = $state(false);
</script>

<p class="muted">{t('defaults.intro')}</p>

<fieldset>
  <legend>{t('defaults.sec.start')}</legend>
  <label for="defaults-view" data-hint={t('hint.form.defaults.start_view')}>{t('defaults.start_view')}</label>
  <select
    id="defaults-view"
    data-hint={t('hint.form.defaults.start_view')}
    value={app.defaults.startView}
    onchange={(e) => app.setDefaults({ startView: parseDefaults(JSON.stringify({ startView: e.currentTarget.value })).startView })}
  >
    <option value="last">{t('defaults.start_view.last')}</option>
    <!-- The project tree only where the engine knows projects, the history only where it keeps the series, as in the
         menu and the palette; kept as the choice it stays shown, so the field does not show another view than the one
         that is kept. -->
    {#each START_VIEWS.filter(offeredStart) as view (view)}
      <option value={view}>{viewName(view)}</option>
    {/each}
  </select>
  <label class="check" data-hint={t('hint.form.defaults.start_with')}>
    <input
      type="checkbox"
      checked={app.defaults.startWith === 'defaults'}
      onchange={(e) => app.setDefaults({ startWith: e.currentTarget.checked ? 'defaults' : 'last' })}
      data-testid="defaults-start-with"
    />
    {t('defaults.start_with')}
  </label>
</fieldset>

<fieldset>
  <legend>{t('defaults.sec.list')}</legend>
  <label for="defaults-sort" data-hint={t('hint.form.defaults.sort')}>{t('defaults.sort')}</label>
  <select
    id="defaults-sort"
    data-hint={t('hint.form.defaults.sort')}
    value={app.defaults.sort}
    onchange={(e) => app.setDefaults({ sort: parseDefaults(JSON.stringify({ sort: e.currentTarget.value })).sort })}
  >
    {#each SORT_GROUPS as g (g.group)}
      <optgroup label={t(`sort.group.${g.group}` as Key)}>
        {#each g.words as word (word)}
          <option value={word} title={t(`sort.hint.${word}` as Key)}>{t(`sort.${word}` as Key)}</option>
        {/each}
      </optgroup>
    {/each}
  </select>
  <p class="line" data-testid="defaults-filter">
    {filterChoices === 0 ? t('defaults.filter.none') : t('defaults.filter.some', { n: filterChoices })}
  </p>
  <div class="row">
    <button type="button" onclick={() => app.takeFilterAsDefault()} disabled={shownChoices === 0} data-testid="defaults-take-filter">
      {t('defaults.filter.take', { n: shownChoices })}
    </button>
    <button type="button" onclick={() => app.setDefaults({ filter: '' })} disabled={filterChoices === 0}>{t('defaults.filter.clear')}</button>
  </div>
</fieldset>

<fieldset data-testid="defaults-layout">
  <legend>{t('defaults.sec.layout')}</legend>
  <p class="muted">{t('defaults.layout.intro')}</p>
  {#each LAYOUT_VIEWS as view (view)}
    {@const changed = app.layoutChanged(view)}
    <div class="row layout">
      <span class="name">{layoutName(view)}</span>
      {#if changed}
        <button
          type="button"
          aria-label={t('defaults.layout.reset_view', { view: layoutName(view) })}
          onclick={() => app.resetLayout(view)}
          data-testid={`defaults-layout-${view}`}>{t('defaults.layout.reset')}</button
        >
      {:else}
        <span class="muted" data-testid={`defaults-layout-${view}`}>{t('defaults.layout.as_came')}</span>
      {/if}
    </div>
  {/each}
</fieldset>

<div class="row">
  <button type="button" onclick={() => app.applyDefaults()} data-testid="defaults-apply">{t('defaults.apply')}</button>
  {#if confirmReset}
    <span class="confirm" role="alert">
      {t('defaults.reset.confirm')}
      <button
        type="button"
        class="primary"
        onclick={() => {
          app.resetToFactory();
          confirmReset = false;
        }}
        data-testid="defaults-reset-yes">{t('defaults.reset.yes')}</button
      >
      <button type="button" onclick={() => (confirmReset = false)}>{t('dialog.cancel')}</button>
    </span>
  {:else}
    <button type="button" onclick={() => (confirmReset = true)} data-testid="defaults-reset">{t('defaults.reset')}</button>
  {/if}
</div>

<style>
  .line {
    margin: 0.25rem 0 0;
  }
  .layout .name {
    min-width: 8rem;
  }
  .confirm {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
</style>
