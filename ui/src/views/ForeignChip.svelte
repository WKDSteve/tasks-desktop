<script lang="ts">
  // An event of another calendar on a day of the month or in the row of whole days: dotted and in no colour of the own
  // entries, with the calendar it is from in its name. A click opens its details; its link, if it
  // has one, stands beside it.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { ForeignEvent } from '../lib/foreignCalendars';
  import { foreignOf } from '../lib/foreignCalendars.svelte';
  import { foreignLabel, foreignTexts } from '../lib/foreignTexts';
  import { markHidden } from '../lib/text';
  import ForeignLink from './ForeignLink.svelte';
  import SourceIcon from './SourceIcon.svelte';

  let { app, event }: { app: App; event: ForeignEvent } = $props();
  const foreign = untrack(() => foreignOf(app));
  const taken = $derived(foreign.taken.has(event.key));
  const label = $derived(foreignLabel(app.lang, event, taken));
</script>

<span class="row">
  <button
    type="button"
    class="foreign-chip"
    class:taken
    aria-label={label}
    title={label}
    aria-keyshortcuts={app.canEditTime ? 't' : undefined}
    data-foreign-event={event.id}
    onclick={() => (foreign.open = event)}
    onkeydown={(e) => foreign.key(e, event)}
  >
    <SourceIcon icon={foreign.iconOf(event)} />
    <span aria-hidden="true">{taken ? '✓ ' : ''}{event.all_day ? '' : `${event.start ?? ''} `}{event.title === '' ? foreignTexts.text(app.lang, 'foreign.untitled') : markHidden(event.title)}</span>
  </button>
  {#if event.link !== null}<ForeignLink {app} {event} link={event.link} />{/if}
</span>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 0.15rem;
  }
  button {
    flex: 1;
    min-width: 0;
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
  /* Already an entry of the person's own, which is drawn beside it: this one steps back. */
  .taken {
    color: var(--muted);
    background: transparent;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
</style>
