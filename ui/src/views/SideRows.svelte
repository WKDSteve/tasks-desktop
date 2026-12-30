<script lang="ts" module>
  import type { ContextTarget } from 'appkit-ui/contextmenu';
  /** From this many rows on a section has a field to narrow it. */
  export const SEARCH_FROM = 12;
  export interface SideRow {
    id: string;
    title: string;
    /** A number beside the name. */
    suffix?: string;
    /** What the row is for the context menu. */
    target?: ContextTarget | undefined;
  }
</script>

<script lang="ts">
  // The rows of a section of the side bar of which one is open (saved views, plans, projects): each a button, the open
  // one marked. A long list has a field to narrow it.
  import { contextTarget } from 'appkit-ui/contextmenu';
  import { translate } from '../lib/i18n';
  import type { App } from '../lib/app.svelte';
  import SideSearch from './SideSearch.svelte';

  let {
    app,
    label,
    rows,
    current,
    onpick,
  }: {
    app: App;
    label: string;
    rows: readonly SideRow[];
    /** The id of the row that is shown now; none: undefined. */
    current: string | undefined;
    onpick: (id: string) => void;
  } = $props();

  let words = $state('');
  // Fewer rows than the field is for (some went meanwhile): what it held does not hide one of them.
  const long = $derived(rows.length >= SEARCH_FROM);
  const shown = $derived.by(() => {
    const wanted = long ? words.trim().toLowerCase() : '';
    return wanted === '' ? rows : rows.filter((r) => r.title.toLowerCase().includes(wanted) || r.id.toLowerCase().includes(wanted));
  });
</script>

<div class="rows">
  {#if long}<SideSearch bind:words label={translate(app.lang, 'multi.search')} hint={translate(app.lang, 'hint.ui.side.search')} />{/if}
  <ul aria-label={label}>
    {#each shown as row (row.id)}
      <li>
        <button
          type="button"
          title={row.id || undefined}
          data-side-row={row.id}
          aria-current={current === row.id ? 'true' : undefined}
          use:contextTarget={row.target}
          onclick={() => onpick(row.id)}>{row.title}{#if row.suffix !== undefined}{' '}<span class="kept">({row.suffix})</span>{/if}</button
        >
      </li>
    {/each}
  </ul>
</div>

<style>
  .rows {
    display: grid;
    padding: 0 0 0.5rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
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
  .kept {
    color: var(--muted);
    font-size: 0.85rem;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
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
