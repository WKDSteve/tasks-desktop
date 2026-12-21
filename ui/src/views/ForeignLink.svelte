<script lang="ts">
  // The link of an event of another calendar beside it: to join the meeting or see the event where it is from. An
  // address from outside: only `https` (`safeLink`), opened by the person, in a tab that knows nothing of this page.
  import type { App } from '../lib/app.svelte';
  import type { ForeignEvent } from '../lib/foreignCalendars';
  import { foreignTexts } from '../lib/foreignTexts';
  import { markHidden } from '../lib/text';

  let { app, event, link }: { app: App; event: ForeignEvent; link: string } = $props();
  const host = $derived(new URL(link).host);
  const title = $derived(event.title === '' ? foreignTexts.text(app.lang, 'foreign.untitled') : markHidden(event.title));
</script>

<a
  href={link}
  target="_blank"
  rel="noopener noreferrer"
  aria-label={foreignTexts.text(app.lang, 'foreign.link', { title, host })}
  data-hint={foreignTexts.text(app.lang, 'foreign.details.link.hint', { host })}
  data-foreign-out={event.id}
  ondblclick={(e) => e.stopPropagation()}><span aria-hidden="true">↗</span></a
>

<style>
  a {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    min-height: 24px;
    flex: none;
    color: var(--accent);
    background: var(--surface);
    border-radius: 3px;
    text-decoration: none;
  }
  a:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
</style>
