<script lang="ts">
  // The form of a calendar entry that is no meeting (`app.timeDraft`): a new one (`time_add`) or one of the calendar
  // (`time_set` with what changed, on the version of its day file; another day moves it). The engine judges every field
  // (a time that is none, a reason of a type that has none) and its refusal is said by the write; the page only lays the
  // form out. An imported entry changed here counts as changed by hand: an import of its day leaves it.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import type { App } from '../lib/app.svelte';
  import type { TimeEntryItem } from '../lib/contract';
  import { areaLabel } from '../lib/filter';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { calendarGrid } from '../lib/calendarGrid.svelte';
  import { stepOf } from '../lib/gridStep';
  import { openEnd } from '../lib/timeEnd';
  import {
    clockOf,
    endFollowingStart,
    layoutEntries,
    minutesOf,
    nextStart,
    previousEnd,
    TIME_REASONS,
    type Joint,
    type TimeEntryForm,
  } from '../lib/timeEntries';
  import { typeGroups, typeLabel } from '../lib/timeTypes';
  import { wallTime } from 'appkit-ui/zones';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let form = $state<TimeEntryForm | null>(null);
  let busy = $state(false);
  const draft = $derived(app.timeDraft);
  const entry = $derived(draft?.entry ?? null);
  const editable = $derived(app.canEditTime && !app.locked);

  const areas = $derived(
    [...app.allAreaNames]
      .map((name) => ({ value: name, label: app.shortAreas ? areaLabel(name, app.allAreaNames) : name, title: name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  );

  $effect(() => {
    if (!dialog) return;
    if (draft !== null && !dialog.open) {
      form = { ...draft.form };
      provisional = null;
      asked = null;
      busy = false;
      dialog.showModal();
    }
    if (draft === null && dialog.open) dialog.close();
  });

  /** The end after the beginning (the engine says the same; here the button waits for it). */
  const badTime = $derived(
    form !== null && !form.allDay && form.open !== true && ((minutesOf(form.start) ?? 0) >= (minutesOf(form.end === '00:00' ? '24:00' : form.end) ?? 0)),
  );
  const canSave = $derived(editable && form !== null && form.area !== '' && form.date !== '' && !badTime && !busy && !app.saving);

  // "End open": with the capability `time_open_entries` (way B, Stefan's decision of 2026-12-16) the entry keeps its
  // beginning and no end, the engine counts it up to now; a second press gives it an end again. Without it (way A) the
  // beginning and a step of the grid, a plain range until "end now" sets the end, said under the field so that the
  // press is seen even when the end was that already. "End now" is offered on the day of the entry once now is after
  // its beginning, and takes the minute of the click (it closes an open entry).
  // "Start now" and "end now" (Stefan's wish of 2026-12-16): always there for a timed entry, each sets the time of its
  // field to the minute of the click and nothing else (the day stays); a span that is none then says so like a typed
  // one (`badTime`), the button stays.
  const nowClock = (): string => wallTime(app.nowMs()).slice(11, 16);
  /** Way A: the end "end open" put in, said under the field until the form changes it. */
  let provisional = $state<string | null>(null);
  function endOpen(): void {
    if (!form) return;
    const end = openEnd(form.start, stepOf(calendarGrid(app)));
    if (app.canOpenTime) {
      form.open = form.open !== true;
      if (!form.open && end !== null && (form.end === '' || badTime)) form.end = end;
      return;
    }
    if (end === null) return;
    form.end = end;
    provisional = end;
  }
  function endAtNow(): void {
    if (!form) return;
    const now = nowClock();
    // nothing ends at 00:00: the field would read it as the end of the day (24:00), so it stays empty and the span says so
    form.end = now === '00:00' ? '' : now;
    form.open = false;
    provisional = null;
  }
  function startAtNow(): void {
    if (!form) return;
    form.start = nowClock();
  }

  // "Join the one before" and "up to the next one" (Stefan's wish of 2026-12-16): the beginning at the end of the entry
  // that ends last before it, the end at the beginning of the entry that begins next, with no minute between. The
  // neighbours are the entries of the day the page already shows (the calendar hands them over; a day it did not show,
  // or a form opened elsewhere, asks for its day once): display, the engine still judges the span.
  let asked = $state<{ date: string; items: readonly TimeEntryItem[] } | null>(null);
  let unread = $state<string | null>(null);
  const handed = $derived(draft?.near !== null && draft?.near !== undefined && form !== null && draft.near.days.includes(form.date) ? draft.near.items : null);
  $effect(() => {
    const date = form !== null && !form.allDay ? form.date : '';
    if (date === '' || handed !== null || asked?.date === date || !app.canTimeEntries) return;
    const abort = new AbortController();
    app.timeEntriesIn(date, date, abort.signal).then(
      (read) => {
        if (!abort.signal.aborted) asked = { date, items: read.items };
      },
      () => {
        // the day could not be read: the buttons say so instead of waiting for ever
        if (!abort.signal.aborted) unread = date;
      },
    );
    return () => abort.abort();
  });
  const dayItems = $derived(handed ?? (asked !== null && asked.date === form?.date ? asked.items : null));
  const placed = $derived(form !== null && dayItems !== null ? (layoutEntries(dayItems, [form.date]).timed.get(form.date) ?? []) : null);
  type Reason = 'none' | 'inside' | 'open' | 'start' | 'wait' | 'failed';
  const waiting = $derived<{ why: 'wait' | 'failed' }>({ why: unread !== null && unread === form?.date ? 'failed' : 'wait' });
  const before = $derived<Joint | { why: 'wait' | 'failed' }>(placed === null || form === null ? waiting : previousEnd(placed, entry?.id ?? null, minutesOf(form.start)));
  const after = $derived<Joint | { why: 'wait' | 'failed' }>(placed === null || form === null ? waiting : nextStart(placed, entry?.id ?? null, minutesOf(form.start)));
  const joinHint = (side: 'start_prev' | 'end_next', joint: Joint | { why: 'wait' | 'failed' }): string =>
    'at' in joint ? t(`hint.form.time.${side}` as Key) : t(`hint.form.time.${side}.${joint.why as Reason}` as Key);
  function startAtPrevious(): void {
    if (!form || !('at' in before)) return;
    const next = clockOf(before.at);
    // an end that already runs up to the next entry stays (else the order of the two buttons would matter)
    const joined = 'at' in after && form.end === clockOf(after.at);
    if (!joined) form.end = endFollowingStart(form.start, next, form.end, '00:00');
    form.start = next;
  }
  function endAtNext(): void {
    if (!form || !('at' in after)) return;
    form.end = clockOf(after.at);
    form.open = false;
    provisional = null;
  }

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!form || !canSave) return;
    busy = true;
    const done = await app.saveTimeEntry($state.snapshot(form) as TimeEntryForm, entry, draft?.origin ?? null);
    busy = false;
    if (done) app.closeTimeEntry();
  }

  async function remove(): Promise<void> {
    if (!entry || !editable || busy) return;
    busy = true;
    const done = await app.removeTimeEntry(entry);
    busy = false;
    if (done) app.closeTimeEntry();
  }
</script>

<dialog
  bind:this={dialog}
  class="time-entry"
  use:floating={{ kind: 'time-entry', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop={{ closeable: () => !busy }}
  aria-labelledby="time-entry-title"
  onclose={() => app.closeTimeEntry()}
  data-time-dialog
>
  {#if form}
    <form onsubmit={save}>
      <h2 id="time-entry-title">{t('time.form.heading')}</h2>
      {#if draft?.origin}<p class="muted" data-time-origin>{t('time.source', { source: draft.origin.source })}</p>{/if}
      {#if entry && (entry.source || entry.edited)}
        <p class="muted" data-time-origin>
          {#if entry.source}{t('time.source', { source: entry.source })}{/if}{#if entry.edited} · {t('time.edited')}{/if}
        </p>
      {/if}
      {#if !editable}<p class="muted">{t('time.form.read_only')}</p>{/if}
      <fieldset disabled={!editable}>
        <div class="row">
          <label data-hint={t('hint.form.time.area')}>
            <span>{t('time.form.area')}</span>
            <select bind:value={form.area} required data-time-area>
              {#each areas as a (a.value)}<option value={a.value} title={a.title}>{a.label}</option>{/each}
            </select>
          </label>
          <label data-hint={t('hint.form.time.date')}>
            <span>{t('time.form.date')}</span>
            <input type="date" bind:value={form.date} required data-time-date />
          </label>
        </div>
        <label class="check" data-hint={t('hint.form.time.all_day')}>
          <input type="checkbox" bind:checked={form.allDay} data-time-allday />
          <span>{t('time.form.all_day')}</span>
        </label>
        {#if !form.allDay}
          <div class="row">
            <label data-hint={t('hint.form.time.start')}>
              <span>{t('time.form.start')}</span>
              <input
                type="time"
                bind:value={() => form?.start ?? '', (v) => {
                  if (!form) return;
                  form.end = endFollowingStart(form.start, v, form.end, '00:00');
                  form.start = v;
                }}
                required
                data-time-start
              />
            </label>
            <label data-hint={t('hint.form.time.end')}>
              <span>{t('time.form.end')}</span>
              {#if form.open}
                <output class="open-end" data-time-end-is-open>{t('time.form.end_is_open')}</output>
              {:else}
                <input
                  type="time"
                  bind:value={() => form?.end ?? '', (v) => {
                    if (!form) return;
                    form.end = v;
                    provisional = null;
                  }}
                  required
                  aria-describedby="time-entry-bad time-entry-provisional"
                  data-time-end
                />
              {/if}
            </label>
          </div>
          {#if editable}
            <div class="row ends">
              <button
                type="button"
                onclick={startAtPrevious}
                aria-disabled={'at' in before ? undefined : 'true'}
                data-hint={joinHint('start_prev', before)}
                data-time-start-prev>{t('time.form.start_prev')}</button
              >
              <button type="button" onclick={startAtNow} data-hint={t('hint.form.time.start_now')} data-time-start-now>{t('time.form.start_now')}</button>
              <button type="button" onclick={endAtNow} data-hint={t('hint.form.time.end_now')} data-time-end-now>{t('time.form.end_now')}</button>
              <button
                type="button"
                onclick={endOpen}
                aria-pressed={app.canOpenTime ? form.open === true : undefined}
                data-hint={t(app.canOpenTime ? 'hint.form.time.end_open.live' : 'hint.form.time.end_open')}
                data-time-end-open>{t('time.form.end_open')}</button
              >
              <button
                type="button"
                onclick={endAtNext}
                aria-disabled={'at' in after ? undefined : 'true'}
                data-hint={joinHint('end_next', after)}
                data-time-end-next>{t('time.form.end_next')}</button
              >
            </div>
          {/if}
          <p id="time-entry-bad" class="bad" class:hidden={!badTime} role="status">{t('time.form.bad_time')}</p>
          <!-- way A: the end "end open" put in, said in words (the field may have held it already) -->
          <p id="time-entry-provisional" class="note" role="status" data-time-end-provisional>
            {provisional === null || form.open === true ? '' : t('time.form.end_open_set', { end: provisional })}
          </p>
          <!-- way B: an open entry counts up to now on its own day only; on a day gone by it counts nothing, check reports it -->
          <p class="note" role="status" data-time-open-past>{form.open === true && form.date < app.today ? t('time.form.open_past') : ''}</p>
        {/if}
        <div class="row">
          <label data-hint={t('hint.form.time.type')}>
            <span>{t('time.form.type')}</span>
            <select bind:value={form.type} data-time-type>
              <!-- a type the engine does not know is kept and listed: named here, or the field would be empty -->
              {#if entry && typeLabel(app.timeBook, entry.type, app.lang) === null}
                <option value={entry.type}>{t('time.type.unknown')}: {entry.type}</option>
              {/if}
              {#each typeGroups(app.timeBook) as group (group.category ?? '')}
                <optgroup label={t(`time.group.${group.category ?? 'other'}` as Key)}>
                  {#each group.types as info (info.name)}<option value={info.name}>{typeLabel(app.timeBook, info.name, app.lang)}</option>{/each}
                </optgroup>
              {/each}
            </select>
          </label>
          {#if form.type === 'absence'}
            <label data-hint={t('hint.form.time.reason')}>
              <span>{t('time.form.reason')}</span>
              <select bind:value={form.reason} data-time-reason>
                <option value="">{t('time.form.reason.none')}</option>
                {#each TIME_REASONS as reason (reason)}<option value={reason}>{t(`time.reason.${reason}` as Key)}</option>{/each}
              </select>
            </label>
          {/if}
        </div>
        <label data-hint={t('hint.form.time.title')}>
          <span>{t('time.form.title')}</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input type="text" bind:value={form.title} maxlength="300" spellcheck="true" autofocus data-time-title />
        </label>
        <label data-hint={t('hint.form.time.tags')}>
          <span>{t('time.form.tags')}</span>
          <input type="text" bind:value={form.tags} autocomplete="off" spellcheck="false" data-time-tags />
        </label>
        <label data-hint={t('hint.form.time.note')}>
          <span>{t('time.form.note')}</span>
          <textarea bind:value={form.note} rows="3" maxlength="2000" spellcheck="true" data-time-note></textarea>
        </label>
      </fieldset>
      <div class="buttons">
        {#if entry && editable}
          <button type="button" class="danger" onclick={() => void remove()} disabled={busy} data-time-remove>{t('time.form.remove')}</button>
        {/if}
        <span class="grow"></span>
        <button type="button" onclick={() => dialog?.close()} data-time-cancel>{t('time.form.cancel')}</button>
        {#if editable}
          <button type="submit" class="primary" disabled={!canSave} data-time-save>{t('time.form.save')}</button>
        {/if}
      </div>
    </form>
  {/if}
</dialog>

<style>
  dialog {
    width: min(34rem, calc(100vw - 2rem));
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.2rem;
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.6rem;
    font-size: 1.1rem;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  label.check {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }
  .row > label {
    flex: 1 1 10rem;
  }
  input,
  select,
  textarea {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    font: inherit;
    min-width: 0;
  }
  /* the look of the page's buttons, not the browser's: in dark the browser's face (#6b6b6b) under the text is 4.34, below 4.5 */
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    cursor: pointer;
  }
  button:disabled,
  button[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0 0 0.5rem;
  }
  .bad {
    color: var(--bad);
    margin: 0;
    font-size: 0.85rem;
  }
  /* the space of the message stays, so no button moves under the pointer */
  .bad.hidden {
    visibility: hidden;
  }
  .note {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  /* "end open" pressed: the end field says "open" in its place (way B) */
  .ends button[aria-pressed='true'] {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .open-end {
    display: block;
    border: 1px dashed var(--line);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    color: var(--muted);
    font-style: italic;
  }
  .buttons {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.8rem;
  }
  .grow {
    flex: 1;
  }
  .danger {
    color: var(--bad);
  }
</style>
