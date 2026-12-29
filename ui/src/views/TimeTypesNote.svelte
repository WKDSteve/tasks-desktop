<script lang="ts">
  // What of the vault's own types of the calendar entries (`time-types.json`) does not hold, said where the entries and
  // their figures are shown: a file the engine cannot read leaves the built-in types only, an entry of it that is wrong
  // is left out. The words behind it are the engine's (`tasks.time_type_list`). The answer also gives the page the types.
  import type { App } from '../lib/app.svelte';
  import type { TimeTypes } from '../lib/contract';
  import { timeTypesTexts, type TimeTypesKey } from '../lib/timeTypesTexts';

  // `door`: the button that opens the types (not in their own dialog)
  let { app, door = true }: { app: App; door?: boolean } = $props();
  const t = (key: TimeTypesKey, params: Record<string, string | number> = {}) => timeTypesTexts.t(app.lang, key, params);

  let doc = $state.raw<TimeTypes | null>(null);
  $effect(() => {
    void app.timeTick;
    if (!app.canTimeTypes) {
      doc = null;
      return;
    }
    const abort = new AbortController();
    app.timeTypes(abort.signal).then(
      (answer) => {
        if (!abort.signal.aborted) doc = answer;
      },
      // a hub that does not answer says so elsewhere; what was said about the file stays
      () => undefined,
    );
    return () => abort.abort();
  });
  /** The lines shown before the rest is a number. */
  const SHOWN = 5;
  const broken = $derived((doc?.incomplete.length ?? 0) > 0);
  const lines = $derived(broken ? (doc?.incomplete ?? []) : (doc?.notes ?? []));
</script>

<!-- Always in the page, so that a screen reader hears it fill. -->
<div class="note" class:said={lines.length > 0} role="status" data-time-types-note={lines.length === 0 ? undefined : broken ? 'broken' : 'notes'}>
  {#if lines.length > 0}
    <p><span aria-hidden="true">⚠</span> {broken ? t('types.broken') : t('types.notes', { n: lines.length })}</p>
    <ul>
      {#each lines.slice(0, SHOWN) as line, i (i)}<li>{line}</li>{/each}
      {#if lines.length > SHOWN}<li>{t('types.more', { n: lines.length - SHOWN })}</li>{/if}
    </ul>
    {#if door && app.canEditTimeTypes}<button type="button" class="door" onclick={() => app.options.open('time_types')} data-time-types-open="note">{t('types.open')}</button>{/if}
  {/if}
</div>

<style>
  .said {
    margin: 0.35rem 0;
    padding: 0.35rem 0.6rem;
    border-inline-start: 3px solid var(--warn);
    background: var(--surface-2);
    font-size: 0.85rem;
    overflow-wrap: anywhere;
  }
  .door {
    margin-block-start: 0.35rem;
    min-block-size: 1.5rem;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    cursor: pointer;
  }
  p,
  ul {
    margin: 0;
  }
  ul {
    padding-inline-start: 1.2rem;
    color: var(--muted);
  }
</style>
