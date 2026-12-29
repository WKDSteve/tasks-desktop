<script lang="ts">
  // The calendars of other programs above the calendar and the day plan: a switch per source, how old what is shown is,
  // what could not be read, and the way to add or take away one. It reads the events of the days on view and hands them
  // to the grids (`lib/foreignCalendars.svelte.ts`); nothing of them is written into the vault.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { TimeEntryItem } from '../lib/contract';
  import { daysOld, OLD_FILE_DAYS, takenKeys, type CalendarsState } from '../lib/foreignCalendars';
  import { foreignOf } from '../lib/foreignCalendars.svelte';
  import { foreignTexts, type ForeignKey } from '../lib/foreignTexts';
  import type { Key } from '../lib/i18n';
  import { everyVisibleMinute } from '../lib/minuteTick';
  import CalendarSources from './CalendarSources.svelte';
  import ForeignEventDialog from './ForeignEventDialog.svelte';
  import SourceIcon from './SourceIcon.svelte';

  let { app, days, items = [] }: { app: App; days: readonly string[]; items?: readonly TimeEntryItem[] } = $props();
  const t = (key: ForeignKey | Key, params: Record<string, string | number> = {}) => foreignTexts.t(app.lang, key, params);
  const foreign = untrack(() => foreignOf(app));

  /** Minutes between two readings while the page is looked at (the hub asks a link again only when it is old). */
  const EVERY = 5;

  let known = $state.raw<CalendarsState | null>(null);
  let managing = $state(false);
  let reading = $state(false);
  let failed = $state(false);
  /** Counts up with every reading asked for by hand and every change of the sources. */
  let round = $state(0);
  let minutes = $state(0);
  // the next reading asks the links now
  let refresh = false;

  const vault = $derived(app.vaultList?.active);
  $effect(() => {
    void vault;
    if (!app.canCalendars) return;
    let here = true;
    // the events of another vault are not shown for a moment
    foreign.read = null;
    foreign.open = null;
    known = null;
    void app.calendars().then((found) => {
      if (here) known = found;
    });
    return () => (here = false);
  });

  // the own entries of these days: an event that is one of them already is drawn as such
  $effect(() => {
    foreign.taken = takenKeys(items);
  });

  const sources = $derived(known?.sources ?? []);
  $effect(() => {
    foreign.icons = new Map(sources.map((s) => [s.id, s.icon]));
  });
  const wanted = $derived(sources.some((s) => !foreign.hidden.has(s.id)));
  const first = $derived(days[0]);
  const last = $derived(days.at(-1));
  $effect(() => everyVisibleMinute(() => (minutes += 1)));
  const turn = $derived(Math.floor(minutes / EVERY));

  $effect(() => {
    void round;
    void turn;
    if (!wanted || first === undefined || last === undefined) {
      reading = false;
      failed = false;
      return;
    }
    const abort = new AbortController();
    const now = refresh;
    refresh = false;
    untrack(() => (reading = true));
    app.calendarEvents(first, last, now, abort.signal).then(
      (read) => {
        if (abort.signal.aborted) return;
        foreign.read = read;
        reading = false;
        failed = false;
      },
      () => {
        if (abort.signal.aborted) return;
        reading = false;
        failed = true;
      },
    );
    return () => abort.abort();
  });

  function again(): void {
    refresh = true;
    round += 1;
  }
  function changed(next: CalendarsState): void {
    known = next;
    // what a source taken away had is gone from view at once
    const ids = new Set(next.sources.map((s) => s.id));
    if (foreign.read) foreign.read = { ...foreign.read, sources: foreign.read.sources.filter((s) => ids.has(s.id)) };
    round += 1;
  }

  const readOf = (id: string) => foreign.read?.sources.find((s) => s.id === id);
  /** `14:05` of today, else with its day. */
  function moment(at: string | null): string {
    if (at === null) return '';
    const when = new Date(at);
    if (Number.isNaN(when.getTime())) return '';
    const today = when.toDateString() === new Date(app.nowMs()).toDateString();
    return when.toLocaleString(app.lang, today ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' });
  }
  const troubled = $derived((foreign.read?.sources ?? []).filter((s) => !foreign.hidden.has(s.id) && (s.error !== null || s.messages.length > 0)));
</script>

{#if app.canCalendars && (known === null || known.reader)}
  <div class="foreign" data-foreign>
    <div class="bar" role="group" aria-label={t('foreign.bar')}>
      {#each sources as s (s.id)}
        {@const at = moment(readOf(s.id)?.readAt ?? null)}
        {@const written = moment(readOf(s.id)?.fileAt ?? null)}
        {@const old = daysOld(readOf(s.id)?.fileAt ?? null, app.nowMs()) ?? 0}
        <label class="source" data-hint={t('foreign.show.hint')}>
          <input type="checkbox" checked={!foreign.hidden.has(s.id)} onchange={(e) => foreign.show(s.id, e.currentTarget.checked)} data-foreign-show={s.id} />
          <SourceIcon icon={s.icon} />
          <span class="name">{s.name}</span>
          {#if at !== '' && !foreign.hidden.has(s.id)}<small data-foreign-age={s.id}>{t('foreign.as_of', { at })}</small>{/if}
          {#if written !== '' && !foreign.hidden.has(s.id)}
            <small class:warn={old >= OLD_FILE_DAYS} data-foreign-file-age={s.id}
              >{old >= OLD_FILE_DAYS ? `⚠ ${t('foreign.file_of_days', { at: written, n: old })}` : t('foreign.file_of', { at: written })}</small
            >
          {/if}
        </label>
      {/each}
      {#if wanted}
        <button type="button" data-hint={t(known?.pick ? 'foreign.again.hint.pick' : 'foreign.again.hint')} aria-disabled={reading ? 'true' : undefined} onclick={() => !reading && again()} data-foreign-again
          >{t('foreign.again')}</button
        >
      {/if}
      <button type="button" aria-haspopup="dialog" data-hint={t(known?.pick ? 'foreign.manage.hint.pick' : 'foreign.manage.hint')} onclick={() => (managing = true)} data-foreign-manage>{t('foreign.manage')}</button>
      {#if reading && foreign.read === null}<small>{t('foreign.reading')}</small>{/if}
    </div>
    <!-- Always in the page, so that a screen reader hears it fill. -->
    <div role="status" data-foreign-status>
      {#if failed}<p class="warn" data-foreign-failed>{t('foreign.failed')}</p>{/if}
      {#each troubled as s (s.id)}
        {#if s.access}
          <p class="warn" data-foreign-access={s.id}>⚠ {t('foreign.access', { name: s.name })}</p>
        {:else if s.error !== null}
          {@const at = moment(s.readAt)}
          <p class="warn" data-foreign-error={s.id}>⚠ {t('foreign.source_failed', { name: s.name, why: s.error })}{at !== '' && s.events.length > 0 ? ` ${t('foreign.source_old', { at })}` : ''}</p>
        {/if}
        {#if s.messages.length > 0}
          <details data-foreign-messages={s.id}>
            <summary>{t('foreign.left_out', { name: s.name, n: s.messages.length })}</summary>
            <ul>{#each s.messages.slice(0, 20) as message, i (i)}<li>{message}</li>{/each}</ul>
          </details>
        {/if}
      {/each}
    </div>
  </div>
  <CalendarSources {app} {known} open={managing} onclose={() => (managing = false)} onchanged={changed} />
  <ForeignEventDialog {app} />
{/if}

<style>
  .foreign {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.9rem;
    font-size: 0.9rem;
  }
  .source {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    max-width: 100%;
  }
  .name {
    overflow-wrap: anywhere;
  }
  small {
    color: var(--muted);
  }
  p,
  details {
    margin: 0;
    font-size: 0.85rem;
  }
  details {
    color: var(--muted);
  }
  ul {
    margin: 0.2rem 0;
    padding-left: 1.2rem;
  }
  .warn {
    color: var(--warn);
    overflow-wrap: anywhere;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    font-size: 0.85rem;
    cursor: pointer;
  }
  button[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }
</style>
