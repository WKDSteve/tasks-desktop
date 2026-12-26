<!--
  Under a report or reference work: the other documents and the open tasks whose text names it (`tasks.report_named_by`),
  the other direction of the references in the text. A call of its own, so the text never waits for it.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { ReportNamedByDocument } from '../lib/contract';
  import { reportRoute } from '../lib/reportRefs';
  import { reportsText, type ReportsKey } from '../lib/reportsTexts';
  import { taskRoute } from '../lib/route';
  import { plainTitle } from '../lib/reportsList';
  import { markHidden } from '../lib/text';

  let { app, id, onreport }: { app: App; id: string; onreport: (id: string) => void } = $props();
  const t = (key: ReportsKey, params: Record<string, string | number> = {}) => reportsText(app.lang, key, params);

  /** As many as are listed at once; the rest opens on request. */
  const FIRST = 8;

  let found = $state.raw<ReportNamedByDocument | null>(null);
  let failed = $state(false);

  $effect(() => {
    void app.snapshot?.rev;
    const wanted = id;
    const abort = new AbortController();
    failed = false;
    app
      .readNamedBy(wanted, abort.signal)
      .then((doc) => {
        if (!abort.signal.aborted) found = doc;
      })
      .catch(() => {
        if (abort.signal.aborted) return;
        found = null;
        failed = true;
      });
    return () => abort.abort();
  });

  // The finished tasks are read only on a click: the first read of them takes seconds.
  let done = $state.raw<ReportNamedByDocument | null>(null);
  let doneState = $state<'idle' | 'reading' | 'failed'>('idle');
  let doneRead: AbortController | null = null;
  let button = $state<HTMLButtonElement>();
  let heading = $state<HTMLHeadingElement>();

  // Another document, or gone: what was asked for is given up, and nothing of it is shown.
  $effect(() => {
    void id;
    done = null;
    doneState = 'idle';
    return () => doneRead?.abort();
  });

  function readDone(): void {
    // The button stays while it reads, so the focus has a place; a second click asks nothing.
    if (doneState === 'reading') return;
    const abort = new AbortController();
    doneRead = abort;
    doneState = 'reading';
    app
      .readNamedBy(id, abort.signal, true)
      .then(async (answer) => {
        if (abort.signal.aborted) return;
        const held = document.activeElement === button;
        done = answer;
        doneState = 'idle';
        // The button goes with the answer: a reader of the keyboard is taken to what came.
        await tick();
        if (held) heading?.focus();
      })
      .catch(() => {
        if (!abort.signal.aborted) doneState = 'failed';
      });
  }

  // Never the answer for the document shown before this one.
  const doneDoc = $derived(done?.id === id ? done : null);
  const doneItems = $derived(doneDoc?.items.filter((i) => i.kind === 'task' && i.status === 'done') ?? []);
  const doc = $derived(found?.id === id ? found : null);
  type Item = ReportNamedByDocument['items'][number];

  function open(event: MouseEvent, item: Item): void {
    // A click with a modifier is the browser's: the address opens in a tab of its own.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (item.kind === 'task') app.reveal(item.id);
    else onreport(item.id);
  }
</script>

{#snippet rows(items: Item[])}
  <ul>
    {#each items as item (`${item.kind}:${item.id}`)}
      <li>
        <a href={item.kind === 'task' ? taskRoute(item.id) : reportRoute(item.id)} data-named-by={item.id} onclick={(e) => open(e, item)}
          >{markHidden(plainTitle(item.title))}</a
        >
        <span class="meta">
          {#if item.status === 'done'}{t('reports.named_by.done_task', { date: item.date ?? t('reports.undated') })}{:else if item.kind === 'task'}{t('reports.named_by.open_task', { status: item.status ?? '' })}{:else}{item.date ?? t('reports.undated')}{/if}
          · <span translate="no">{item.id}</span>
        </span>
      </li>
    {/each}
  </ul>
{/snippet}

{#if doc}
  <section data-report-named-by>
    <h3>{t('reports.named_by', { n: doc.total })}</h3>
    {#if doc.items.length === 0}
      <p class="note">{t('reports.named_by.none')}</p>
    {:else}
      {@render rows(doc.items.slice(0, FIRST))}
      {#if doc.items.length > FIRST}
        <details data-named-by-more>
          <summary>{t('reports.named_by.more', { n: doc.items.length - FIRST })}</summary>
          {@render rows(doc.items.slice(FIRST))}
        </details>
      {/if}
      {#if doc.total > doc.items.length}<p class="note">{t('reports.named_by.cut', { n: doc.items.length })}</p>{/if}
    {/if}
    {#if ('partial' in doc && doc.partial) || (doc.incomplete?.length ?? 0) > 0}<p class="note">{t('reports.named_by.partial')}</p>{/if}
    {#if doneDoc}
      <h4 tabindex="-1" bind:this={heading}>{t('reports.named_by.done_heading', { n: doneItems.length })}</h4>
      {#if doneItems.length === 0}
        <p class="note">{t('reports.named_by.done_none')}</p>
      {:else}
        {@render rows(doneItems.slice(0, FIRST))}
        {#if doneItems.length > FIRST}
          <details data-named-by-done-more>
            <summary>{t('reports.named_by.more', { n: doneItems.length - FIRST })}</summary>
            {@render rows(doneItems.slice(FIRST))}
          </details>
        {/if}
      {/if}
      {#if doneDoc.total > doneDoc.items.length}<p class="note">{t('reports.named_by.cut', { n: doneDoc.items.length })}</p>{/if}
    {:else}
      <p class="note">{t('reports.named_by.open_only')}</p>
      {#if app.canNamedByFinished}
        {#if doneState === 'failed'}<p class="note" role="alert">{t('reports.named_by.done_failed')}</p>{/if}
        <button type="button" bind:this={button} data-named-by-finished aria-disabled={doneState === 'reading'} onclick={readDone}
          >{t('reports.named_by.done_show')}</button
        >
        <p class="note" role="status" data-named-by-done-status>{doneState === 'reading' ? t('reports.named_by.done_reading') : ''}</p>
      {/if}
    {/if}
  </section>
{:else if failed}
  <p class="note" role="alert" data-named-by-failed>{t('reports.named_by.failed')}</p>
{:else}
  <p class="note" role="status">{t('reports.named_by.reading')}</p>
{/if}

<style>
  ul {
    margin: 0;
    padding-left: 1.2rem;
  }
  li {
    overflow-wrap: anywhere;
  }
  .meta,
  .note {
    color: var(--muted);
    font-size: 0.85em;
  }
  summary {
    cursor: pointer;
  }
</style>
