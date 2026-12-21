<script lang="ts">
  // An event of another calendar on a day of the month or in the row of whole days: dotted and in no colour of the own
  // entries, with the calendar it is from in its name. A click opens its details.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { ForeignEvent } from '../lib/foreignCalendars';
  import { foreignOf } from '../lib/foreignCalendars.svelte';
  import { foreignLabel, foreignTexts } from '../lib/foreignTexts';
  import { markHidden } from '../lib/text';

  let { app, event }: { app: App; event: ForeignEvent } = $props();
  const foreign = untrack(() => foreignOf(app));
  const label = $derived(foreignLabel(app.lang, event));
</script>

<button type="button" class="foreign-chip" aria-label={label} title={label} data-foreign-event={event.id} onclick={() => (foreign.open = event)}>
  <span aria-hidden="true">⧉ {event.all_day ? '' : `${event.start ?? ''} `}{event.title === '' ? foreignTexts.text(app.lang, 'foreign.untitled') : markHidden(event.title)}</span>
</button>

<style>
  button {
    width: 100%;
    text-align: left;
    background: var(--surface);
    color: var(--text);
    border: 1px dotted var(--muted);
    border-radius: var(--radius);
    padding: 0.05rem 0.3rem;
    font: inherit;
    font-size: 0.78rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
</style>
