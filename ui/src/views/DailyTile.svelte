<script lang="ts">
  // The tile Today: what happened in a period, in the evaluations the person chose. Three icons in its corner: turn the
  // page (a day, a week, a month, or days that are typed, and back and forth through them), print or save it (an image,
  // or a page for the printer or a PDF), and choose what is counted. The made and the changed tasks are counted from the
  // snapshot; the finished ones and what is derived from them are asked of the engine (the Backlogs). The filter of the
  // list holds here too: the open tasks are those the list shows, the finished ones are narrowed the same way by the
  // parts of the filter a finished task carries, and the tile names the parts it could not take for them.
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { Finished } from '../lib/contract';
  import {
    canPage,
    currentPeriod,
    FINISHED_PAGE,
    FINISHED_READ,
    finishedFilter,
    finishedOf,
    holdsDay,
    listIsPart,
    METRICS,
    metricValues,
    narrowFinished,
    PERIOD_MODES,
    periodDays,
    periodTasks,
    shiftPeriod,
    type DailyPrefs,
    ignoredPartKey,
    type IgnoredPart,
    type Metric,
    type Period,
    type PeriodMode,
  } from '../lib/daily';
  import { dailyPng, printDaily, saveBlob, type DailyRow } from '../lib/dailyExport';
  import { narrows } from '../lib/filter';
  import Lazy from './Lazy.svelte';
  import { uniqueFinished } from '../lib/finishedRead';
  import { translate, type Key } from '../lib/i18n';
  import DailyList, { type DailyGroup } from './DailyList.svelte';

  // `machineChoice`: the tile offers the choice of a machine itself, where the page has no overview to put it under.
  let { app, machineChoice = true }: { app: App; machineChoice?: boolean } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const prefs = $derived(app.dailyPrefs);
  /** The day the period is turned to; `null` follows today, over midnight too: whenever the mode is chosen anew, and on the period that holds today. */
  let anchor = $state<string | null>(null);
  // A custom period carries its own days (kept in the profile); the others are the one around the anchor.
  const period = $derived<Period>(
    prefs.mode === 'custom'
      ? currentPeriod('custom', app.today, { from: prefs.from, to: prefs.to })
      : { mode: prefs.mode, anchor: anchor ?? app.today },
  );
  const days = $derived(periodDays(period));
  const isToday = $derived(prefs.mode === 'day' && days.since === app.today);

  // Which popup is open (the three icons share one place).
  let open = $state<'period' | 'print' | 'metrics' | null>(null);
  /** The float with the tasks behind a number (or, from the title, behind the three of the period). */
  let listed = $state<Metric | 'all' | null>(null);
  let card = $state<HTMLElement | undefined>();

  function choose(next: Partial<DailyPrefs>): void {
    app.setDailyPrefs({ ...prefs, ...next });
  }

  function pickMode(mode: PeriodMode): void {
    anchor = null;
    choose({ mode });
  }

  function turn(direction: -1 | 1): void {
    const moved = shiftPeriod(period, direction);
    if (moved.mode === 'custom') choose({ from: moved.from, to: moved.to });
    else anchor = holdsDay(moved, app.today) ? null : moved.anchor;
  }

  /** The person turned away from today: the way back is offered. */
  const away = $derived(!holdsDay(period, app.today));
  let prevButton = $state<HTMLButtonElement | undefined>();

  /**
   * Back to the period that holds today, as long as the one shown. Days that were named have no such period: the tile
   * goes to the day of today and follows it, and the named days stay for the next time "Period" is chosen.
   */
  async function backToToday(): Promise<void> {
    if (prefs.mode === 'custom') pickMode('day');
    else anchor = null;
    // the button is gone with the next drawing: the focus goes to its neighbour, not to the page's body
    await tick();
    prevButton?.focus();
  }

  function toggleMetric(metric: Metric, on: boolean): void {
    const next = METRICS.filter((m) => (m === metric ? on : prefs.metrics.includes(m)));
    choose({ metrics: next });
  }

  /** The finished tasks of the days, a page at a time (the engine's page is short), up to `FINISHED_READ`; `null` on a failure. */
  async function readFinished(
    since: string,
    until: string,
    area: string | undefined,
    items: boolean,
    signal: AbortSignal,
    /** `created`: the tasks made in the days, whenever finished (capability `finished_window`); else finished in them. */
    window?: 'created',
  ): Promise<Finished | null> {
    // The tasks made in the days are not narrowed to a machine: a task is made on none.
    const scope = window === undefined ? app.machineScope() : {};
    const asked = { ...(area !== undefined ? { area } : {}), ...(window !== undefined ? { window } : {}), since, until, ...scope };
    try {
      // The figures (total, effort, kinds, priorities) are the engine's over all that match, whatever the page: one
      // question of one entry is enough unless the entries themselves are needed (see `needsItems`).
      if (!items) return await app.finished({ ...asked, limit: 1, offset: 0 }, signal);
      let all: Finished | undefined;
      let offset = 0;
      for (;;) {
        const page = await app.finished({ ...asked, limit: FINISHED_PAGE, offset }, signal);
        all = all ? { ...all, items: [...all.items, ...page.items] } : page;
        offset += FINISHED_PAGE;
        if (page.items.length < FINISHED_PAGE || offset >= Math.min(page.total, FINISHED_READ)) return { ...all, items: uniqueFinished(all.items) };
      }
    } catch {
      return null;
    }
  }

  // The finished tasks of the period: asked again when the snapshot or the period changes, and only when a chosen
  // evaluation needs them.
  // An answer is kept with the days it is for: while the next period is on its way the old numbers are not shown under
  // the new days (a dash instead).
  // The filter of the list: one area (or area group) is asked of the engine, which keeps the read short; the rest is
  // applied to what was read.
  const filtered = $derived(narrows(app.filter));
  // With `finished_dates` a finished entry carries who it is for, its category, severity and dates: those parts hold too.
  const forFinished = $derived(finishedFilter(app.matchFilter(app.filter), app.can('finished_dates')));
  const area = $derived(filtered ? app.finishedArea : undefined);
  // A question that failed (not one given up): the figures say so and a press asks again, `retries` is read by both questions.
  let finishedFailed = $state(false);
  let madeFailed = $state(false);
  let retries = $state(0);
  const failed = $derived(finishedFailed || madeFailed);
  const machine = $derived(app.machineScope().machine?.[0] ?? '');
  let answer = $state<{ since: string; until: string; area: string | undefined; machine: string; full: boolean; doc: Finished } | null>(null);
  const read = $derived(
    answer !== null && answer.since === days.since && answer.until === days.until && answer.area === area && answer.machine === machine
      ? answer.doc
      : null,
  );
  // The tasks made in the period and finished since are the engine's to count (`finished_created`): made and balance need them.
  const madeKnown = $derived(app.can('finished_created'));
  // The engine counts the tasks made in the period, whenever finished (`finished_window`): made and balance take those,
  // asked by the day made; the finished ones of the period are then needed for the balance only, not for made.
  const windowKnown = $derived(app.can('finished_window'));
  const needsMade = $derived(windowKnown && prefs.metrics.some((m) => m === 'created' || m === 'balance'));
  const needsFinished = $derived(
    prefs.metrics.some(
      (m) =>
        (m !== 'created' && m !== 'changed' && m !== 'balance') ||
        ((madeKnown || windowKnown) && m === 'balance') ||
        (madeKnown && !windowKnown && m === 'created'),
    ),
  );
  // The entries are read (pages of the engine, several questions) only for what is counted from them: the quick wins
  // and the commits, a filter the page applies, or the list of tasks behind a figure. The other figures are the engine's.
  const rest = $derived(area !== undefined ? { ...forFinished.filter, areas: [] } : forFinished.filter);
  // A plain yes or no: `rest` is a new object whenever the filter is worked out anew, which is no reason to ask again.
  const restNarrows = $derived(narrows(rest));
  const needsItems = $derived(
    needsFinished && (restNarrows || prefs.metrics.some((m) => m === 'quick' || m === 'commits') || listed !== null),
  );
  // What was read of a period, by its days and what it was narrowed to: shown at once when the tile turns back to it, while
  // the engine is asked anew.
  const seen = new Map<string, Finished>();
  /** The periods kept: enough to turn back and forth, not a history. */
  const SEEN_MAX = 40;
  const seenKey = (window: 'finished' | 'created', since: string, until: string, name: string | undefined, items: boolean, on: string): string =>
    JSON.stringify([window, since, until, name ?? '', items, on]);
  function see(key: string, doc: Finished): void {
    seen.delete(key);
    seen.set(key, doc);
    if (seen.size > SEEN_MAX) seen.delete(seen.keys().next().value as string);
  }
  // The period shown is asked first. Once it is there and the tile rests, the one before and the one after it (never past
  // today) are read, one after the other, so that turning to them shows their figures at once.
  const NEXT_WAIT = 1500;
  $effect(() => {
    const shownPeriod = period;
    const [name, items, on, made, madeItems] = [area, needsItems, machine, needsMade, restNarrows];
    // the entries of a period are pages of the engine: read only when they are asked for
    if (items || madeItems || !app.can('finished')) return;
    if ((needsFinished && read === null) || (made && madeFinished === null) || shownPeriod.mode === 'custom') return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      for (const direction of [-1, 1] as const) {
        const next = shiftPeriod(shownPeriod, direction);
        const { since, until } = periodDays(next);
        if (since > app.today) continue;
        for (const window of [...(needsFinished ? (['finished'] as const) : []), ...(made ? (['created'] as const) : [])]) {
          const key = seenKey(window, since, until, name, false, window === 'created' ? '' : on);
          if (seen.has(key) || controller.signal.aborted) continue;
          const doc = await readFinished(since, until, name, false, controller.signal, window === 'created' ? window : undefined);
          if (doc !== null && !controller.signal.aborted) see(key, doc);
        }
      }
    }, NEXT_WAIT);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });
  $effect(() => {
    const { since, until } = days;
    const name = area;
    const items = needsItems;
    const on = machine;
    void app.snapshot?.rev;
    void retries;
    finishedFailed = false;
    if (!needsFinished || !app.can('finished')) {
      answer = null;
      return;
    }
    const key = seenKey('finished', since, until, name, items, on);
    const before = seen.get(key);
    if (before) answer = { since, until, area: name, machine: on, full: items, doc: before };
    const controller = new AbortController();
    void readFinished(since, until, name, items, controller.signal).then((doc) => {
      if (controller.signal.aborted) return;
      if (doc !== null) see(key, doc);
      answer = doc === null ? null : { since, until, area: name, machine: on, full: items, doc };
      finishedFailed = doc === null;
    });
    return () => controller.abort();
  });
  // What is left to narrow by on the page: the areas are not, when the engine was asked for them. Nothing left, the
  // engine's figures stand as they are (exact, also beyond what was read).
  const narrowed = $derived(read !== null && restNarrows ? narrowFinished(read, rest) : null);
  const finished = $derived(narrowed?.doc ?? read);

  // The finished tasks made in the period, whenever finished: their number, asked by the day made. The entries are read
  // only when the page narrows them by the filter; kept with the days they are for, as the finished ones are.
  let madeAnswer = $state<{ since: string; until: string; area: string | undefined; items: boolean; doc: Finished } | null>(null);
  $effect(() => {
    const { since, until } = days;
    const name = area;
    const items = restNarrows;
    void app.snapshot?.rev;
    void retries;
    madeFailed = false;
    if (!needsMade || !app.can('finished')) {
      madeAnswer = null;
      return;
    }
    const key = seenKey('created', since, until, name, items, '');
    const before = seen.get(key);
    if (before) madeAnswer = { since, until, area: name, items, doc: before };
    const controller = new AbortController();
    void readFinished(since, until, name, items, controller.signal, 'created').then((doc) => {
      if (controller.signal.aborted) return;
      if (doc !== null) see(key, doc);
      madeAnswer = doc === null ? null : { since, until, area: name, items, doc };
      madeFailed = doc === null;
    });
    return () => controller.abort();
  });
  const madeFinished = $derived.by<{ total: number; partial: boolean } | null | undefined>(() => {
    if (!needsMade) return undefined;
    const a = madeAnswer;
    // An answer of one entry cannot be narrowed on the page: it counts only once the entries are there.
    const items = restNarrows;
    if (a === null || a.since !== days.since || a.until !== days.until || a.area !== area || a.items !== items) return null;
    if (!items) return { total: a.doc.total, partial: false };
    const n = narrowFinished(a.doc, rest);
    return { total: n.doc.total, partial: n.cut };
  });

  const counted = $derived(filtered ? app.shown : app.tasks);
  // The commits of the person in the repos of the tiles stand for the figure where the hub tells them; else it counts
  // the commits the finished tasks name.
  // Asking takes seconds with many repos: until then a dash stands there, not the other figure.
  let repoSum = $state<{ value: number; atLeast: boolean } | null | undefined>(undefined);
  const wantsCommits = $derived(prefs.metrics.includes('commits'));
  const fromRepos = $derived(wantsCommits ? repoSum : null);
  const asking = $derived(wantsCommits && repoSum === undefined);
  const counts = $derived(metricValues(counted, finished, days, narrowed?.cut ?? false, madeKnown, madeFinished));
  // Made minus finished says nothing of one machine (a task is made on none), and the repos do not say on which
  // machine a commit was made: with a machine chosen the commits are those its finished tasks name.
  const values = $derived(
    machine !== ''
      ? { ...counts, balance: { value: null, partial: false } }
      : asking
        ? { ...counts, commits: { value: null, partial: false } }
        : fromRepos
          ? { ...counts, commits: { value: fromRepos.value, partial: fromRepos.atLeast } }
          : counts,
  );
  /** What a figure means: made and balance take the tasks finished after the period too, where the engine counts them. */
  const hintOf = (metric: Metric): string =>
    t((windowKnown && (metric === 'created' || metric === 'balance') ? `hint.ui.daily.m.${metric}.all` : `hint.ui.daily.m.${metric}`) as Key);
  const partName = (part: IgnoredPart): string => t(ignoredPartKey(part) as Key);
  /** The parts of the filter not taken for the finished tasks, in words; only while a figure of them is shown. */
  const ignoredText = $derived(needsFinished ? forFinished.ignored.map(partName).join(', ') : '');

  const shownMetrics = $derived(METRICS.filter((m) => prefs.metrics.includes(m)));

  const title = $derived(
    isToday ? t('daily.title') : t(`daily.mode.${prefs.mode}` as Key),
  );
  const rangeText = $derived(days.since === days.until ? days.since : `${days.since} – ${days.until}`);
  /** The days as an export names them, with the word that the filter of the list holds. */
  const exportRange = $derived(filtered ? `${rangeText} · ${t('daily.filtered')}` : rangeText);

  function textOf(metric: Metric): string {
    const v = values[metric];
    if (v.value === null) return failed ? '!' : '–';
    // A balance shows its sign: the pile grew (+) or shrank (-).
    const n = metric === 'balance' && v.value > 0 ? `+${v.value}` : `${v.value}`;
    return `${v.partial ? '≥ ' : ''}${n}`;
  }

  // The float with the tasks behind a number (or, from the title, behind the three of the period): chosen with the same
  // functions the numbers are counted with.
  const openTasks = $derived(periodTasks(counted, days));

  function groupOf(metric: Metric): DailyGroup | null {
    const heading = `${textOf(metric)} ${t(`daily.m.${metric}` as Key)}`;
    // The list holds the open tasks made in the period; those made in it and finished since are counted, not listed.
    if (metric === 'created') {
      return { key: metric, heading, cut: (madeKnown || windowKnown) && (values.created.value ?? 0) > openTasks.created.length, open: openTasks.created, list: () => app.listCreatedIn(days) };
    }
    if (metric === 'balance') return null;
    // The list has no filter for "changed but not made" in the days: no way there that would show more than were counted.
    if (metric === 'changed') return { key: metric, heading, cut: false, open: openTasks.changed };
    // Only the figures are read until a list is asked for: the entries follow in a moment.
    if (finished === null || answer?.full !== true) return null;
    return {
      key: metric,
      heading,
      // Of the read ones, not of the narrowed (whose number is all there is): more finished than read is a part.
      cut: read !== null && listIsPart(read, values[metric].partial),
      finished: finishedOf(metric, finished),
      ...(metric === 'effort' ? { extra: 'effort' as const } : metric === 'commits' ? { extra: 'commit' as const } : {}),
      // The view Done narrows by one area only: it shows these tasks when nothing else of the filter narrows them.
      ...(metric === 'finished' && !narrows(rest) ? { list: () => app.showFinishedIn(days) } : {}),
    };
  }

  const groups = $derived.by<DailyGroup[] | null>(() => {
    if (listed === null) return null;
    const keys: Metric[] = listed === 'all' ? ['finished', 'created', 'changed'] : [listed];
    return keys.map(groupOf).filter((g): g is DailyGroup => g !== null);
  });
  const listTitle = $derived(
    listed === null ? '' : `${listed === 'all' ? title : `${textOf(listed)} ${t(`daily.m.${listed}` as Key)}`} · ${rangeText}`,
  );

  const rows = $derived<DailyRow[]>(shownMetrics.map((m) => ({ label: t(`daily.m.${m}` as Key), value: textOf(m) })));

  /** What the page shows, as plain colours for the canvas: asked of an element, so that `light-dark()` follows the theme. */
  function colors() {
    const resolve = (css: string): string => {
      const probe = document.createElement('span');
      probe.style.color = css;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    return { background: resolve('var(--bg)'), text: resolve('var(--text)'), muted: resolve('var(--muted)') };
  }

  async function saveImage(): Promise<void> {
    open = null;
    const blob = await dailyPng(document, colors(), title, exportRange, rows);
    if (blob === null || !saveBlob(document, `tasks-${days.since}${days.since === days.until ? '' : `_${days.until}`}.png`, blob)) {
      app.tell('error', 'daily.png_failed');
    }
  }

  function print(): void {
    open = null;
    printDaily(document, window, title, exportRange, rows);
  }

  function onWindowClick(event: MouseEvent): void {
    // the way the click took, not where its target is now: "Back to today" is gone from the tile by the time this runs
    if (open !== null && card && !event.composedPath().includes(card)) open = null;
  }
  function onKey(event: KeyboardEvent): void {
    // A task docked beside the page was opened last: Escape closes it first (App).
    if (event.key === 'Escape' && open !== null && !app.taskDocked) {
      event.stopPropagation();
      open = null;
    }
  }
</script>

<svelte:window onclick={onWindowClick} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section data-tile="daily" class="card daily" aria-label={t('daily.title')} bind:this={card} onkeydown={onKey}>
  {#if machineChoice}
    <Lazy {app} words={false} load={() => import('./MachineFilter.svelte')} extra={{ note: 'machines.daily' as const }} />
  {/if}
  <header>
    <h2 class="eyebrow" data-hint={t('hint.ui.daily')}>
      <button type="button" class="all" data-all data-hint={t('daily.list.all', { range: rangeText })} onclick={() => (listed = 'all')}
        >{title} <span class="muted day" data-range>{rangeText}</span></button
      >
    </h2>
    <div class="icons">
      <!-- before the arrows: the row is held at its right end, so they stay where they are when it comes and goes -->
      {#if away}
        <button type="button" class="icon" data-today aria-label={t('daily.today')} data-hint={t('hint.ui.daily.today')} onclick={() => void backToToday()}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3M7 10h2" /></svg>
        </button>
      {/if}
      <button type="button" class="icon" data-turn="prev" bind:this={prevButton} aria-label={t('daily.prev')} data-hint={t('daily.prev')} disabled={!canPage(period, -1, app.today)} onclick={() => turn(-1)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>
      </button>
      <button type="button" class="icon" data-turn="next" aria-label={t('daily.next')} data-hint={t('daily.next')} disabled={!canPage(period, 1, app.today)} onclick={() => turn(1)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
      </button>
      <button type="button" class="icon" data-popup="period" aria-expanded={open === 'period'} aria-label={t('daily.period')} data-hint={t('hint.ui.daily.period')} onclick={() => (open = open === 'period' ? null : 'period')}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3zM3 2v12M6 5h4M6 8h4" /></svg>
      </button>
      <button type="button" class="icon" data-popup="print" aria-expanded={open === 'print'} aria-label={t('daily.print')} data-hint={t('hint.ui.daily.print')} onclick={() => (open = open === 'print' ? null : 'print')}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6V2h8v4M4 11H2V6h12v5h-2M4 9h8v5H4z" /></svg>
      </button>
      <button type="button" class="icon" data-popup="metrics" aria-expanded={open === 'metrics'} aria-label={t('daily.metrics')} data-hint={t('hint.ui.daily.metrics')} onclick={() => (open = open === 'metrics' ? null : 'metrics')}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4 4 5.5 6.5 3M2.5 9 4 10.5 6.5 8M9 4h5M9 9h5M2.5 14 4 15M9 14h5" /></svg>
      </button>
      <button type="button" class="hide" aria-label={t('today.hide')} title={t('today.hide')} onclick={() => app.hideTile('daily')}>×</button>
    </div>
  </header>

  {#if open === 'period'}
    <div class="popup" role="group" aria-label={t('daily.period')}>
      <fieldset>
        <legend class="muted">{t('daily.view')}</legend>
        {#each PERIOD_MODES as mode (mode)}
          <label data-hint={t('hint.form.period')}><input type="radio" name="daily-mode" value={mode} checked={prefs.mode === mode} onchange={() => pickMode(mode)} /> {t(`daily.mode.${mode}` as Key)}</label>
        {/each}
      </fieldset>
      {#if prefs.mode === 'custom'}
        <div class="custom">
          <label data-hint={t('hint.form.period.from')}>{t('daily.from')} <input type="date" data-date="from" value={days.since} max={app.today} onchange={(e) => choose({ from: e.currentTarget.value, to: prefs.to ?? days.until })} /></label>
          <label data-hint={t('hint.form.period.to')}>{t('daily.to')} <input type="date" data-date="to" value={days.until} max={app.today} onchange={(e) => choose({ to: e.currentTarget.value, from: prefs.from ?? days.since })} /></label>
        </div>
      {/if}
    </div>
  {:else if open === 'print'}
    <div class="popup" role="group" aria-label={t('daily.print')}>
      <button type="button" data-action="png" onclick={() => void saveImage()}>{t('daily.save_png')}</button>
      <button type="button" data-action="print" onclick={print}>{t('daily.print_pdf')}</button>
    </div>
  {:else if open === 'metrics'}
    <div class="popup" role="group" aria-label={t('daily.metrics')}>
      {#each METRICS as metric (metric)}
        <label data-hint={hintOf(metric)}>
          <input type="checkbox" data-metric={metric} checked={prefs.metrics.includes(metric)} onchange={(e) => toggleMetric(metric, e.currentTarget.checked)} />
          {t(`daily.m.${metric}` as Key)}
        </label>
      {/each}
    </div>
  {/if}

  {#if filtered}
    <p class="muted filtered" data-filtered data-hint={t('hint.ui.daily.filtered')}>
      {t('daily.filtered')}{#if ignoredText !== ''}<span data-ignored> · {t('daily.ignored', { parts: ignoredText })}</span>{/if}
    </p>
  {/if}

  {#if failed}
    <p class="bad failed" role="status" data-daily-failed data-hint={t('hint.ui.daily.failed')}>
      {t('daily.failed')}
      <button type="button" data-daily-retry onclick={() => (retries += 1)}>{t('daily.retry')}</button>
    </p>
  {/if}

  {#if shownMetrics.length === 0}
    <p class="muted none">{t('daily.none')}</p>
  {:else}
    <ul class="figures">
      {#each shownMetrics as metric (metric)}
        <li data-figure={metric} data-hint={hintOf(metric)}>
          {#if values[metric].value === null || metric === 'balance' || (metric === 'commits' && fromRepos)}
            <span class="num">{textOf(metric)}</span>
            <span class="muted">{t(`daily.m.${metric}` as Key)}</span>
          {:else}
            <button
              type="button"
              class="figure"
              aria-label={t('daily.list.aria', { n: textOf(metric), what: t(`daily.m.${metric}` as Key), range: rangeText })}
              onclick={() => (listed = metric)}
            >
              <span class="num">{textOf(metric)}</span>
              <span class="muted">{t(`daily.m.${metric}` as Key)}</span>
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if wantsCommits}
    <Lazy {app} load={() => import('./RepoCommits.svelte')} words={false} extra={{ days, onvalue: (sum: typeof repoSum) => (repoSum = sum) }} />
  {/if}

  {#if app.can('activity')}
    <p class="more">
      <button type="button" class="linkish" data-daily-stats data-hint={t('hint.ui.daily.stats')} onclick={() => app.openActivity(period)}>{t('daily.stats')}</button>
    </p>
  {/if}

  <DailyList {app} title={listTitle} {groups} onclose={() => (listed = null)} />
</section>

<style>
  .daily header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .daily .day {
    font-weight: normal;
    text-transform: none;
    letter-spacing: 0;
    margin-left: 0.4rem;
  }
  .icons {
    display: flex;
    align-items: center;
    gap: 0.15rem;
  }
  .icon,
  .hide {
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: var(--muted);
    cursor: pointer;
    padding: 0.2rem 0.3rem;
    line-height: 1;
  }
  .icon:hover:not(:disabled),
  .icon[aria-expanded='true'] {
    background: var(--surface-2);
    color: var(--text);
  }
  .icon:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .icon svg {
    width: 1rem;
    height: 1rem;
    display: block;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .popup {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1rem;
    align-items: center;
    margin: 0.4rem 0;
    padding: 0.5rem 0.6rem;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .popup fieldset {
    display: flex;
    gap: 0.8rem;
    flex-wrap: wrap;
    border: 0;
    margin: 0;
    padding: 0;
  }
  .popup legend {
    float: left;
    margin-right: 0.6rem;
    padding: 0;
  }
  .custom {
    display: flex;
    gap: 0.8rem;
    flex-wrap: wrap;
  }
  .popup button {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    color: var(--text);
    cursor: pointer;
    padding: 0.25rem 0.7rem;
  }
  .figures {
    display: flex;
    gap: 0.4rem 1.5rem;
    flex-wrap: wrap;
    list-style: none;
    margin: 0.3rem 0 0;
    padding: 0;
  }
  .figures li {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
  }
  .figures .figure,
  .all {
    display: inline-flex;
    align-items: baseline;
    gap: 0.4rem;
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: inherit;
    font: inherit;
    letter-spacing: inherit;
    text-transform: inherit;
    cursor: pointer;
    padding: 0 0.2rem;
  }
  .figures .figure:hover,
  .all:hover {
    background: var(--surface-2);
  }
  .figures .num {
    font-size: 1.4rem;
    font-weight: 600;
  }
  .failed {
    margin: 0.3rem 0 0;
    color: var(--bad);
  }
  .more {
    margin: 0.4rem 0 0;
    font-size: 0.85rem;
  }
  .linkish {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }
  .linkish:hover {
    text-decoration: underline;
  }
  .none,
  .filtered {
    margin: 0.3rem 0 0;
  }
  .hide {
    font-size: 1.1rem;
  }

  /* The page for the printer or a PDF stands in the document only while the print dialog is open; while it does, the
     rest of the page is not printed. */
  :global(#daily-print) {
    display: none;
  }
  @media print {
    :global(html.print-daily body > *:not(#daily-print)) {
      display: none !important;
    }
    :global(html.print-daily #daily-print) {
      display: block;
      padding: 1.5cm;
      color: black;
      background: white;
    }
    :global(#daily-print table) {
      border-collapse: collapse;
      margin-top: 1rem;
    }
    :global(#daily-print th),
    :global(#daily-print td) {
      text-align: left;
      padding: 0.3rem 1.5rem 0.3rem 0;
    }
  }
</style>
