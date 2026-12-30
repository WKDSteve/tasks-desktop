<script lang="ts">
  // Saved filters ("Load filter", "Save filter ...", delete): the whole filter of the page, its search words with it,
  // and the order, kept under a name (lib/lists.ts) and set again in whatever tab is open: the list, the statistics,
  // the plan, the calendars, the timeline (each shows the filter bar, FilterBar). Beside them the lists of the engine,
  // laid onto the filter. Kept in this browser, for the vault that is read. In the side bar of an area (`rows`) they
  // stand as rows, each a button, instead of one choice.
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import FieldError from 'appkit-ui/FieldError.svelte';
  import { Incomplete, invalidAttrs } from '../lib/incomplete.svelte';
  import { tooltip } from 'appkit-ui/tooltip';

  // `loadOnly`: only the choice to load one, for the strip of the views without the filter bar (FilterNote: the board,
  // the inbox, the overview, a folded filter); saving and deleting are where the filter is made.
  let { app, loadOnly = false, rows = false }: { app: App; loadOnly?: boolean; rows?: boolean } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  // A name for the filter and the order shown now: kept in this browser, for the vault that is read.
  // Deleting a list asks first: a list of the page has no way back (it lives in this browser, not in the vault).
  let askDeleteList = $state(false);
  let deleteButton = $state<HTMLButtonElement | null>(null);
  let keepButton = $state<HTMLButtonElement | null>(null);
  let listSelect = $state<HTMLSelectElement | null>(null);
  let box = $state<HTMLSpanElement | null>(null);
  let saveListOpen = $state(false);
  let listName = $state('');
  // Saved without a name, the field says so, with the focus there (lib/incomplete.svelte.ts); the button is never
  // locked (saving is in this browser, nothing is waited for).
  const uid = $props.id();
  const incomplete = new Incomplete<'name'>();
  const nameMissing = $derived(incomplete.missing('name', listName));
  function keepList(root: Element | null): void {
    if (listName.trim() === '') {
      void incomplete.show(root, 'name');
      return;
    }
    if (app.saveList(listName) === 'saved') {
      listName = '';
      incomplete.reset();
      saveListOpen = false;
    }
  }
</script>

{#snippet row(name: string, kind: 'mine' | 'engine', title: string | undefined, onpress: () => void)}
  {@const on = kind === 'mine' && app.shownList?.name === name}
  <li><button type="button" class="saved-row" {title} data-list={`${kind}:${name}`} aria-current={on ? 'true' : undefined} onclick={onpress}>{name}</button></li>
{/snippet}

<span class="saved-filters" class:as-rows={rows} data-saved-filters bind:this={box}>
  {#if rows}
    {#if app.lists.length > 0}
      <ul aria-label={t('lists.mine')}>
        {#each app.lists as list (list.name)}{@render row(list.name, 'mine', undefined, () => app.applyList(list.name))}{/each}
      </ul>
    {/if}
    {#if app.engineLists.length > 0}
      <span class="from" aria-hidden="true">{t('lists.engine')}</span>
      <ul aria-label={t('lists.engine')}>
        {#each app.engineLists as list (list.name)}{@render row(list.name, 'engine', list.summary, () => app.applyEngineList(list.name))}{/each}
      </ul>
    {/if}
  {:else}
  <label class="pick lists" data-hint={t('hint.ui.list.lists')}>
    <span>{t('lists.label')}</span>
    <select
      bind:this={listSelect}
      data-lists
      value={app.shownList ? `mine:${app.shownList.name}` : ''}
      onchange={(e) => {
        const value = e.currentTarget.value;
        if (value.startsWith('mine:')) app.applyList(value.slice(5));
        else if (value.startsWith('engine:')) {
          app.applyEngineList(value.slice(7));
          // The list of the engine is not kept as the chosen one: the choice goes back to what is shown.
          e.currentTarget.value = app.shownList ? `mine:${app.shownList.name}` : '';
        }
      }}
    >
      <option value="">{t('lists.none')}</option>
      {#if app.lists.length > 0}
        <optgroup label={t('lists.mine')}>
          {#each app.lists as list (list.name)}<option value={`mine:${list.name}`}>{list.name}</option>{/each}
        </optgroup>
      {/if}
      {#if app.engineLists.length > 0}
        <optgroup label={t('lists.engine')}>
          {#each app.engineLists as list (list.name)}
            <option value={`engine:${list.name}`} title={list.summary}>{list.name}</option>
          {/each}
        </optgroup>
      {/if}
    </select>
  </label>
  {/if}
  {#if loadOnly}
    <!-- nothing more: saving and deleting belong to the filter bar -->
  {:else}
  {#if app.shownList}
    {@const shown = app.shownList}
    {#if askDeleteList}
      <span class="list-ask" role="group" aria-label={t('lists.delete', { name: shown.name })} data-list-ask>
        <span role="alert">{t('lists.delete_ask', { name: shown.name })}</span>
        <button
          type="button"
          class="list-delete"
          data-list-delete-yes
          onclick={() => {
            askDeleteList = false;
            app.deleteList(shown.name);
            void tick().then(() => (listSelect ?? box?.querySelector<HTMLElement>('button, summary'))?.focus());
          }}>{t('lists.delete_yes')}</button
        >
        <button
          type="button"
          bind:this={keepButton}
          data-list-delete-no
          onclick={() => {
            askDeleteList = false;
            void tick().then(() => deleteButton?.focus());
          }}>{t('lists.delete_no')}</button
        >
      </span>
    {:else}
      <button
        type="button"
        class="list-delete"
        bind:this={deleteButton}
        aria-label={t('lists.delete', { name: shown.name })}
        title={t('lists.delete', { name: shown.name })}
        onclick={() => {
          askDeleteList = true;
          // The button is gone once the question is there: the focus goes to the safe answer.
          void tick().then(() => keepButton?.focus());
        }}>{rows ? t('lists.delete', { name: shown.name }) : '×'}</button
      >
    {/if}
  {/if}
  <details class="save-list" bind:open={saveListOpen}>
    <!-- No hint while it is open: it would lie over the field and catch its clicks (ChoiceMenu.svelte). -->
    <summary use:tooltip={saveListOpen ? '' : t('hint.ui.list.save')}>{t('lists.save')}</summary>
    <!-- Not a form: a page of tasks has none (the tests of markup count them), and Enter does the same. -->
    <div class="save-row" role="group" aria-label={t('lists.save')}>
      <input spellcheck="true"
        type="text"
        aria-label={t('lists.name')}
        data-hint={t('hint.form.list.name')}
        placeholder={t('lists.name')}
        maxlength="40"
        bind:value={listName}
        {...invalidAttrs(nameMissing, `${uid}-name-error`)}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            keepList(e.currentTarget.parentElement);
          }
        }}
      />
      <button type="button" onclick={(e) => keepList(e.currentTarget.parentElement)}>{t('lists.save_go')}</button>
      <FieldError id="{uid}-name-error" text={nameMissing ? t('form.name_required') : null} />
    </div>
  </details>
  {/if}
</span>

<style>
  .saved-filters {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.8rem;
  }
  .pick {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.85rem;
    color: var(--muted);
  }
  .pick select {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.4rem;
  }
  .as-rows {
    display: grid;
    gap: 0.2rem;
    padding: 0 0 0.5rem;
  }
  .as-rows ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .from {
    margin: 0.2rem 0.6rem 0;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .saved-row {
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
  .saved-row:hover {
    background: var(--surface-2);
  }
  .saved-row[aria-current] {
    background: var(--accent-soft);
    font-weight: 600;
  }
  .as-rows > .list-delete {
    justify-self: start;
    margin-inline-start: 0.6rem;
  }
  .as-rows > .save-list,
  .as-rows > .list-ask {
    margin-inline: 0.6rem;
  }
  .as-rows .save-list input {
    min-inline-size: 0;
    max-inline-size: 100%;
  }
  @media (pointer: coarse) {
    .saved-row {
      min-block-size: 2.75rem;
    }
  }
  .list-ask {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  .list-delete {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.15rem 0.5rem;
    cursor: pointer;
  }
  .save-list {
    font-size: 0.85rem;
    color: var(--muted);
  }
  .save-list summary {
    cursor: pointer;
  }
  .save-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    align-items: center;
    margin-top: 0.3rem;
  }
  /* What is missing stands on a line of its own below the field. */
  .save-row > :global(.field-error) {
    flex-basis: 100%;
  }
  .save-list input {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
  }
  .save-list button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    cursor: pointer;
  }
</style>
