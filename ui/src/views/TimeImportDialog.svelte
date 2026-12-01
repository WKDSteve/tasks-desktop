<script lang="ts">
  // The import of a `time-blocks/1` file (casedesk's `:Cases worklog blocks`, or any other program) into an area
  // (`app.timeImportOpen`). The file picked is read here, its shape checked (`readBlocksFile`), and sent to the engine
  // first as a dry run (`time_import`): the report says what would be added, replaced and removed, and which entries were
  // changed by hand and stay. The import runs only when the person confirms that report. Which entry is replaced is the
  // engine's word (by key and source); the page lays the report out.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import type { App } from '../lib/app.svelte';
  import type { TimeImportReport } from '../lib/contract';
  import { areaLabel } from '../lib/filter';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { readBlocksFile, type BlocksFile } from '../lib/timeEntries';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();
  let area = $state('');
  let picked = $state<BlocksFile | null>(null);
  /** The report of the dry run for the file and area shown, or of the import done. */
  let report = $state<{ report: TimeImportReport; dry: boolean } | null>(null);
  let refused = $state(false);
  let busy = $state(false);
  const open = $derived(app.timeImportOpen);

  const areas = $derived(
    [...app.allAreaNames]
      .map((name) => ({ value: name, label: app.shortAreas ? areaLabel(name, app.allAreaNames) : name, title: name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  );

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      area = app.timeArea;
      picked = null;
      report = null;
      refused = false;
      busy = false;
      // the field forgets the file of the last time: the same file picked again is a change (the import of a day again)
      if (fileInput) fileInput.value = '';
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  });

  // An area the list does not offer is the first one it offers.
  $effect(() => {
    if (open && areas.length > 0 && !areas.some((a) => a.value === area)) area = areas[0]!.value;
  });

  async function pick(e: Event): Promise<void> {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    report = null;
    refused = false;
    picked = file ? readBlocksFile(await file.text()) : null;
  }

  // The dry run follows the file and the area: nothing is written.
  $effect(() => {
    const file = picked;
    const where = area;
    if (!open || file === null || !file.ok || where === '') return;
    const abort = new AbortController();
    busy = true;
    app
      .importTime(where, $state.snapshot(file.doc) as Record<string, unknown>, true, abort.signal)
      .then((r) => {
        if (abort.signal.aborted) return;
        busy = false;
        report = r ? { report: r, dry: true } : null;
        refused = r === null;
      });
    return () => abort.abort();
  });

  /** The counts of a report, for its line. */
  const countsOf = (r: TimeImportReport) => ({
    added: r.added,
    replaced: r.replaced,
    removed: r.removed,
    unchanged: r.unchanged,
    kept: r.kept,
  });
  const changes = $derived(report ? report.report.added + report.report.replaced + report.report.removed : 0);
  const canImport = $derived(picked?.ok === true && report?.dry === true && changes > 0 && !busy && !app.locked && !app.saving);

  async function run(): Promise<void> {
    if (!picked?.ok || !canImport) return;
    busy = true;
    const r = await app.importTime(area, $state.snapshot(picked.doc) as Record<string, unknown>, false);
    busy = false;
    if (r) report = { report: r, dry: false };
    else refused = true;
  }
</script>

<dialog
  bind:this={dialog}
  class="time-import"
  use:floating={{ kind: 'time-import', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop={{ closeable: () => !busy }}
  aria-labelledby="time-import-title"
  onclose={() => app.closeTimeImport()}
  data-time-import
>
  <h2 id="time-import-title">{t('time.import.heading')}</h2>
  <div class="row">
    <label data-hint={t('hint.form.time.file')}>
      <span>{t('time.import.file')}</span>
      <!-- svelte-ignore a11y_autofocus -->
      <input bind:this={fileInput} type="file" accept=".json,application/json" onchange={(e) => void pick(e)} autofocus data-time-file />
    </label>
    <label data-hint={t('hint.form.time.import_area')}>
      <span>{t('time.import.area')}</span>
      <select bind:value={area} required data-time-import-area>
        {#each areas as a (a.value)}<option value={a.value} title={a.title}>{a.label}</option>{/each}
      </select>
    </label>
  </div>

  <div class="status" role="status" data-time-import-status>
    {#if picked && !picked.ok}
      <p class="bad">{t(`time.import.why.${picked.why}` as Key)}</p>
    {:else if picked?.ok}
      <p class="muted">{t('time.import.counts', { entries: picked.entries, days: picked.days })}</p>
    {/if}
    {#if refused}
      <p class="bad" data-time-import-refused>{t('time.import.refused')}</p>
    {:else if report}
      <p data-time-import-summary>{t('time.import.preview', countsOf(report.report))}</p>
      {#if report.report.failed > 0}
        <p class="warn" data-time-import-failed>
          {t('time.import.failed', {
            n: report.report.failed,
            why: report.report.days.filter((d) => d.outcome === 'failed').map((d) => `${d.date}: ${d.error ?? d.code ?? ''}`).join('; '),
          })}
        </p>
      {/if}
      {#if report.dry && changes === 0}<p class="muted">{t('time.import.nothing')}</p>{/if}
      {#if !report.dry}<p class="ok" data-time-import-done>{t('time.import.done')}</p>{/if}
    {/if}
  </div>

  <form method="dialog" class="buttons">
    <span class="grow"></span>
    <button type="submit" data-time-import-close>{t('time.form.cancel')}</button>
    {#if report?.dry !== false}
      <button type="button" class="primary" disabled={!canImport} onclick={() => void run()} data-time-import-run>{t('time.import.run')}</button>
    {/if}
  </form>
</dialog>

<style>
  dialog {
    width: min(36rem, calc(100vw - 2rem));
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
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }
  .row > label {
    flex: 1 1 12rem;
  }
  select,
  input[type='file'] {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    font: inherit;
    min-width: 0;
  }
  .status {
    min-height: 2.8rem;
    margin: 0.6rem 0;
    overflow-wrap: anywhere;
  }
  .status p {
    margin: 0 0 0.3rem;
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .warn {
    color: var(--warn);
  }
  .bad {
    color: var(--bad);
  }
  .ok {
    color: var(--ok);
  }
  .buttons {
    display: flex;
    gap: 0.5rem;
  }
  .grow {
    flex: 1;
  }
</style>
