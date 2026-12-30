<script lang="ts">
  // The sections of the side bar of the area Tasks: the saved views, the saved filters, the areas and the tags. The
  // areas, the tags and the saved filters set the one filter of the page; a saved view is opened.
  import type { App } from '../lib/app.svelte';
  import { areaOptions, areasNote } from '../lib/areaOptions';
  import { fieldOptions, wantsAll, withMatch, withSelected, withTagsChosen } from '../lib/filter';
  import { valueLabel } from '../lib/filter-chips';
  import { translate, type Key } from '../lib/i18n';
  import type { SideId } from '../lib/sideBar';
  import { DRAFT_ID } from '../lib/state/views.svelte';
  import CheckRows from './CheckRows.svelte';
  import SavedFilters from './SavedFilters.svelte';

  // `onopened`: a view was opened from here (a side bar that lies over the page goes away then).
  let { app, section, onopened }: { app: App; section: SideId; onopened?: () => void } = $props();
  const open = (show: () => void): void => {
    show();
    onopened?.();
  };
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const views = $derived(app.viewsState);
  const shownView = $derived(app.view === 'views' ? views.open?.id : undefined);
  const tags = $derived(app.filter.fields.tag ?? []);
  const tagOptions = $derived(
    section === 'tags'
      ? withSelected(
          fieldOptions(app.tasks, 'tag', app.projectOf).map((o) => ({ value: o.value, label: valueLabel(app.lang, 'tag', o.value), suffix: String(o.count) })),
          tags,
          (value) => ({ value, label: valueLabel(app.lang, 'tag', value), suffix: '0' }),
        )
      : [],
  );
</script>

{#if section === 'views'}
  {#if views.failed}
    <p class="note" role="alert">{t('views.failed')}</p>
  {:else if views.doc !== null && views.list.length === 0 && !views.draft}
    <p class="note">{t('views.none_yet')}</p>
  {/if}
  <ul aria-label={t('views.bar')}>
    {#if views.draft}
      <li>
        <button type="button" aria-current={shownView === DRAFT_ID ? 'true' : undefined} onclick={() => open(() => app.setView('views'))}
          >{t('views.draft_option', { name: views.draft.title })}</button
        >
      </li>
    {/if}
    {#each views.list as view (view.id)}
      <li>
        <button type="button" title={view.id} data-side-view={view.id} aria-current={shownView === view.id ? 'true' : undefined} onclick={() => open(() => app.openView(view.id))}
          >{view.title}</button
        >
      </li>
    {/each}
  </ul>
{:else if section === 'filters'}
  <SavedFilters {app} rows />
{:else if section === 'areas'}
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
{:else}
  <CheckRows
    label={t('views.sel.tags')}
    options={tagOptions}
    selected={tags}
    onchange={(next) => (app.filter = withTagsChosen(app.filter, next))}
    searchLabel={t('multi.search')}
    resetLabel={t('multi.reset')}
    hint={t('hint.ui.side.tags')}
    searchHint={t('hint.ui.side.search')}
    match={{
      value: wantsAll(app.filter, 'tag') ? 'all' : 'any',
      anyLabel: t('filter.match.any'),
      allLabel: t('filter.match.all'),
      hint: t('hint.ui.side.match'),
      onchange: (value) => (app.filter = withMatch(app.filter, 'tag', value)),
    }}
  />
{/if}

<style>
  .note {
    margin: 0.1rem 0.6rem 0.5rem;
    color: var(--muted);
    font-size: 0.85rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0 0 0.5rem;
  }
  button {
    inline-size: 100%;
    min-block-size: 1.75rem;
    padding: 0.2rem 0.6rem;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--text);
    font: inherit;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  button:hover {
    background: var(--surface-2);
  }
  button[aria-current] {
    background: var(--accent-soft);
    font-weight: 600;
  }
  @media (pointer: coarse) {
    button {
      min-block-size: 2.75rem;
    }
  }
</style>
