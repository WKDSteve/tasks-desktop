<script lang="ts">
  // The task calendar: every task, open and finished, on the day of a date of one's choice (made, finished, due, start,
  // changed, reminder), over a day, a week, a month, a year or a range (see `lib/taskCalendar.ts`). A reading view: the
  // planning calendar (CalendarView) moves due dates, this one only shows. The open tasks are the list's (`app.shown`,
  // its filter); the finished ones come from the engine (`tasks.finished`) and the same filter narrows them as far as
  // a finished entry carries its fields (the rest is named). Week and month are tiles per day, the year a density per
  // day with its number, a day and a range of one's own a list by day. A click on a day lists its tasks beside the grid.
  import type { App } from '../lib/app.svelte';
  import { onDestroy, tick, untrack } from 'svelte';
  import { officeSide } from '../lib/officeSide.svelte';
  import Info from 'appkit-ui/Info.svelte';
  import { dayAfterKey, parseDate } from '../lib/calendar';
  import { ignoredPartKey } from '../lib/daily';
  import { filterFinished, readFinished, type FinishedRead } from '../lib/finishedRead';
  import { narrows } from '../lib/filter';
  import { translate, type Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';
  import {
    DATE_FIELDS,
    SPANS,
    askKey,
    daysIn,
    finishedFields,
    finishedWindow,
    gridOf,
    heatLevel,
    itemsByDay,
    monthsOf,
    periodOf,
    stepPeriod,
    type CalendarItem,
    type DateField,
    type Period,
    type Span,
  } from '../lib/taskCalendar';
  import ViewFilter from './ViewFilter.svelte';
  import TaskIcon from './TaskIcon.svelte';
  import Lazy from './Lazy.svelte';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  /** Tasks on a tile before "+n" (a click on the day lists them all). */
  const TILE_LIMIT = 5;

  const prefs = $derived(app.taskCalendarPrefs);
  const field = $derived(prefs.field);
  const span = $derived(prefs.span);
  const setPrefs = (patch: Partial<typeof prefs>): void => app.setTaskCalendarPrefs({ ...prefs, ...patch });

  // Any day of the period shown; until a step is taken it is today (which moves on with the page).
  const place = untrack(() => officeSide(app)).taskcalendar;
  const anchor = $derived(place.day ?? app.today);
  let custom = $state<Period>({ from: '', to: '' });
  const period = $derived(periodOf(span, anchor, custom));

  // The finished tasks of the period, read page by page; none for a field they do not carry. What the engine can tell
  // of them: their dates (`finished_dates`), the window by the day made (`finished_window`) and by start, due, changed
  // and reminder (`finished_window_dates`).
  const dated = $derived(app.can('finished_dates'));
  const carried = $derived(finishedFields(dated));
  const asked = $derived(
    prefs.finished
      ? finishedWindow(field, period, { dated, window: app.can('finished_window'), dates: app.can('finished_window_dates') })
      : null,
  );
  // Read again only when the question changes: a field without a window (an older engine) asks the same for every period.
  const askedKey = $derived(`${askKey(asked, app.finishedArea)}|${app.machine}`);
  let read = $state<FinishedRead | null>(null);
  let loading = $state(false);
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void askedKey;
    const w = untrack(() => asked);
    const area = untrack(() => app.finishedArea);
    if (w === null) {
      read = null;
      loading = false;
      return;
    }
    const abort = new AbortController();
    loading = true;
    void readFinished((q, signal) => app.finished(q, signal), { ...w, ...(area ? { area } : {}), ...untrack(() => app.machineScope()) }, abort.signal).then((got) => {
      if (abort.signal.aborted) return;
      read = got;
      loading = false;
    });
    return () => abort.abort();
  });
  const narrowed = $derived(filterFinished(read?.items ?? [], app.filter, dated));
  const finished = $derived(narrowed.items);
  const cut = $derived(read !== null && read.items.length < read.total);
  const ignoredText = $derived(
    asked !== null && narrows(app.filter) ? narrowed.ignored.map((p) => t(ignoredPartKey(p) as Key)).join(', ') : '',
  );

  const placed = $derived(itemsByDay(app.shown, finished, field, period, dated));
  const total = $derived([...placed.days.values()].reduce((n, list) => n + list.length, 0));
  const most = $derived(Math.max(0, ...[...placed.days.values()].map((l) => l.length)));
  const itemsOf = (day: string): CalendarItem[] => placed.days.get(day) ?? [];

  // The day whose tasks are listed beside the grid, and the day the keys stand on.
  let chosen = $state<string | null>(null);
  let cursor = $state<string | null>(null);
  const focusDay = $derived(cursor !== null && cursor >= period.from && cursor <= period.to ? cursor : app.today >= period.from && app.today <= period.to ? app.today : period.from);

  const dayFormat = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const monthFormat = $derived(new Intl.DateTimeFormat(app.lang, { month: 'long', timeZone: 'UTC' }));
  const weekday = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'short', timeZone: 'UTC' }));
  const narrowWeekday = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'narrow', timeZone: 'UTC' }));
  const narrowWeekdays = $derived(['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-06', '2024-01-07'].map((d) => narrowWeekday.format(parseDate(d)!)));
  const longDay = (day: string): string => dayFormat.format(parseDate(day) ?? new Date());
  const weekdays = $derived(['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-06', '2024-01-07'].map((d) => weekday.format(parseDate(d)!)));
  const heading = $derived.by(() => {
    if (span === 'year') return period.from.slice(0, 4);
    if (span === 'month') return `${monthFormat.format(parseDate(period.from)!)} ${period.from.slice(0, 4)}`;
    if (span === 'day') return longDay(period.from);
    return `${longDay(period.from)} – ${longDay(period.to)}`;
  });

  $effect(() => place.shows(period.from, period.to));
  // A day pressed in the small month of the side bar: the period that holds it, with the tasks of the day beside it.
  $effect(() => {
    const asked = place.asked;
    if (asked === null) return;
    untrack(() => {
      if (span === 'range' && (asked.day < period.from || asked.day > period.to)) custom = { from: asked.day, to: asked.day };
    });
    chosen = asked.day;
    cursor = asked.day;
  });
  onDestroy(() => place.leave());

  function go(direction: 1 | -1): void {
    const next = stepPeriod(span, anchor, direction, custom);
    place.day = next.anchor;
    if (next.custom) custom = next.custom;
    chosen = null;
  }
  function toToday(): void {
    place.day = null;
    cursor = app.today;
    if (span === 'range') custom = { from: app.today, to: app.today };
  }
  function setSpan(next: Span): void {
    if (next === 'range' && (custom.from === '' || custom.to === '')) custom = { ...period };
    setPrefs({ span: next });
  }
  function chooseDay(day: string): void {
    chosen = day;
    cursor = day;
  }

  let root: HTMLElement | undefined = $state();
  /** Arrow keys over the days of the grid (a day or a week), Home and End to the ends of the week, Enter lists the day. */
  async function onGridKey(event: KeyboardEvent): Promise<void> {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    const day = target.dataset.day;
    if (day === undefined) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      chooseDay(day);
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const next = dayAfterKey('month', day, event.key);
    if (next === null || next < period.from || next > period.to) return;
    event.preventDefault();
    cursor = next;
    await tick();
    const cell = root?.querySelector<HTMLElement>(`[data-day="${next}"]`);
    cell?.focus();
    cell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  function open(entry: CalendarItem): void {
    if (entry.done) app.finishedPeek = entry.item;
    else app.peek(entry.id);
  }
  const kindOf = (entry: CalendarItem): string | undefined => (entry.done ? entry.item.kind : entry.task.kind);
  const iconTask = (entry: CalendarItem) => (entry.done ? { id: entry.id } : entry.task);
  const dayLabel = (day: string): string => {
    const list = itemsOf(day);
    const done = list.filter((e) => e.done).length;
    return t('taskcal.day', { date: longDay(day), n: list.length, done });
  };
</script>

{#snippet chip(entry: CalendarItem, focusable: boolean)}
  <button
    type="button"
    class="chip kind-{kindOf(entry) ?? 'none'}"
    class:done={entry.done}
    class:selected={app.selectedId === entry.id}
    tabindex={focusable ? 0 : -1}
    data-task={entry.id}
    data-done={entry.done ? '' : undefined}
    title={entry.title}
    onclick={(e) => {
      e.stopPropagation();
      open(entry);
    }}
  >
    <span class="sign" aria-hidden="true">{entry.done ? '✓' : '○'}</span>
    <span class="sr-only">{entry.done ? t('taskcal.done') : t('taskcal.open')}{kindOf(entry) ? `, ${kindOf(entry)}` : ''}: </span>
    <TaskIcon {app} task={iconTask(entry)} size={12} /><span class="chip-title">{markHidden(entry.title)}</span>
  </button>
{/snippet}

{#snippet tile(day: string | null)}
  {#if day === null}
    <td class="off" aria-hidden="true"></td>
  {:else}
    {@const list = itemsOf(day)}
    <td
      role="gridcell"
      tabindex={day === focusDay ? 0 : -1}
      class:today={day === app.today} aria-current={day === app.today ? 'date' : undefined}
      class:chosen={day === chosen}
      data-day={day}
      data-count={list.length}
      aria-label={dayLabel(day)}
      aria-selected={day === chosen}
      onclick={() => chooseDay(day)}
    >
      <span class="num" aria-hidden="true">{Number(day.slice(8))}</span>
      {#if list.length > 0}<span class="count" aria-hidden="true">{list.length}</span>{/if}
      <ul aria-hidden="true">
        {#each list.slice(0, TILE_LIMIT) as entry (`${entry.id}:${entry.done}`)}
          <li>{@render chip(entry, false)}</li>
        {/each}
      </ul>
      {#if list.length > TILE_LIMIT}
        <span class="more" aria-hidden="true">{t('taskcal.more', { n: list.length - TILE_LIMIT })}</span>
      {/if}
    </td>
  {/if}
{/snippet}

{#snippet dayList(day: string, headed: boolean)}
  {@const list = itemsOf(day)}
  <section class="daylist" aria-label={dayLabel(day)} data-daylist={day}>
    {#if headed}<h4>{longDay(day)} <small>({list.length})</small></h4>{/if}
    {#if list.length === 0}
      <p class="none">{t('taskcal.list_none')}</p>
    {:else}
      <ul>
        {#each list as entry (`${entry.id}:${entry.done}`)}
          <li>{@render chip(entry, true)}</li>
        {/each}
      </ul>
    {/if}
  </section>
{/snippet}

<section class="taskcal" aria-label={t('nav.taskcalendar')} bind:this={root}>
  <ViewFilter {app} view="taskcalendar" />
  {#if prefs.finished && app.can('finished')}
    <Lazy {app} words={false} load={() => import('./MachineFilter.svelte')} extra={{ note: 'machines.finished_only' as const }} />
  {/if}
  <header class="intro">
    <div class="head">
      <h2>{t('taskcal.title')}</h2>
      <Info hint={t('taskcal.intro')} label={t('hint.about', { what: t('nav.taskcalendar') })} />
    </div>
    <div class="bar">
      <div class="nav" role="group" aria-label={heading}>
        <button type="button" onclick={() => go(-1)}>‹ {t('calendar.prev')}</button>
        <button type="button" onclick={toToday}>{t('calendar.today')}</button>
        <button type="button" onclick={() => go(1)}>{t('calendar.next')} ›</button>
      </div>
      <h3 class="when" aria-live="polite" data-taskcal-heading>{heading}</h3>
      <label data-hint={t('hint.form.taskcal.field')}>
        <span>{t('taskcal.field')}</span>
        <select value={field} onchange={(e) => setPrefs({ field: e.currentTarget.value as DateField })} data-taskcal-field>
          {#each DATE_FIELDS as f (f)}<option value={f}>{t(`taskcal.field.${f}` as Key)}</option>{/each}
        </select>
      </label>
      <label data-hint={t('hint.form.taskcal.span')}>
        <span>{t('taskcal.span')}</span>
        <select value={span} onchange={(e) => setSpan(e.currentTarget.value as Span)} data-taskcal-span>
          {#each SPANS as s (s)}<option value={s}>{t(`taskcal.span.${s}` as Key)}</option>{/each}
        </select>
      </label>
      {#if span === 'range'}
        <label data-hint={t('hint.form.taskcal.range')}>
          <span>{t('taskcal.from')}</span>
          <input type="date" value={period.from} onchange={(e) => (custom = { from: e.currentTarget.value, to: custom.to || period.to })} data-taskcal-from />
        </label>
        <label data-hint={t('hint.form.taskcal.range')}>
          <span>{t('taskcal.to')}</span>
          <input type="date" value={period.to} onchange={(e) => (custom = { from: custom.from || period.from, to: e.currentTarget.value })} data-taskcal-to />
        </label>
      {/if}
      <label data-hint={t('hint.form.taskcal.finished')}>
        <input type="checkbox" checked={prefs.finished} onchange={(e) => setPrefs({ finished: e.currentTarget.checked })} data-taskcal-finished />
        <span>{t('taskcal.finished')}</span>
      </label>
    </div>
    <p class="status" aria-live="polite" data-taskcal-status>
      {t('taskcal.total', { n: total })}{#if loading}<span> · {t('taskcal.loading')}</span>{/if}
      {#if prefs.finished && !carried.has(field)}<span data-taskcal-open-only> · {t('taskcal.open_only', { field: t(`taskcal.field.${field}` as Key) })}</span>{/if}
      {#if cut && read}<span data-taskcal-cut> · {t(asked?.since === undefined ? 'taskcal.cut_all' : 'taskcal.cut', { n: read.items.length, total: read.total })}</span>{/if}
      {#if placed.undated > 0}<span> · {t('taskcal.undated', { n: placed.undated })}</span>{/if}
      {#if ignoredText !== ''}<span data-ignored> · {t('daily.ignored', { parts: ignoredText })}</span>{/if}
    </p>
  </header>

  <div class="layout">
    <div class="main">
      {#if span === 'week' || span === 'month'}
        <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
        <table class="tiles" class:week={span === 'week'} role="grid" aria-label={heading} onkeydown={(e) => void onGridKey(e)} data-taskcal-grid>
          <thead><tr>{#each weekdays as name, i (i)}<th scope="col">{name}</th>{/each}</tr></thead>
          <tbody>
            {#each gridOf(period) as week, w (w)}
              <tr>{#each week as day, i (day ?? `off-${w}-${i}`)}{@render tile(day)}{/each}</tr>
            {/each}
          </tbody>
        </table>
      {:else if span === 'year'}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="year" role="group" aria-label={heading} onkeydown={(e) => void onGridKey(e)} data-taskcal-year>
          {#each monthsOf(period.from.slice(0, 4)) as month (month.from)}
            <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
            <table class="heat" role="grid" aria-label={monthFormat.format(parseDate(month.from)!)}>
              <caption>{monthFormat.format(parseDate(month.from)!)}</caption>
              <thead><tr>{#each narrowWeekdays as name, i (i)}<th scope="col" abbr={weekdays[i]}>{name}</th>{/each}</tr></thead>
              <tbody>
                {#each gridOf(month) as week, w (w)}
                  <tr>
                    {#each week as day, i (day ?? `off-${w}-${i}`)}
                      {#if day === null}
                        <td class="off" aria-hidden="true"></td>
                      {:else}
                        {@const n = itemsOf(day).length}
                        <td
                          role="gridcell"
                          tabindex={day === focusDay ? 0 : -1}
                          class="level-{heatLevel(n, most)}"
                          class:today={day === app.today} aria-current={day === app.today ? 'date' : undefined}
                          class:chosen={day === chosen}
                          data-day={day}
                          data-count={n}
                          aria-label={dayLabel(day)}
                          aria-selected={day === chosen}
                          title={dayLabel(day)}
                          onclick={() => chooseDay(day)}
                        >{n > 0 ? n : ''}</td>
                      {/if}
                    {/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          {/each}
        </div>
        <p class="legend" aria-hidden="true">
          {t('taskcal.legend')}
          {#each [1, 2, 3, 4] as level (level)}<span class="swatch level-{level}"></span>{/each}
        </p>
      {:else}
        <div class="agenda" data-taskcal-agenda>
          {#if total === 0}
            <p class="none">{t('taskcal.none')}</p>
          {:else}
            {#each daysIn(period).filter((d) => itemsOf(d).length > 0) as day (day)}
              {@render dayList(day, true)}
            {/each}
          {/if}
        </div>
      {/if}
    </div>

    {#if (span === 'week' || span === 'month' || span === 'year') && chosen !== null && chosen >= period.from && chosen <= period.to}
      <aside class="side" aria-label={t('taskcal.list', { date: longDay(chosen) })} data-taskcal-side>
        <h3>{t('taskcal.list', { date: longDay(chosen) })}</h3>
        {@render dayList(chosen, false)}
        <button type="button" class="close" onclick={() => (chosen = null)}>{t('taskcal.close')}</button>
      </aside>
    {/if}
  </div>
  <p class="help">{t('taskcal.help')}</p>
</section>

<style>
  .taskcal {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  button:not(.chip),
  select,
  input[type='date'] {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    cursor: pointer;
  }
  .intro .head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  h2,
  h3,
  h4 {
    margin: 0;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
  }
  .bar label {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }
  .nav {
    display: inline-flex;
    gap: 0.25rem;
  }
  .when {
    font-size: 1rem;
    min-width: 10rem;
  }
  .status,
  .help,
  .legend,
  .none {
    color: var(--muted);
    margin: 0.2rem 0;
  }
  .layout {
    display: flex;
    gap: 1rem;
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .main {
    flex: 1 1 32rem;
    min-width: 0;
    overflow-x: auto;
  }
  .tiles {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  .tiles th {
    font-weight: 600;
    color: var(--muted);
    padding: 0.2rem;
    text-align: start;
  }
  .tiles td {
    vertical-align: top;
    border: 1px solid var(--line);
    background: var(--surface);
    padding: 0.25rem;
    height: 6.5rem;
    cursor: pointer;
    position: relative;
  }
  .tiles.week td {
    height: 16rem;
  }
  .tiles td.off,
  .heat td.off {
    background: transparent;
    border-color: transparent;
    cursor: default;
  }
  td.today .num {
    background: var(--accent);
    color: var(--accent-text);
    border-radius: 999px;
    padding: 0 0.35rem;
  }
  td.chosen {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  td:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .num {
    font-weight: 600;
  }
  .count {
    float: inline-end;
    color: var(--muted);
    font-size: 0.8em;
  }
  ul {
    list-style: none;
    margin: 0.2rem 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .chip {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    width: 100%;
    min-width: 0;
    text-align: start;
    font: inherit;
    font-size: 0.85em;
    padding: 0.05rem 0.3rem;
    border: 1px solid var(--line);
    border-inline-start: 3px solid var(--muted);
    border-radius: 4px;
    background: var(--surface-2);
    color: var(--text);
    cursor: pointer;
  }
  .chip.kind-bug {
    border-inline-start-color: var(--bad);
  }
  .chip.kind-feature {
    border-inline-start-color: var(--chart-2);
  }
  .chip.kind-idea {
    border-inline-start-color: var(--chart-6);
  }
  .chip.kind-research {
    border-inline-start-color: var(--chart-3);
  }
  .chip.done {
    color: var(--muted);
    background: var(--surface);
  }
  .chip.done .sign {
    color: var(--ok);
  }
  .chip.selected {
    outline: 2px solid var(--accent);
  }
  .chip-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .more {
    color: var(--muted);
    font-size: 0.8em;
  }
  .year {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    gap: 0.8rem;
  }
  .heat {
    border-collapse: separate;
    border-spacing: 2px;
  }
  .heat caption {
    text-align: start;
    font-weight: 600;
  }
  .heat th {
    font-size: 0.65rem;
    font-weight: 600;
    color: var(--muted);
  }
  .heat td.today {
    outline: 2px solid var(--tertiary);
    outline-offset: -2px;
  }
  .heat td {
    width: 1.4rem;
    height: 1.4rem;
    text-align: center;
    font-size: 0.7rem;
    border-radius: 3px;
    background: var(--surface-2);
    cursor: pointer;
  }
  .heat td.level-1,
  .swatch.level-1 {
    background: color-mix(in srgb, var(--accent) 25%, var(--surface));
  }
  .heat td.level-2,
  .swatch.level-2 {
    background: color-mix(in srgb, var(--accent) 50%, var(--surface));
  }
  .heat td.level-3,
  .swatch.level-3 {
    background: color-mix(in srgb, var(--accent) 75%, var(--surface));
    color: var(--accent-text);
  }
  .heat td.level-4,
  .swatch.level-4 {
    background: var(--accent);
    color: var(--accent-text);
  }
  .swatch {
    display: inline-block;
    width: 0.9rem;
    height: 0.9rem;
    border-radius: 3px;
    margin-inline-start: 0.2rem;
    vertical-align: middle;
  }
  .side {
    flex: 0 1 18rem;
    min-width: 14rem;
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0.5rem;
    background: var(--surface);
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .agenda {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }
  .daylist ul {
    gap: 0.25rem;
  }
  .close {
    align-self: flex-start;
  }
</style>
