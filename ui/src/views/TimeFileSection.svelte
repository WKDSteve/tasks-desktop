<script lang="ts">
  // The part of the dialog "Calendar file" for one calendar: where its file goes, which days and whether titles are shown
  // (busy unless the person says otherwise), and to have it written. The hub judges every field again; what became of the
  // last writing is shown as it says it. The dialog makes a new one for another calendar.
  import { onMount, tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { newTarget, targetProblem, type TimeCalendar, type TimeExportOrder, type TimeExportState, type TimeExportTarget } from '../lib/timeExport';
  import { timeExportTexts, type TimeExportKey } from '../lib/timeExportTexts';
  import TimeWindowFields from './TimeWindowFields.svelte';

  let {
    app,
    calendar,
    onclose,
    onchosen,
  }: {
    app: App;
    calendar: TimeCalendar;
    onclose: () => void;
    /** The calendars a file is set for, as the hub says them with every answer. */
    onchosen: (chosen: TimeCalendar[]) => void;
  } = $props();
  const t = (key: TimeExportKey, params: Record<string, string | number> = {}) => timeExportTexts.t(app.lang, key, params);
  // Fixed: an order that is still on its way when the person picks another calendar stays with this one.
  const own = untrack(() => calendar);
  const start = newTarget(own);

  let form: HTMLFormElement | undefined = $state();
  /** What the hub said last; undefined: not asked yet, null: it could not say. */
  let known = $state<TimeExportState | null | undefined>(undefined);
  let folder = $state(start.folder);
  let file = $state(start.file);
  let back = $state<number | null>(start.back);
  let ahead = $state<number | null>(start.ahead);
  let titles = $state<TimeExportTarget['titles']>(start.titles);
  let auto = $state(start.auto);
  let wrong = $state<ReturnType<typeof targetProblem>>(null);
  let failed = $state<string | null>(null);
  let busy = $state(false);

  function fill(target: TimeExportTarget): void {
    ({ folder, file, back, ahead, titles, auto } = target);
  }

  // once: the fields are the person's from then on
  onMount(async () => {
    known = await app.timeExport(own);
    if (known?.target) fill(known.target);
    if (known) onchosen(known.chosen);
  });

  const moment = (at: string): string => {
    const when = new Date(at);
    return Number.isNaN(when.getTime()) ? at : when.toLocaleString(app.lang, { dateStyle: 'medium', timeStyle: 'short' });
  };

  /** Tell the hub `order`; whether it took it (else `failed` says why). */
  async function tell(order: TimeExportOrder): Promise<boolean> {
    try {
      known = await app.setTimeExport(order, own);
      onchosen(known.chosen);
      return true;
    } catch (error) {
      failed = error instanceof Error && error.message !== '' ? error.message : t('time_export.failed');
      return false;
    }
  }

  async function submit(write: boolean): Promise<void> {
    if (busy || !known) return;
    // an empty number field is null: no day count, not zero
    const target: TimeExportTarget = { folder: folder.trim(), file: file.trim(), back: back ?? NaN, ahead: ahead ?? NaN, titles, auto };
    wrong = targetProblem(target);
    failed = null;
    if (wrong !== null) {
      await tick();
      form?.querySelector<HTMLElement>(`[data-time-export-field="${wrong}"], [data-time-window-field="${wrong}"]`)?.focus();
      return;
    }
    busy = true;
    if ((await tell({ target })) && write) await tell({ write: true });
    busy = false;
  }

  async function remove(): Promise<void> {
    busy = true;
    failed = null;
    if (await tell({ remove: true })) fill(newTarget(own));
    busy = false;
  }
</script>

<div role="status" data-time-export-state>
  {#if known === null}
    <p class="warn">{t('time_export.unread')}</p>
  {:else if known && known.target === null}
    <p class="muted">{t('time_export.none')}</p>
  {:else if known && known.last === null}
    <p class="muted">{t('time_export.unwritten')}</p>
  {:else if known?.last}
    {#if known.last.error !== null}
      <p class="warn" data-time-export-error>{t('time_export.failed_at', { at: moment(known.last.at), why: known.last.error })}</p>
    {:else}
      <p data-time-export-written>
        {t('time_export.written', { at: moment(known.last.at), n: known.last.count })}
        {#if known.last.open > 0}{t('time_export.open', { n: known.last.open })}{/if}
        {#if known.last.truncated}{t('time_export.truncated')}{/if}
      </p>
    {/if}
  {/if}
</div>
<form
  bind:this={form}
  novalidate
  aria-labelledby="time-export-title"
  onsubmit={(event) => {
    event.preventDefault();
    void submit(true);
  }}
>
  <label data-hint={t('time_export.folder.hint')}>
    <span>{t('time_export.folder')}</span>
    <input
      bind:value={folder}
      data-time-export-field="folder"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="none"
      translate="no"
      maxlength="1000"
      aria-invalid={wrong === 'folder'}
      aria-describedby={wrong === 'folder' ? 'time-export-problem' : undefined}
    />
  </label>
  <label data-hint={t('time_export.file.hint')}>
    <span>{t('time_export.file')}</span>
    <input
      bind:value={file}
      data-time-export-field="file"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="none"
      translate="no"
      maxlength="100"
      aria-invalid={wrong === 'file'}
      aria-describedby={wrong === 'file' ? 'time-export-problem' : undefined}
    />
  </label>
  <TimeWindowFields lang={app.lang} name="time-export" {wrong} problem="time-export-problem" bind:back bind:ahead bind:titles />
  <label class="choice" data-hint={t('time_export.auto.hint')}>
    <input type="checkbox" bind:checked={auto} data-time-export-auto />
    <span>{t('time_export.auto')}</span>
  </label>
  {#if wrong !== null}
    <p id="time-export-problem" class="warn" role="alert" data-time-export-problem>{t(`time_export.bad.${wrong}`)}</p>
  {/if}
  {#if failed !== null}
    <p class="warn" role="alert" data-time-export-failed>{failed}</p>
  {/if}
  <div class="actions">
    {#if known?.target}
      <button type="button" data-hint={t('time_export.remove.hint')} disabled={busy} onclick={() => void remove()} data-time-export-remove
        >{t('time_export.remove')}</button
      >
    {/if}
    <span class="spacer"></span>
    <button type="button" onclick={onclose} data-time-export-close>{t('time_export.close')}</button>
    <button type="button" disabled={busy || !known} onclick={() => void submit(false)} data-time-export-save>{t('time_export.save')}</button>
    <button type="submit" class="primary" disabled={busy || !known} data-time-export-write>{t('time_export.write')}</button>
  </div>
</form>

<style>
  .muted {
    color: var(--muted);
  }
  .warn {
    color: var(--warn);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .choice {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  input:not([type='checkbox']) {
    font: inherit;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
  }
  input[aria-invalid='true'] {
    border-color: var(--warn);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .spacer {
    flex: 1;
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
  .primary {
    border-color: var(--accent);
  }
</style>
