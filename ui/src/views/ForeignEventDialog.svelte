<script lang="ts">
  // The details of an event of another calendar (`foreign.open`): what it says, which calendar it is from, and its link
  // when it has one. It is only shown; the link is an address from outside, so nothing opens it but the person. The one
  // things to do with it are to make an entry of the own calendar or a meeting of it, each by its form. An event that is a
  // meeting already opens that one.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { parseDate } from '../lib/calendar';
  import { meetingOfEvent, takenKeys, takeProblem, type ForeignEvent } from '../lib/foreignCalendars';
  import { foreignOf } from '../lib/foreignCalendars.svelte';
  import { floating } from '../lib/floating';
  import { foreignTexts, type ForeignKey } from '../lib/foreignTexts';
  import type { Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';
  import SourceIcon from './SourceIcon.svelte';

  let { app }: { app: App } = $props();
  const t = (key: ForeignKey | Key, params: Record<string, string | number> = {}) => foreignTexts.t(app.lang, key, params);
  const foreign = untrack(() => foreignOf(app));

  let dialog: HTMLDialogElement | undefined = $state();
  // kept while the dialog closes, so that it does not empty before it is gone
  let shown = $state.raw<ForeignEvent | null>(null);
  $effect(() => {
    if (!dialog) return;
    if (foreign.open !== null) {
      shown = foreign.open;
      // drawn first: the dialog gives the focus to what is in it when it opens
      const box = dialog;
      void tick().then(() => {
        if (foreign.open !== null && !box.open) box.showModal();
      });
    } else if (dialog.open) dialog.close();
  });

  // Whether it is an entry already is asked of its day now: the calendar beside may not show the entries.
  let standing = $state<'wait' | 'free' | 'taken' | 'failed'>('wait');
  $effect(() => {
    const e = foreign.open;
    standing = 'wait';
    if (e === null || !app.canEditTime || takeProblem(e) !== null) return;
    let here = true;
    void foreign.dayOf(e).then((items) => {
      if (here) standing = items === null ? 'failed' : takenKeys(items).has(e.key) ? 'taken' : 'free';
    });
    return () => (here = false);
  });
  const why = $derived(shown === null ? null : (takeProblem(shown) ?? (standing === 'free' ? null : standing)));

  // The meeting made from it, asked of the engine when the details open; a late answer of another event is dropped.
  let meeting = $state<string | null>(null);
  $effect(() => {
    const e = foreign.open;
    meeting = null;
    if (e === null) return;
    let here = true;
    void untrack(() => app.meetingOfSource(e.key, e.date)).then((id) => {
      if (here) meeting = id;
    });
    return () => (here = false);
  });
  /** Open the meeting made from the event, or the form of a new one. Asked again: the first answer may be on its way. */
  async function meet(e: ForeignEvent): Promise<void> {
    const id = meeting ?? (await app.meetingOfSource(e.key, e.date));
    if (foreign.open !== e) return;
    foreign.open = null;
    if (id !== null) app.openMeeting(id);
    else app.openMeetingForm(meetingOfEvent(e));
  }

  const day = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
  const whenOf = (e: ForeignEvent): string => (e.all_day ? t('foreign.all_day') : t('foreign.when', { from: e.start ?? '', to: e.end ?? '' }));
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'foreign-event', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="foreign-event-title"
  onclose={() => (foreign.open = null)}
  data-foreign-dialog
>
  {#if shown !== null}
    <h2 id="foreign-event-title">{shown.title === '' ? t('foreign.untitled') : markHidden(shown.title)}</h2>
    <dl>
      <dt>{t('foreign.details.when')}</dt>
      <dd data-foreign-when>{day.format(parseDate(shown.date) ?? new Date())}, {whenOf(shown)}</dd>
      <dt>{t('foreign.details.from')}</dt>
      <dd><SourceIcon icon={foreign.iconOf(shown)} label={t('foreign.source', { name: shown.sourceName })} /> <span data-foreign-from>{shown.sourceName}</span></dd>
    </dl>
    <p class="muted">{t('foreign.details.read_only')}</p>
    {#if app.canEditTime}<p class="muted" role="status" data-foreign-why>{why === null ? '' : t(`foreign.take.${why}`)}</p>{/if}
    <div class="actions">
      {#if shown.link !== null}
        <a href={shown.link} target="_blank" rel="noopener noreferrer" data-hint={t('foreign.details.link.hint', { host: new URL(shown.link).host })} data-foreign-link
          >{t('foreign.details.link')} <span aria-hidden="true">↗</span></a
        >
      {/if}
      <span class="spacer"></span>
      {#if app.canEditTime}
        <button
          type="button"
          aria-disabled={why === null ? undefined : 'true'}
          data-hint={t(why === null ? 'foreign.take.hint' : `foreign.take.${why}`)}
          onclick={() => why === null && shown !== null && void foreign.take(shown)}
          data-foreign-take>{t('foreign.take')}</button
        >
      {/if}
      {#if app.canTakeMeetings}
        <button
          type="button"
          data-hint={t(meeting === null ? 'foreign.meet.hint' : 'foreign.meet.open.hint')}
          onclick={() => shown !== null && void meet(shown)}
          data-foreign-meet={meeting ?? ''}>{t(meeting === null ? 'foreign.meet' : 'foreign.meet.open')}</button
        >
      {/if}
      <!-- first: the hint of the link would take the first Escape for itself -->
      <!-- svelte-ignore a11y_autofocus -->
      <button type="button" autofocus onclick={() => dialog?.close()} data-foreign-details-close>{t('foreign.close')}</button>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(30rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
    overflow-wrap: anywhere;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.2rem 0.8rem;
    margin: 0 0 0.6rem;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.8rem;
  }
  .spacer {
    flex: 1;
  }
  a {
    color: var(--accent);
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
  button[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }
</style>
