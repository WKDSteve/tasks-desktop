<script lang="ts">
  // The timeline "actual" (a mode of the timeline, not a view of its own): a bar per task from the day it was made (or,
  // by choice, begun) to the day it was finished, or to today while it is open, with the number of days at its end;
  // above it, thin, its plan from start to due where the task has one, so that a delay shows (`lib/timelineActual.ts`). The finished tasks
  // come from the engine (`tasks.finished`, the year up to today), the open ones are the list's; the filter of the list
  // holds for both as far as a finished entry carries its fields. Nothing is dragged: the past is not moved. The arrow
  // keys go over the rows, Enter opens a task; the table under the picture says the same in words.
  import type { App } from '../lib/app.svelte';
  import { tick, untrack } from 'svelte';
  import { addDays, parseDate } from '../lib/calendar';
  import { ignoredPartKey } from '../lib/daily';
  import { FinishedFeed } from '../lib/finishedFeed.svelte';
  import { filterFinished } from '../lib/finishedRead';
  import { narrows } from '../lib/filter';
  import { translate, type Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';
  import { clip, DAY_WIDTH, DAYS_BEFORE, daysBetween, rangeOf, ticksOf, type TimelineGrouping, type TimelineZoom } from '../lib/timeline';
  import TimeTravel from './TimeTravel.svelte';
  import Lazy from './Lazy.svelte';
  import { ACTUAL_SPANS, ACTUAL_STARTS, actualBars, actualRows, type ActualBar, type ActualRow, type ActualSpan, type ActualStart } from '../lib/timelineActual';

  let { app, zoom, grouping }: { app: App; zoom: TimelineZoom; grouping: TimelineGrouping } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const ROW = 30;
  const HEAD = 28;
  /** Rows of the table under the picture at most. */
  const TABLE_LIMIT = 500;
  /** Up to this many rows all are drawn; of more only those in sight, `ROWS_AROUND` above and below, and the one the keys stand on. */
  const DRAW_ALL = 300;
  const ROWS_AROUND = 20;

  let span = $state<ActualSpan>('both');
  let chosenStart = $state<ActualStart>('created');
  // The day begun is the engine's (`started`); without it the bars begin on the day made.
  const startKnown = $derived(app.can('started'));
  const start = $derived<ActualStart>(startKnown ? chosenStart : 'created');
  const dated = $derived(app.can('finished_dates'));

  // The finished tasks of the year up to today (the timeline reaches a year back): the newest at once, the rest after.
  const feed = new FinishedFeed(
    untrack(() => app),
    () => (span === 'open' ? null : { since: addDays(app.today, -DAYS_BEFORE), until: app.today, ...(app.finishedArea ? { area: app.finishedArea } : {}), ...app.machineScope() }),
  );
  const read = $derived(feed.read);
  /** On this day and before it finished tasks are missing: not every page could be read, the newest come first. */
  const knownFrom = $derived(read && !feed.loading && !read.complete ? read.items.at(-1)?.done : undefined);
  // The page follows the chosen machine while this is drawn (MachineNotice).
  $effect(() => {
    app.timelineActual = true;
    return () => (app.timelineActual = false);
  });
  const narrowed = $derived(filterFinished(read?.items ?? [], app.filter, dated));
  const placed = $derived(actualBars(app.shown, narrowed.items, span, app.today, start));
  const bars = $derived(placed.bars);
  const rows = $derived(actualRows(bars, grouping, t('timeline.no_plan')));
  const ignoredText = $derived(
    span !== 'open' && narrows(app.filter) ? narrowed.ignored.map((p) => t(ignoredPartKey(p) as Key)).join(', ') : '',
  );

  let pageWidth = $state(1024);
  let pageHeight = $state(768);
  const labelWidth = $derived(pageWidth < 640 ? 130 : 240);
  const dayWidth = $derived(DAY_WIDTH[zoom]);
  const range = $derived(rangeOf(bars.flatMap((b) => (b.planned ? [b, b.planned] : [b])), app.today, zoom));
  const grid = $derived(ticksOf(range, zoom));
  const width = $derived(range.days * dayWidth);
  const todayX = $derived(daysBetween(range.from, app.today) * dayWidth + dayWidth / 2);
  const monthName = $derived(new Intl.DateTimeFormat(app.lang, { month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const dayName = $derived(new Intl.DateTimeFormat(app.lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const say = (date: string): string => dayName.format(parseDate(date) ?? new Date());

  /** Where a stretch of days lies in the track, or null when it is outside the range. */
  function box(stretch: { from: string; to: string }): { left: number; width: number; cutLeft: boolean } | null {
    const c = clip(stretch, range);
    if (!c) return null;
    return { left: daysBetween(range.from, c.from) * dayWidth, width: (daysBetween(c.from, c.to) + 1) * dayWidth, cutLeft: c.cutLeft };
  }

  const describe = (bar: ActualBar): string => {
    const begun = start === 'started' ? '_started' : '';
    const base = bar.done
      ? t(`timeline.actual.bar_done${begun}` as Key, { title: bar.title, from: say(bar.from), to: say(bar.to), n: bar.days })
      : t(`timeline.actual.bar_open${begun}` as Key, { title: bar.title, from: say(bar.from), n: bar.days });
    const plan = bar.planned ? ` ${t('timeline.actual.planned', { from: say(bar.planned.from), to: say(bar.planned.to) })}` : '';
    return `${base}${plan}${bar.late ? ` ${t('timeline.actual.late')}` : ''}`;
  };

  const keyOf = (row: ActualRow): string => (row.type === 'task' ? row.bar.key : `group:${row.key}`);
  const taskKeys = $derived(rows.flatMap((r) => (r.type === 'task' ? [r.bar.key] : [])));
  let cursor = $state<string | null>(null);
  const focusKey = $derived(cursor !== null && taskKeys.includes(cursor) ? cursor : (taskKeys[0] ?? null));
  let root = $state<HTMLElement | null>(null);
  let scroller = $state<HTMLElement | null>(null);

  // The rows in the page: all, or of a long list those around what is in sight (each row has its place by its number).
  let scrolled = $state(0);
  const firstRow = $derived(Math.max(0, (Math.floor(scrolled / ROW / ROWS_AROUND) - 1) * ROWS_AROUND));
  const lastRow = $derived(firstRow + Math.ceil(pageHeight / ROW) + 3 * ROWS_AROUND);
  const drawn = $derived(
    rows.flatMap((row, i) => (rows.length <= DRAW_ALL || (i >= firstRow && i < lastRow) || keyOf(row) === focusKey ? [{ row, i }] : [])),
  );

  // Older tasks that come after the first ones go in between the rows and may begin the picture earlier. What is looked
  // at stays where it is: the row with the focus or, once the list was scrolled, the uppermost one; and the days.
  let shown: { read: typeof read; rows: ActualRow[]; from: string; dayWidth: number } | null = null;
  $effect(() => {
    const now = { read, rows, from: range.from, dayWidth };
    const was = shown;
    shown = now;
    const box = scroller;
    if (!box || !was || was.read === now.read || was.read === null || was.rows.length === 0) return;
    if (was.dayWidth === now.dayWidth) box.scrollLeft += daysBetween(now.from, was.from) * now.dayWidth;
    const held = box.contains(document.activeElement) ? was.rows.findIndex((r) => keyOf(r) === untrack(() => focusKey)) : -1;
    const at = held >= 0 ? held : box.scrollTop > 0 ? Math.min(was.rows.length - 1, Math.floor(box.scrollTop / ROW)) : -1;
    if (at < 0) return;
    const key = keyOf(was.rows[at]!);
    const to = now.rows.findIndex((r) => keyOf(r) === key);
    if (to >= 0) box.scrollTop += (to - at) * ROW;
  });

  function open(bar: ActualBar): void {
    cursor = bar.key;
    if (bar.done) void app.openFinishedTask(bar.id);
    else app.peek(bar.id);
  }

  /** Up and down go over the tasks, Home and End to the first and the last; nothing else is taken. */
  async function onKey(event: KeyboardEvent): Promise<void> {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
    const key = (event.target as HTMLElement).dataset.actualKey;
    if (key === undefined) return;
    const at = taskKeys.indexOf(key);
    const next =
      event.key === 'ArrowDown' ? taskKeys[at + 1] : event.key === 'ArrowUp' ? taskKeys[at - 1] : event.key === 'Home' ? taskKeys[0] : event.key === 'End' ? taskKeys.at(-1) : undefined;
    if (next === undefined) return;
    event.preventDefault();
    cursor = next;
    await tick();
    const button = root?.querySelector<HTMLElement>(`[data-actual-key="${CSS.escape(next)}"]`);
    button?.focus();
    button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
</script>

<svelte:window bind:innerWidth={pageWidth} bind:innerHeight={pageHeight} />

<div class="actual" bind:this={root} data-timeline-actual>
  {#if app.can('finished')}
    <Lazy {app} words={false} load={() => import('./MachineFilter.svelte')} extra={{ note: 'machines.finished_only' as const }} />
  {/if}
  <div class="tools">
    <label data-hint={t('hint.form.timeline.actual_span')}>
      <span>{t('timeline.actual.span')}</span>
      <select value={span} onchange={(e) => (span = e.currentTarget.value as ActualSpan)} data-timeline-actual-span>
        {#each ACTUAL_SPANS as s (s)}<option value={s}>{t(`timeline.actual.span.${s}` as Key)}</option>{/each}
      </select>
    </label>
    {#if startKnown}
      <label data-hint={t('hint.form.timeline.actual_start')}>
        <span>{t('timeline.actual.start')}</span>
        <select value={chosenStart} onchange={(e) => (chosenStart = e.currentTarget.value as ActualStart)} data-timeline-actual-start>
          {#each ACTUAL_STARTS as s (s)}<option value={s}>{t(`timeline.actual.start.${s}` as Key)}</option>{/each}
        </select>
      </label>
    {/if}
  </div>
  <p class="note" aria-live="polite" data-timeline-actual-status>
    {t('timeline.actual.count', { n: bars.length })}{#if feed.loading}<span> · {t('taskcal.loading')}</span>{/if}
    {#if feed.failed}<span data-timeline-actual-failed> · {t('done.failed')}</span>{/if}
    {#if read && knownFrom}<span data-timeline-actual-cut> · {t('timeline.actual.cut', { day: say(knownFrom), n: read.items.length, total: read.total })}</span>{/if}
    {#if placed.missing > 0}<span> · {t('timeline.actual.missing', { n: placed.missing })}</span>{/if}
    {#if placed.unstarted > 0}<span data-timeline-actual-unstarted> · {t('timeline.actual.unstarted', { n: placed.unstarted })}</span>{/if}
    {#if ignoredText !== ''}<span data-ignored> · {t('daily.ignored', { parts: ignoredText })}</span>{/if}
  </p>
  {#if !startKnown}<p class="note" data-timeline-actual-no-started>{t('timeline.actual.started')}</p>{/if}

  <TimeTravel {app} {bars} />

  {#if bars.length === 0}
    <p class="note">{t('timeline.actual.none')}</p>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="scroll"
      bind:this={scroller}
      style:scroll-padding-left="{labelWidth}px"
      style:scroll-padding-top="{HEAD}px"
      onscroll={(e) => (scrolled = e.currentTarget.scrollTop)}
      onkeydown={(e) => void onKey(e)}
    >
      <div class="canvas" style:width="{labelWidth + width}px">
        <div class="row top" style:height="{HEAD}px">
          <div class="label" style:width="{labelWidth}px">{t('timeline.col.task')}</div>
          <div class="track" style:width="{width}px" aria-hidden="true">
            {#each grid.months as month (month.date)}
              <span class="month" style:left="{month.offset * dayWidth}px" style:width="{month.days * dayWidth}px">
                {#if month.days * dayWidth >= 60}{monthName.format(parseDate(month.date) ?? new Date())}{/if}
              </span>
            {/each}
          </div>
        </div>
        <div class="rows" style:height="{rows.length * ROW}px">
          <div class="lines" style:left="{labelWidth}px" style:width="{width}px" aria-hidden="true">
            {#each grid.ticks as mark (mark.date)}
              {#if mark.major}<span class="line" style:left="{mark.offset * dayWidth}px"></span>{/if}
            {/each}
            <span class="now" style:left="{todayX}px"></span>
          </div>
          {#each drawn as { row, i } (keyOf(row))}
            <div class="row" class:group={row.type === 'group'} style:top="{i * ROW}px" style:height="{ROW}px">
              {#if row.type === 'group'}
                <div class="label group-name" style:width="{labelWidth}px" data-actual-group={row.key}>
                  {markHidden(row.label)} <small>({row.count})</small>
                </div>
              {:else}
                {@const bar = row.bar}
                {@const at = box(bar)}
                {@const plan = bar.planned ? box(bar.planned) : null}
                <div class="label" style:width="{labelWidth}px">
                  <button
                    type="button"
                    class="name"
                    class:done={bar.done}
                    tabindex={bar.key === focusKey ? 0 : -1}
                    data-actual={bar.id}
                    data-actual-key={bar.key}
                    aria-label={describe(bar)}
                    onclick={() => open(bar)}
                  >
                    <span aria-hidden="true">{bar.done ? '✓' : '○'}</span>
                    <span class="title" aria-hidden="true">{markHidden(bar.title)}</span>
                  </button>
                </div>
                <div class="track" style:width="{width}px" aria-hidden="true">
                  {#if plan}<span class="plan" style:left="{plan.left}px" style:width="{plan.width}px" data-actual-plan={bar.id}></span>{/if}
                  {#if at}
                    <span
                      class="bar kind-{bar.kind ?? 'none'}"
                      class:done={bar.done}
                      class:late={bar.late}
                      class:cut-left={at.cutLeft}
                      style:left="{at.left}px"
                      style:width="{at.width}px"
                      data-actual-bar={bar.id}
                    ></span>
                    <span class="days" style:left="{at.left + at.width + 4}px" data-actual-days={bar.id}>{t('timeline.actual.days', { n: bar.days })}</span>
                  {/if}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    </div>
  {/if}

  <details class="list">
    <summary>{t('timeline.table')}</summary>
    <table data-timeline-actual-table>
      <thead>
        <tr>
          <th scope="col">{t('timeline.col.task')}</th>
          <th scope="col">{t(start === 'started' ? 'timeline.actual.start.started' : 'taskcal.field.created')}</th>
          <th scope="col">{t('taskcal.field.done')}</th>
          <th scope="col">{t('timeline.actual.col.days')}</th>
          <th scope="col">{t('timeline.actual.col.planned')}</th>
        </tr>
      </thead>
      <tbody>
        {#each bars.slice(0, TABLE_LIMIT) as bar (bar.key)}
          <tr data-actual-row={bar.id}>
            <th scope="row"><button type="button" class="link" onclick={() => open(bar)}>{markHidden(bar.title)}</button></th>
            <td>{bar.from}</td>
            <td>{bar.done ? bar.to : t('taskcal.open')}</td>
            <td>{bar.days}</td>
            <td>{bar.planned ? `${bar.planned.from} – ${bar.planned.to}` : ''}{bar.late ? ` (${t('timeline.actual.late')})` : ''}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if bars.length > TABLE_LIMIT}<p class="note">{t('timeline.more', { n: bars.length - TABLE_LIMIT })}</p>{/if}
  </details>
</div>

<style>
  .actual {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
  }
  .tools label {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }
  select {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    cursor: pointer;
  }
  .note {
    color: var(--muted);
    margin: 0;
  }
  .scroll {
    overflow: auto;
    max-height: 70vh;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--surface);
  }
  .canvas {
    position: relative;
  }
  .row {
    display: flex;
    position: relative;
  }
  .row.top {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
  }
  .row.group {
    background: var(--surface-2);
  }
  .label {
    position: sticky;
    left: 0;
    z-index: 1;
    flex: none;
    display: flex;
    align-items: center;
    padding-inline: 0.3rem;
    background: inherit;
    background-color: var(--surface);
    border-inline-end: 1px solid var(--line);
    overflow: hidden;
    white-space: nowrap;
  }
  .row.group .label {
    background-color: var(--surface-2);
    font-weight: 600;
  }
  .track {
    position: relative;
    flex: none;
  }
  .month {
    position: absolute;
    top: 0;
    bottom: 0;
    border-inline-start: 1px solid var(--line);
    padding-inline-start: 0.25rem;
    font-size: 0.8em;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
  }
  .rows {
    position: relative;
  }
  /* The place is kept by hand when rows come in between; a browser that would do it as well must not. */
  @supports (overflow-anchor: none) {
    .scroll {
      overflow-anchor: none;
    }
  }
  .rows > .row {
    position: absolute;
    inset-inline: 0;
  }
  .lines {
    position: absolute;
    top: 0;
    bottom: 0;
    pointer-events: none;
  }
  .line {
    position: absolute;
    top: 0;
    bottom: 0;
    border-inline-start: 1px solid var(--line);
  }
  .now {
    position: absolute;
    top: 0;
    bottom: 0;
    border-inline-start: 2px solid var(--tertiary);
  }
  .name {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
    width: 100%;
    border: 0;
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: start;
    cursor: pointer;
    padding: 0.1rem 0.2rem;
  }
  .name.done {
    color: var(--muted);
  }
  .name:focus-visible {
    outline: 2px solid var(--focus);
  }
  .title {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .plan {
    position: absolute;
    top: 4px;
    height: 4px;
    border-radius: 2px;
    background: var(--muted);
  }
  .bar {
    position: absolute;
    top: 11px;
    height: 12px;
    border-radius: 3px;
    background: var(--accent);
    border-inline-start: 3px solid var(--accent);
  }
  .bar.done {
    background: color-mix(in srgb, var(--ok) 55%, var(--surface));
  }
  .bar.late {
    background: var(--warn);
  }
  .bar.kind-bug {
    border-inline-start-color: var(--bad);
  }
  .bar.cut-left {
    border-start-start-radius: 0;
    border-end-start-radius: 0;
  }
  .days {
    position: absolute;
    top: 8px;
    font-size: 0.75em;
    color: var(--muted);
    white-space: nowrap;
  }
  .list table {
    border-collapse: collapse;
  }
  .list th,
  .list td {
    padding: 0.15rem 0.5rem;
    text-align: start;
    border-bottom: 1px solid var(--line);
  }
  .link {
    border: 0;
    background: transparent;
    color: var(--accent);
    text-decoration: underline;
    cursor: pointer;
    font: inherit;
    padding: 0;
    text-align: start;
  }
</style>
