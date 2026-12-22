<script lang="ts">
  import type { App } from '../lib/app.svelte';
  import type { SearchHit } from '../lib/api';
  import { translate, type Key } from '../lib/i18n';
  import { matches } from '../lib/filter';
  import { pieces } from '../lib/marks';
  import { areaBand, severalAreas } from '../lib/areaBands';
  import { areaLabel } from '../lib/filter';
  import { markHidden } from '../lib/text';

  let { app }: { app: App } = $props();

  const t = (key: Key, params: Record<string, string | number> = {}) =>
    translate(app.lang, key, params);

  const search = $derived(app.textSearch);
  const byId = $derived(new Map(app.tasks.map((x) => [x.id, x] as const)));
  // What the list already shows by its title or id is not said twice.
  const inList = $derived(new Set(app.shown.map((x) => x.id)));
  // The area, status and actor the person chose hold for the text as well; a
  // task the list does not have cannot be opened, so it is not offered.
  const hits = $derived(
    (search?.result.hits ?? []).filter((h) => {
      const task = byId.get(h.id);
      return !!task && !inList.has(h.id) && matches(task, app.matchFilter({ ...app.filter, query: '' }), app.today, app.crossIndex, app.quickWinSet, app.projectOf);
    }),
  );
  // The areas set apart as in the list (Options > "Separate areas in lists"): a band and the area's name per hit.
  const banded = $derived(app.areaSplit && severalAreas(hits.map((h) => ({ area: byId.get(h.id)?.area ?? '' }))));
  const allNames = $derived(app.allAreaNames);
  // The meetings that hold the words: of the filters of the list only the areas mean something for them.
  const meetings = $derived(
    app.canMeetings
      ? (search?.result.meetings?.hits ?? []).filter((h) => app.matchAreas.length === 0 || app.matchAreas.includes(h.id.split('/')[0] ?? ''))
      : [],
  );
</script>

{#if search}
  <section class="hits" aria-label={t('search.in_text', { n: hits.length })}>
    {#if search.result.partial}
      <p class="note" role="status">{t('search.partial')}</p>
    {/if}
    {#if search.result.status === 'building'}
      <p class="note" role="status">{t('search.building')}</p>
    {:else if search.result.status === 'failed'}
      <p class="note" role="status">{t('search.failed')}</p>
    {:else if hits.length > 0}
      <h2 class="eyebrow">{t('search.in_text', { n: hits.length })}</h2>
      <ul>
        {#each hits as hit (hit.id)}
          {@const area = byId.get(hit.id)?.area ?? ''}
          <li class:banded style:--band={banded ? areaBand(area) : undefined}>
            <button
              type="button"
              class="hit"
              class:selected={hit.id === app.selectedId}
              aria-current={hit.id === app.selectedId ? 'true' : undefined}
              onclick={() => app.peek(hit.id)}
            >
              <span class="title"
                >{#if banded}<span class="area" data-area={area}><span class="sr-only">{t('areas.row', { area })} </span><span aria-hidden="true">{app.shortAreas ? areaLabel(area, allNames) : area}</span></span>{/if}{markHidden(byId.get(hit.id)?.title ?? hit.id)}</span
              >
              <span class="id" translate="no">{hit.id}</span>
              {@render snippet(hit)}
            </button>
          </li>
        {/each}
      </ul>
    {:else if search.result.total === 0 && meetings.length === 0 && app.shown.length === 0}
      <p class="note" role="status">{t('search.none')}</p>
    {:else if search.result.hits.length > 0 && app.shown.length === 0}
      <!-- The text matched, but every hit is a task the filters of the list keep out: say so, or the page looks empty. -->
      <p class="note" role="status">{t('search.hidden')}</p>
    {/if}
    {#if search.result.meetings?.partial}
      <p class="note" role="status">{t('search.meetings_partial')}</p>
    {/if}
    {#if search.result.meetings?.status === 'failed'}
      <p class="note" role="status">{t('search.meetings_failed')}</p>
    {:else if meetings.length > 0}
      <h2 class="eyebrow">{t('search.in_meetings', { n: meetings.length })}</h2>
      <ul data-meeting-hits>
        {#each meetings as hit (hit.id)}
          <li>
            <button type="button" class="hit" onclick={() => app.openMeeting(hit.id)}>
              <span class="title">{markHidden(hit.title)}</span>
              <span class="id" translate="no">{hit.date ?? ''} {hit.id}</span>
              {@render snippet(hit)}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

{#snippet snippet(hit: SearchHit)}
  <span class="snippet">
    {#if hit.snippet.more_before}…{/if}
    {#each pieces(hit.snippet.text, hit.snippet.marks) as piece, i (i)}
      {#if piece.mark}<mark>{markHidden(piece.text)}</mark>{:else}{markHidden(piece.text)}{/if}
    {/each}
    {#if hit.snippet.more_after}…{/if}
  </span>
{/snippet}

<style>
  /* A block of its own below the rows of the list: a tinted ground and a bar at its side set it off from them. */
  .hits {
    margin: 0.75rem 0.5rem;
    padding: 0.25rem 0;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-left: 3px solid var(--accent);
    border-radius: var(--radius);
  }
  .eyebrow {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    margin: 0.3rem 0.6rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li.banded {
    border-left: 3px solid var(--band);
  }
  .area {
    margin-right: 0.45rem;
    padding: 0 0.35rem;
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--muted);
    font-size: 0.75rem;
  }
  .hit {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.1rem 0.75rem;
    width: 100%;
    text-align: left;
    padding: 0.35rem 0.6rem;
    background: none;
    border: 0;
    border-bottom: 1px solid var(--border);
    cursor: pointer;
  }
  .hit:hover,
  .hit.selected {
    background: var(--surface-2);
  }
  .hit:focus-visible {
    outline-offset: -2px;
  }
  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .id {
    font-family: var(--mono);
    font-size: 0.8rem;
    color: var(--muted);
  }
  .snippet {
    grid-column: 1 / -1;
    color: var(--muted);
    font-size: 0.85rem;
    overflow-wrap: anywhere;
  }
  mark {
    background: var(--mark);
    color: var(--text);
    border-radius: 2px;
  }
  .note {
    margin: 0;
    padding: 0.4rem 0.6rem;
    color: var(--muted);
  }
</style>
