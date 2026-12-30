<script lang="ts">
  // The sections of the side bar of the area Tasks: the saved views, the saved filters, the areas and the tags. The
  // areas, the tags and the saved filters set the one filter of the page; a saved view is opened.
  import type { App } from '../lib/app.svelte';
  import { areaOptions, areasNote } from '../lib/areaOptions';
  import { fieldOptions, wantsAll, withMatch, withSelected, withTagsChosen } from '../lib/filter';
  import { valueLabel } from '../lib/filter-chips';
  import { translate, type Key } from '../lib/i18n';
  import { areaOf } from '../lib/shellAreas';
  import type { SideId } from '../lib/sideBar';
  import { DRAFT_ID } from '../lib/state/views.svelte';
  import CheckRows from './CheckRows.svelte';
  import SavedFilters from './SavedFilters.svelte';
  import SideRows from './SideRows.svelte';

  // `onopened`: a view was opened from here (a side bar that lies over the page goes away then).
  let { app, section, onopened }: { app: App; section: SideId; onopened?: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  // The learning views follow the same areas, but show no tasks: no number of tasks beside them, and an area without an open
  // task is one of them.
  const learning = $derived(areaOf(app.view) === 'learning');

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
  <SideRows
    {app}
    label={t('views.bar')}
    rows={[
      ...(views.draft ? [{ id: DRAFT_ID, title: t('views.draft_option', { name: views.draft.title }) }] : []),
      ...views.list.map((view) => ({ id: view.id, title: view.title })),
    ]}
    current={shownView}
    onpick={(id) => {
      if (id === DRAFT_ID) app.setView('views');
      else app.openView(id);
      onopened?.();
    }}
  />
{:else if section === 'filters'}
  <SavedFilters {app} rows />
{:else if section === 'areas'}
  <CheckRows
    label={t('nav.areas')}
    options={learning ? areaOptions(app, app.allAreaNames).map(({ suffix: _tasks, ...o }) => o) : areaOptions(app)}
    selected={app.filter.areas}
    onchange={(areas) => (app.filter = { ...app.filter, areas })}
    note={learning ? '' : areasNote(app)}
    searchLabel={t('multi.search')}
    resetLabel={t('multi.reset')}
    hint={t(learning ? 'hint.ui.side.learn_areas' : 'hint.ui.list.areas')}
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
</style>
