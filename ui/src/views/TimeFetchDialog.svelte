<script lang="ts">
  // *Fetch calendar entries ... (<name>)* (`app.timeFetch`): the entries of a day, a week or a span of days from another
  // page from disk that supplies them (web/suppliers.ts; casedesk-web for its work log). The person picks the span, the
  // fineness and what comes along (the supplier says what it offers), the supplier asks its own person, and what comes
  // back is checked like a file and sent to the engine as a dry run first; it is written only after *Import*. Which
  // entry is replaced is the engine's word (by key and source), as with the import of a file.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import type { App } from '../lib/app.svelte';
  import { daysOf } from '../lib/calendar';
  import type { TimeImportReport } from '../lib/contract';
  import { areaLabel } from '../lib/filter';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import type { BlocksDoc } from '../web/handoff';
  import { spanDays, type TimeQuery } from '../web/suppliers';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  const current = $derived(app.timeFetch);
  const supplier = $derived(current?.supplier ?? null);

  let span = $state<'day' | 'week' | 'free'>('day');
  let since = $state('');
  let until = $state('');
  let mode = $state<'merged' | 'exact'>('merged');
  let away = $state(false);
  let breaks = $state(false);
  let notes = $state(false);
  let area = $state('');
  /** What happens: the form, waiting for the supplier, the dry run of what came, the import done. */
  let phase = $state<'form' | 'waiting' | 'preview' | 'done'>('form');
  let doc = $state<BlocksDoc | null>(null);
  let report = $state<TimeImportReport | null>(null);
  /** Why nothing came, or why the engine took nothing: a key of the words and its detail. */
  let problem = $state<{ key: Key; detail: string } | null>(null);
  let busy = $state(false);
  let abort: AbortController | null = null;

  const areas = $derived(
    [...app.allAreaNames]
      .map((name) => ({ value: name, label: app.shortAreas ? areaLabel(name, app.allAreaNames) : name, title: name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  );

  $effect(() => {
    if (!dialog) return;
    if (current && !dialog.open) {
      const day = current.day;
      span = 'day';
      since = day;
      until = day;
      mode = current.supplier.options.modes[0] ?? 'merged';
      // what comes along is off at first (the plan's choice): the person ticks it
      away = false;
      breaks = false;
      notes = false;
      area = app.timeArea;
      phase = 'form';
      doc = null;
      report = null;
      problem = null;
      busy = false;
      dialog.showModal();
    }
    if (!current && dialog.open) dialog.close();
  });

  // An area the list does not offer is the first one it offers.
  $effect(() => {
    if (current && areas.length > 0 && !areas.some((a) => a.value === area)) area = areas[0]!.value;
  });

  /** The days of the span chosen: the day, its week, or the two days given. */
  const days = $derived.by(() => {
    const day = current?.day ?? '';
    if (span === 'day') return spanDays(day, day);
    if (span === 'week') {
      const week = daysOf('week', day);
      return week.length > 0 ? spanDays(week[0]!, week.at(-1)!) : null;
    }
    return spanDays(since, until);
  });

  async function ask(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!supplier || days === null || busy) return;
    const query: TimeQuery = {
      since: days[0]!,
      until: days.at(-1)!,
      mode,
      away: supplier.options.away && away,
      breaks: supplier.options.breaks && breaks,
      notes: supplier.options.notes && notes,
    };
    abort?.abort();
    abort = new AbortController();
    const signal = abort.signal;
    busy = true;
    problem = null;
    phase = 'waiting';
    const got = await app.fetchTime(supplier, query, signal);
    if (signal.aborted) return;
    if (!got.ok) {
      busy = false;
      phase = 'form';
      // the answers a supplier gives in words of their own (casedesk-web: refused, busy, unavailable); the rest with its
      // message
      const known: Record<string, Key> = {
        refused: 'time.fetch.refused',
        timeout: 'time.fetch.timeout',
        busy: 'time.fetch.busy',
        unavailable: 'time.fetch.unavailable',
      };
      const key = Object.hasOwn(known, got.code) ? known[got.code]! : 'time.fetch.bad';
      problem = { key, detail: key === 'time.fetch.bad' ? got.message : '' };
      return;
    }
    doc = got.doc;
    const dry = await app.importTime(area, $state.snapshot(got.doc) as unknown as Record<string, unknown>, true, signal);
    if (signal.aborted) return;
    busy = false;
    report = dry;
    phase = 'preview';
    if (dry === null) problem = { key: 'time.import.refused', detail: '' };
  }

  const changes = $derived(report ? report.added + report.replaced + report.removed : 0);
  const canImport = $derived(phase === 'preview' && doc !== null && report !== null && changes > 0 && !busy && !app.locked && !app.saving);

  async function run(): Promise<void> {
    if (!canImport || doc === null) return;
    busy = true;
    const done = await app.importTime(area, $state.snapshot(doc) as unknown as Record<string, unknown>, false);
    busy = false;
    if (done) {
      report = done;
      phase = 'done';
    } else problem = { key: 'time.import.refused', detail: '' };
  }

  function closed(): void {
    abort?.abort();
    abort = null;
    app.closeTimeFetch();
  }

  const countsOf = (r: TimeImportReport) => ({ added: r.added, replaced: r.replaced, removed: r.removed, unchanged: r.unchanged, kept: r.kept });
</script>

<dialog
  bind:this={dialog}
  class="time-fetch"
  use:floating={{ kind: 'time-fetch', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop={{ closeable: () => !busy }}
  aria-labelledby="time-fetch-title"
  onclose={closed}
  data-time-fetch
>
  <h2 id="time-fetch-title">{t('time.fetch.heading', { name: supplier?.name ?? '' })}</h2>
  <form onsubmit={(e) => void ask(e)} aria-labelledby="time-fetch-title">
    <fieldset disabled={phase !== 'form'}>
      <legend>{t('time.fetch.span')}</legend>
      <label data-hint={t('hint.form.time.fetch.day')}><input type="radio" name="span" value="day" bind:group={span} data-time-fetch-span="day" />{t('time.fetch.span.day', { day: current?.day ?? '' })}</label>
      <label data-hint={t('hint.form.time.fetch.week')}><input type="radio" name="span" value="week" bind:group={span} data-time-fetch-span="week" />{t('time.fetch.span.week')}</label>
      <label data-hint={t('hint.form.time.fetch.free', { n: 62 })}><input type="radio" name="span" value="free" bind:group={span} data-time-fetch-span="free" />{t('time.fetch.span.free')}</label>
      {#if span === 'free'}
        <div class="row">
          <label class="stack" data-hint={t('hint.form.time.fetch.since')}>
            <span>{t('time.fetch.since')}</span>
            <input type="date" name="since" bind:value={since} required data-time-fetch-since />
          </label>
          <label class="stack" data-hint={t('hint.form.time.fetch.until')}>
            <span>{t('time.fetch.until')}</span>
            <input type="date" name="until" bind:value={until} required data-time-fetch-until />
          </label>
        </div>
      {/if}
      {#if days === null}<p class="bad" data-time-fetch-span-bad>{t('time.fetch.span.bad', { n: 62 })}</p>{/if}
    </fieldset>
    {#if supplier && supplier.options.modes.length > 1}
      <fieldset disabled={phase !== 'form'}>
        <legend>{t('time.fetch.mode')}</legend>
        {#each supplier.options.modes as m (m)}
          <label data-hint={t(`hint.form.time.fetch.mode.${m}` as Key)}><input type="radio" name="mode" value={m} bind:group={mode} data-time-fetch-mode={m} />{t(`time.fetch.mode.${m}` as Key)}</label>
        {/each}
      </fieldset>
    {/if}
    {#if supplier && (supplier.options.away || supplier.options.breaks || supplier.options.notes)}
      <fieldset disabled={phase !== 'form'}>
        <legend>{t('time.fetch.along')}</legend>
        {#if supplier.options.away}<label data-hint={t('hint.form.time.fetch.away')}><input type="checkbox" name="away" bind:checked={away} data-time-fetch-away />{t('time.fetch.away')}</label>{/if}
        {#if supplier.options.breaks}<label data-hint={t('hint.form.time.fetch.breaks')}><input type="checkbox" name="breaks" bind:checked={breaks} data-time-fetch-breaks />{t('time.fetch.breaks')}</label>{/if}
        {#if supplier.options.notes}<label data-hint={t('hint.form.time.fetch.notes')}><input type="checkbox" name="notes" bind:checked={notes} data-time-fetch-notes />{t('time.fetch.notes')}</label>{/if}
      </fieldset>
    {/if}
    <label class="stack" data-hint={t('hint.form.time.import_area')}>
      <span>{t('time.import.area')}</span>
      <select name="area" bind:value={area} required disabled={phase !== 'form'} data-time-fetch-area>
        {#each areas as a (a.value)}<option value={a.value} title={a.title}>{a.label}</option>{/each}
      </select>
    </label>

    <div class="status" role="status" data-time-fetch-status>
      {#if phase === 'waiting'}<p class="muted">{t('time.fetch.waiting', { name: supplier?.name ?? '' })}</p>{/if}
      {#if problem}<p class="bad" data-time-fetch-problem>{t(problem.key, { name: supplier?.name ?? '' })}{problem.detail ? ` (${problem.detail})` : ''}</p>{/if}
      {#if doc && phase !== 'form'}<p class="muted">{t('time.import.counts', { entries: doc.entries.length, days: days?.length ?? 0 })}</p>{/if}
      {#if report}
        <p data-time-fetch-summary>{t('time.import.preview', countsOf(report))}</p>
        {#if report.failed > 0}
          <p class="warn">
            {t('time.import.failed', {
              n: report.failed,
              why: report.days.filter((d) => d.outcome === 'failed').map((d) => `${d.date}: ${d.error ?? d.code ?? ''}`).join('; '),
            })}
          </p>
        {/if}
        {#if phase === 'preview' && changes === 0}<p class="muted">{t('time.import.nothing')}</p>{/if}
        {#if phase === 'done'}<p class="ok" data-time-fetch-done>{t('time.import.done')}</p>{/if}
      {/if}
    </div>

    <div class="buttons">
      <span class="grow"></span>
      <button type="button" onclick={() => dialog?.close()} data-time-fetch-close>{t(phase === 'done' ? 'time.fetch.close' : 'time.form.cancel')}</button>
      {#if phase === 'form' || phase === 'waiting'}
        <!-- svelte-ignore a11y_autofocus -->
        <button type="submit" class="primary" disabled={days === null || busy} autofocus data-time-fetch-ask>{t('time.fetch.ask')}</button>
      {:else if phase === 'preview'}
        <button type="button" class="primary" disabled={!canImport} onclick={() => void run()} data-time-fetch-run>{t('time.import.run')}</button>
      {/if}
    </div>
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
  fieldset {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 0 0 0.6rem;
    padding: 0.4rem 0.7rem 0.6rem;
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 1rem;
  }
  fieldset label {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    flex-basis: 100%;
  }
  select,
  input[type='date'] {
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
  fieldset .bad {
    flex-basis: 100%;
    margin: 0;
  }
</style>
