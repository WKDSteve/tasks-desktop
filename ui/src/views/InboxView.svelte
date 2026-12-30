<script lang="ts">
  import TaskIcon from './TaskIcon.svelte';
  // The inbox: the open tasks that are not sorted yet, one single key for each field (see `lib/inbox.ts`). The keys
  // are read in `App.svelte`, with the others; this view shows the list, what each task still lacks, and the keys.
  import { onMount, untrack } from 'svelte';
  import { areaBand, severalAreas } from '../lib/areaBands';
  import { contextTarget } from 'appkit-ui/contextmenu';
  import { taskTarget } from '../lib/context';
  import { markGesture } from '../lib/markDom';
  import InboxKeys from './InboxKeys.svelte';
  import ListContent from './ListContent.svelte';
  import MarkAll from './MarkAll.svelte';
  import MarksNote from './MarksNote.svelte';
  import type { App } from '../lib/app.svelte';
  import { INBOX_PAGE, inboxOf, missingOf, shownCount } from '../lib/inbox';
  import { narrows } from '../lib/filter';
  import { hintOf, translate, type Key } from '../lib/i18n';
  import Info from 'appkit-ui/Info.svelte';
  import { markHidden } from '../lib/text';
  import Detail from './Detail.svelte';
  import FilterNote from './FilterNote.svelte';

  let { app }: { app: App } = $props();
  // What the keys write (see `triageKey`): shown as they are read, never worked out here.
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const rows = $derived(app.inbox);
  // The areas set apart as in the list (Options > "Separate areas in lists"): the head of an area and its rows carry
  // the band of the area; the head names it.
  const banded = $derived(app.areaSplit && severalAreas(rows));
  // Narrow: the task chosen with a click is shown in place of the list, until nothing is chosen (Escape, the last one
  // sorted) or the way back.
  let open = $state(false);
  $effect(() => {
    if (app.selectedId === null) open = false;
  });
  // Only a page of rows is drawn; the selection is always drawn, so the keys can walk down the whole list.
  let limit = $state(INBOX_PAGE);
  const shown = $derived(shownCount(rows, app.selectedId, limit));
  const drawn = $derived(rows.slice(0, shown));
  // When the rows change (the selected task was sorted, here or elsewhere) the selection is on a row again - and only
  // then: a task chosen by the person, or none (Escape), is left alone.
  $effect(() => {
    void rows.map((t) => t.id).join('|');
    untrack(() => app.ensureInboxSelection());
  });
  // The view was restored on page load (no click, no key): the selection starts on a row.
  onMount(() => app.ensureInboxSelection(true));
  // The selected row stays in view while the keys move it. Only a change of the selection scrolls (as in the list):
  // rows that come or go (a filter emptied, a task sorted away) must not pull the page to the selected row.
  let scrollTo = $state<string | null>(null);
  $effect(() => {
    scrollTo = app.selectedId;
  });
  $effect(() => {
    if (scrollTo === null) return;
    void rows.length;
    const id = scrollTo;
    const frame = requestAnimationFrame(() => {
      const row = document.querySelector('.inbox [aria-current="true"]');
      if (row) {
        row.scrollIntoView({ block: 'nearest' });
        scrollTo = null;
      } else if (!rows.some((t) => t.id === id) && app.tasks.some((t) => t.id === id)) scrollTo = null;
    });
    return () => cancelAnimationFrame(frame);
  });
</script>

<ListContent {app} fill bind:open>
  {#snippet list()}
  <section class="inbox" aria-label={t('nav.inbox')}>
    <FilterNote {app} />
    <MarksNote {app} />
    <header class="intro">
      <div class="head">
        <h2>{t('inbox.title')}</h2>
        <Info hint={t('hint.inbox')} label={t('hint.about', { what: t('nav.inbox') })} />
        <p class="count" role="status">{t(rows.length === 1 ? 'inbox.count_one' : 'inbox.count', { n: rows.length })}</p>
      </div>
      <p class="about">{t('inbox.intro')}</p>
      <InboxKeys {app} />
    </header>
    <div class="rows">
      {#each drawn as task, i (task.id)}
        {#if i === 0 || drawn[i - 1]?.area !== task.area}
          <h3 class="area" class:banded style:--band={banded ? areaBand(task.area) : undefined}>{task.area}<span class="n">{rows.filter((r) => r.area === task.area).length}</span> <MarkAll {app} ids={drawn.filter((r) => r.area === task.area).map((r) => r.id)} what={task.area} /></h3>
        {/if}
        <button
          type="button"
          class="row"
          data-mark-id={task.id}
          class:marked={app.markSet.has(task.id)}
          use:contextTarget={taskTarget(task)}
          class:banded
          style:--band={banded ? areaBand(task.area) : undefined}
          class:selected={task.id === app.selectedId}
          aria-current={task.id === app.selectedId ? 'true' : undefined}
          use:markGesture={app}
          onclick={() => {
            app.select(task.id);
            open = true;
          }}
        >
          <span class="id" translate="no">{task.id}</span>
          <span class="titled"><TaskIcon {app} {task} /><span class="title">{#if app.markSet.has(task.id)}<span class="sr-only">{t('mark.marked')} </span>{/if}{markHidden(task.title)}</span></span>
          <span class="meta">
            {#each missingOf(task) as field (field)}
              <span class="tag" data-hint={hintOf(app.lang, 'hint.inbox.missing', field)}>{t(`inbox.missing.${field}` as Key)}</span>
            {/each}
          </span>
        </button>
      {:else}
        <p class="empty">{t(narrows(app.filter) && inboxOf(app.tasks).length > 0 ? 'inbox.empty_filtered' : 'inbox.empty')}</p>
      {/each}
      {#if shown < rows.length}
        <button type="button" class="more" onclick={() => (limit = shown + INBOX_PAGE)}>
          {t('inbox.more', { n: rows.length - shown })}
        </button>
      {/if}
    </div>
  </section>
  {/snippet}
  {#snippet content()}<Detail {app} />{/snippet}
</ListContent>

<style>
  /* The icon beside the title, in the one cell of the title (never a cell of the grid of its own). */
  .titled {
    display: flex;
    align-items: baseline;
    min-width: 0;
  }
  .titled .title {
    min-width: 0;
  }
  .inbox {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .intro {
    padding: 0.6rem 0.8rem 0.5rem;
    border-bottom: 1px solid var(--border);
  }
  .head h2 {
    margin: 0;
    font-size: 1.05rem;
  }
  .count {
    margin: 0 0 0 auto;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .about {
    margin: 0.3rem 0 0.5rem;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .area {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    padding: 0.2rem 0.6rem;
    box-sizing: border-box;
    min-height: var(--head-h);
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    font-size: 0.8rem;
    letter-spacing: 0.03em;
    color: var(--muted);
  }
  .area .n {
    font-weight: normal;
  }
  .rows {
    overflow: auto;
    flex: 1;
    min-height: 0;
    /* The height of the sticky area head (.area): Tab to a row below it stops under it, not behind it (WCAG 2.4.11). */
    --head-h: 2rem;
    scroll-padding-top: var(--head-h);
  }
  /* Its box is as tall as a finger needs (app.css), and the head with it. */
  @media (pointer: coarse) {
    .rows {
      --head-h: 3.3rem;
    }
  }
  /* Narrow the page scrolls: the rows keep a few entries in sight below a long head. */
  @media (max-width: 52rem) {
    .rows {
      flex: 1 0 12rem;
    }
  }
  .row {
    display: grid;
    /* The title keeps a width of its own: the marks wrap before they push it to nothing. */
    grid-template-columns: minmax(8rem, 14rem) minmax(6rem, 1fr) auto;
    gap: 0.75rem;
    align-items: baseline;
    width: 100%;
    text-align: left;
    padding: 0.4rem 0.6rem;
    background: none;
    border: 0;
    border-bottom: 1px solid var(--border);
    cursor: pointer;
  }
  .row:focus-visible {
    outline-offset: -2px;
  }
  .row:hover {
    background: var(--surface-2);
  }
  .row.selected {
    background: var(--surface-2);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .id {
    font-family: var(--mono);
    font-size: 0.8rem;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.3rem;
    max-width: 18rem;
  }
  .tag {
    white-space: nowrap;
    font-size: 0.75rem;
    padding: 0 0.4rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .more {
    width: 100%;
    padding: 0.5rem 0.6rem;
    background: none;
    border: 0;
    color: var(--accent);
    cursor: pointer;
    text-align: left;
  }
  .empty {
    padding: 1rem;
    color: var(--muted);
  }
  /* The band of the area (lib/areaBands.ts), beside the mark of the selected row. */
  .area.banded,
  .row.banded {
    border-left: 3px solid var(--band);
  }
  /* A marked row (x, Shift+click): its ground in the accent colour; the bar of the selected row stays. */
  .row.marked {
    background: color-mix(in srgb, var(--accent) 12%, var(--surface));
  }
</style>
