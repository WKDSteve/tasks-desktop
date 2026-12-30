<script lang="ts">
  // One section of the detail of a task: its heading folds it, and what is folded stays folded for every task, in this
  // browser. The button stands in the heading (a `summary` would take the heading away from a screen reader). What is
  // folded stays in the page, so that the search of the browser finds it and opens the section.
  import type { Snippet } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { DetailSectionId } from '../lib/detailPlace';

  let { app, id, label, count, children }: { app: App; id: DetailSectionId; label: string; count?: string; children: Snippet } = $props();
  const uid = $props.id();
  const open = $derived(!app.detailFolded.includes(id));
</script>

<div class="section" data-detail-section={id}>
  <h3>
    <button type="button" aria-expanded={open} aria-controls="{uid}-in" onclick={() => app.foldDetail(id, open)}
      ><span class="mark" class:open aria-hidden="true">›</span><span>{label}</span>{#if count}{' '}<span class="count">{count}</span>{/if}</button
    >
  </h3>
  <div id="{uid}-in" class="in" hidden={open ? undefined : 'until-found'} onbeforematch={() => app.foldDetail(id, false)}>{@render children()}</div>
</div>

<style>
  .section {
    border-block-start: 1px solid var(--border);
    margin-block-start: 0.75rem;
  }
  h3 {
    margin: 0;
  }
  button {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
    inline-size: 100%;
    min-block-size: 2rem;
    padding: 0.4rem 0;
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    font-weight: 600;
    text-align: start;
    cursor: pointer;
  }
  .count {
    color: var(--muted);
    font-weight: 400;
  }
  .mark {
    inline-size: 0.8em;
    font-size: 1.25em;
    line-height: 1;
    text-align: center;
  }
  .mark.open {
    rotate: 90deg;
  }
  .in {
    padding-block-end: 0.5rem;
  }
</style>
