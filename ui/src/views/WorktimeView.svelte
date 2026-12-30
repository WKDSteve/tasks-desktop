<script lang="ts">
  // The view Worktime of the tab Office: the hours of the calendar entries that are no meetings per day of a week, a
  // month or a year, as the engine sums them (`tasks.time_stats`); the year is a heatmap of the days, a table holds the
  // same figures as text, below the plan. A day opens its plan: the hour grid of that one day (`TimeGrid` with
  // `makes="time"`, 08:00 on top), where a
  // click makes a quarter hour and a drag the quarter hours it covers, both in the form of the entry (which writes,
  // changes, removes, and offers Undo). The plan switches to the week of the day (the same grid with seven columns) or
  // to its month (`WorktimeMonth`: a cell per day with its entries listed; a day there opens its day plan). The page adds
  // nothing up (WEB-13): every number is the engine's; only the shade of a day is its share of the most work of a day in
  // the window.
  import { onDestroy, tick, untrack } from 'svelte';
  import { officeSide } from '../lib/officeSide.svelte';
  import type { App } from '../lib/app.svelte';
  import type { TimeEntries, TimeEntryItem, TimeStats, TimeStatsPeriod, TimeStatsSum } from '../lib/contract';
  import { dayAfterKey, parseDate } from '../lib/calendar';
  import { gridOf, heatLevel, monthsOf, periodOf, stepPeriod } from '../lib/taskCalendar';
  import { emptyForm, formOf, holdsOpen, hoursText, layoutEntries } from '../lib/timeEntries';
  import { dayTimes, sumTimes } from '../lib/netTime';
  import ForeignCalendars from './ForeignCalendars.svelte';
  import TimeLegend from './TimeLegend.svelte';
  import { categoryLabel, countsAsWork, isAbsence, typeWords } from '../lib/timeTypes';
  import { minDrawnMinutes, openLineMinutes, stepOf } from '../lib/gridStep';
  import { endNow, LUNCH_MAX, LUNCH_MIN, lunchBreak, lunchMinutesOf, openEnd, runningAt, runningForm } from '../lib/timeEnd';
  import { lunchLength, setLunchLength } from '../lib/lunchLength.svelte';
  import { wallTime } from 'appkit-ui/zones';
  import { everyVisibleMinute } from '../lib/minuteTick';
  import { calendarGrid } from '../lib/calendarGrid.svelte';
  import { PLAN_SPANS, WORKTIME_SPANS, planDaysOf, planStep, type PlanSpan, type WorktimeSpan } from '../lib/worktime';
  import { type Key } from '../lib/i18n';
  import { worktimeTexts, type WorktimeKey } from '../lib/worktimeTexts';
  import Info from 'appkit-ui/Info.svelte';
  import Lazy from './Lazy.svelte';
  import WorktimeMonth from './WorktimeMonth.svelte';
  import WorktimeQuick from './WorktimeQuick.svelte';

  let { app }: { app: App } = $props();
  const t = (key: WorktimeKey | Key, params: Record<string, string | number> = {}) => worktimeTexts.t(app.lang, key, params);
  /** The dialog of the calendar file (`TimeExportDialog`) is open. */
  let exportOpen = $state(false);

  const span = $derived(app.worktimeSpan);
  const setSpan = (next: WorktimeSpan): void => app.setWorktimeSpan(next);
  // Any day of the period shown; until a step is taken it is today (which moves on with the page).
  const place = untrack(() => officeSide(app)).worktime;
  const anchor = $derived(place.day ?? app.today);
  const period = $derived(periodOf(span, anchor));

  // The figures of the period, read again after every write and every change of the vault.
  let read = $state<TimeStats | null>(null);
  // The figures shown are those of the period shown: while the next period is on its way, the old ones are not.
  const stats = $derived(read !== null && read.since === period.from && read.until === period.to ? read : null);
  let loading = $state(false);
  let failed = $state(false);
  // An open entry of today counts up to now (capability `time_open_entries`): while the figures, the plan or today's
  // entries hold one, they are read again every minute; such a read says nothing of loading (the figures stay).
  // A hidden tab asks nothing (`everyVisibleMinute`): it reads anew once it is shown again.
  let tick60 = $state(0);
  $effect(() => everyVisibleMinute(() => (tick60 += 1)));
  const statsTick = $derived(holdsOpen(read) ? tick60 : -1);
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void app.timeTick;
    void statsTick;
    const { from, to } = period;
    if (!app.canTimeStats) {
      read = null;
      return;
    }
    const abort = new AbortController();
    loading = untrack(() => stats === null || !holdsOpen(read));
    app
      .timeStatsIn(from, to, abort.signal)
      .then((answer) => {
        if (abort.signal.aborted) return;
        read = answer;
        failed = false;
        loading = false;
      })
      .catch(() => {
        if (abort.signal.aborted) return;
        read = null;
        failed = true;
        loading = false;
      });
    return () => abort.abort();
  });

  const dayRows = $derived(new Map((stats?.days ?? []).map((d) => [d.period, d])));
  const workOf = (day: string): number => dayRows.get(day)?.work ?? 0;
  const most = $derived(Math.max(0, ...(stats?.days ?? []).map((d) => d.work)));
  const workTotal = $derived((stats?.totals ?? []).filter((x) => countsAsWork(app.timeBook, x.type)).reduce((n, x) => n + x.minutes, 0));
  // the sums per category of the window, as the engine counted them (`by_category`): work time, breaks, absences
  const categoryText = $derived(
    (stats?.by_category ?? [])
      .filter((x) => x.minutes > 0 || x.days > 0)
      .map((x) => {
        const type = categoryLabel(app.timeBook, x.category, app.lang) ?? x.category;
        return x.minutes > 0 ? t('time.sum.minutes', { type, hours: hoursText(x.minutes) }) : t('time.sum.days', { type, n: x.days });
      })
      .join(' · '),
  );
  // the days of the window the engine shows an absence on (day-long or timed), each day once
  const absentDays = $derived((stats?.days ?? []).filter((d) => absencesOf(d.period).length > 0).length);
  // the engine names a day file once per line it could not read
  const problemFiles = $derived(new Set((stats?.problems ?? []).map((p) => p.id)).size);

  /** The absences of a day (day-long ones first, then timed ones by their reason), each named once. */
  function absencesOf(day: string): string[] {
    const row = dayRows.get(day);
    if (!row) return [];
    // an absence of every type that counts as one (PTO, vacation, the older `absence` with its reason, those of the vault)
    const absent = (type: string): boolean => isAbsence(app.timeBook, type);
    const name = (type: string, reason: string | undefined): string =>
      type === 'absence' ? (reason ? t(`time.reason.${reason}` as Key) : typeWord('absence')) : typeWord(type);
    const names = [
      ...(row.all_day ?? []).filter((e) => absent(e.type)).map((e) => name(e.type, e.reason)),
      ...row.by_type.filter((x) => absent(x.type)).map((x) => name(x.type, x.reason)),
    ];
    return [...new Set(names)];
  }

  const dayFormat = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const monthFormat = $derived(new Intl.DateTimeFormat(app.lang, { month: 'long', timeZone: 'UTC' }));
  const weekday = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'short', timeZone: 'UTC' }));
  const narrowWeekday = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'narrow', timeZone: 'UTC' }));
  const MONDAYS = ['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-06', '2024-01-07'];
  const weekdays = $derived(MONDAYS.map((d) => weekday.format(parseDate(d)!)));
  const narrowWeekdays = $derived(MONDAYS.map((d) => narrowWeekday.format(parseDate(d)!)));
  const longDay = (day: string): string => dayFormat.format(parseDate(day) ?? new Date());
  const heading = $derived.by(() => {
    if (span === 'year') return period.from.slice(0, 4);
    if (span === 'month') return `${monthFormat.format(parseDate(period.from)!)} ${period.from.slice(0, 4)}`;
    return `${longDay(period.from)} – ${longDay(period.to)}`;
  });

  // The week shows each day's whole and net time, which the figures (sums per type) cannot say: a break within the work
  // is only known from the spans of the entries. They are read for the week alone.
  let weekDoc = $state<TimeEntries | null>(null);
  const weekTick = $derived(holdsOpen(weekDoc) ? tick60 : -1);
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void app.timeTick;
    void weekTick;
    const { from, to } = period;
    if (span !== 'week' || !app.canTimeEntries) {
      weekDoc = null;
      return;
    }
    const abort = new AbortController();
    app
      .timeEntriesIn(from, to, abort.signal)
      .then((read) => {
        if (!abort.signal.aborted) weekDoc = read;
      })
      .catch(() => {
        if (!abort.signal.aborted) weekDoc = null;
      });
    return () => abort.abort();
  });
  // Those of the week shown: the entries of another week still standing while the next are on the way say nothing here.
  const weekTimes = $derived(
    span === 'week' && weekDoc !== null && weekDoc.since === period.from && weekDoc.until === period.to
      ? dayTimes(weekDoc.items, app.timeBook)
      : null,
  );
  const weekSum = $derived(weekTimes === null ? null : sumTimes(weekTimes.values()));

  /** What a day says to a screen reader and in its tip: the date, the hours of work, the absences. */
  function dayLabel(day: string): string {
    const work = workOf(day);
    const times = weekTimes?.get(day);
    const text = times
      ? t('worktime.day_times', { date: longDay(day), whole: hoursText(times.whole), net: hoursText(times.net) })
      : work > 0
        ? t('worktime.day', { date: longDay(day), hours: hoursText(work) })
        : t('worktime.day_none', { date: longDay(day) });
    const away = absencesOf(day);
    return away.length > 0 ? `${text}, ${away.join(', ')}` : text;
  }

  // The day whose plan is open, and the day the keys stand on.
  let picks = $state<string | null>(null);
  // a day of another period (a step, another span) closes its plan
  const chosen = $derived(picks !== null && picks >= period.from && picks <= period.to ? picks : null);
  let cursor = $state<string | null>(null);
  const focusDay = $derived(
    cursor !== null && cursor >= period.from && cursor <= period.to ? cursor : app.today >= period.from && app.today <= period.to ? app.today : period.from,
  );

  /**
   * The plan goes to another day (a day, or the span shown above, `planStep`): past the period shown, the view above goes
   * with it (as the arrow keys over the days do), and the plan stays open on the new day.
   */
  function planGo(day: string): void {
    if (day < period.from || day > period.to) place.day = day;
    picks = day;
    cursor = day;
  }
  const planBy = (event: MouseEvent): PlanSpan | WorktimeSpan => (event.shiftKey ? span : planSpan);

  $effect(() => place.shows(period.from, period.to));
  // A day pressed in the small month of the side bar: the period that holds it; an open plan goes with it.
  $effect(() => {
    const asked = place.asked;
    if (asked === null) return;
    cursor = asked.day;
    if (untrack(() => picks) !== null) picks = asked.day;
  });
  onDestroy(() => place.leave());

  function go(direction: 1 | -1): void {
    place.day = stepPeriod(span, anchor, direction).anchor;
  }
  function toToday(): void {
    place.day = null;
    cursor = app.today;
  }
  // What the plan shows (Stefan's wish of 2026-12-18): the day, its week or its month; it stays while the plan steps, and a
  // day chosen above (or in the month) opens its day plan.
  let planSpan = $state<PlanSpan>('day');
  async function chooseDay(day: string): Promise<void> {
    planSpan = 'day';
    picks = day;
    cursor = day;
    await tick();
    root?.querySelector<HTMLElement>('[data-worktime-plan]')?.scrollIntoView?.({ block: 'nearest' });
  }

  let root: HTMLElement | undefined = $state();
  /**
   * Arrow keys over the days (beyond the period: into the next one), Home and End to the ends of the week (inside the
   * period), Enter or Space open the plan of the day.
   */
  async function onGridKey(event: KeyboardEvent): Promise<void> {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const day = (event.target as HTMLElement).dataset.day;
    if (day === undefined) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      await chooseDay(day);
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    let next = dayAfterKey('month', day, event.key);
    if (next === null) return;
    event.preventDefault();
    if (event.key === 'Home' && next < period.from) next = period.from;
    else if (event.key === 'End' && next > period.to) next = period.to;
    else if (next < period.from || next > period.to) place.day = next;
    cursor = next;
    await tick();
    const cell = root?.querySelector<HTMLElement>(`[data-day="${next}"]`);
    cell?.focus();
    cell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  // The days of the plan: the chosen day, its week or its month.
  const planDays = $derived(chosen === null ? [] : planDaysOf(planSpan, chosen));
  // The plan of the chosen days: their entries, read like the calendar's layer "time".
  let planDoc = $state<TimeEntries | null>(null);
  const planTick = $derived(holdsOpen(planDoc) ? tick60 : -1);
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void app.timeTick;
    void planTick;
    const from = planDays[0];
    const to = planDays.at(-1);
    if (from === undefined || to === undefined || !app.canTimeEntries) {
      planDoc = null;
      return;
    }
    const abort = new AbortController();
    app
      .timeEntriesIn(from, to, abort.signal)
      .then((read) => {
        if (!abort.signal.aborted) planDoc = read;
      })
      .catch(() => {
        if (!abort.signal.aborted) planDoc = null;
      });
    return () => abort.abort();
  });
  // The plan opens at office hours, also for today late in the evening or after midnight: the night is a scroll up.
  const PLAN_OPENS_AT = 8 * 60;
  // A tag chosen in the statistics cuts the plan to its entries; the sums of the days are of all of them, so they go.
  let onlyTag = $state<string | null>(null);
  /** The types on view, in the figures and in the plan: a hidden one among them is still named in the legend. */
  const usedTypes = $derived(new Set([...(stats?.totals ?? []), ...(planDoc?.items ?? [])].map((x) => x.type)));
  const planItems = $derived((planDoc?.items ?? []).filter((e) => onlyTag === null || e.tags.includes(onlyTag)));
  /** A tag of the statistics: with no plan open it opens one over the week or the month, at a day of the counted ones. */
  function pickTag(tag: string | null, days: { from: string; to: string }): void {
    onlyTag = tag;
    if (tag === null || (chosen !== null && chosen >= days.from && chosen <= days.to)) return;
    planSpan = span === 'week' ? 'week' : 'month';
    planGo(focusDay >= days.from && focusDay <= days.to ? focusDay : days.to);
  }
  let figuresOpen = $state(false);
  const planLayout = $derived(layoutEntries(planItems, planDays, undefined, minDrawnMinutes(calendarGrid(app)), openLineMinutes(calendarGrid(app))));
  const canNew = $derived(app.canEditTime && !app.locked);
  // The buttons of the bar stay while a write is on its way, only disabled (`locked`): a button taken away would take
  // the focus of the one just pressed with it.
  const canQuick = $derived(app.canEditTime);
  /** The day a new entry is for: the one chosen, else today, else the first of the period shown. */
  const newDay = $derived(chosen ?? (app.today >= period.from && app.today <= period.to ? app.today : period.from));
  const newEntry = (): void => {
    const form = emptyForm(app.timeArea, newDay);
    app.openTimeEntry(app.canOpenTime ? runningForm(form, app.today) : form);
  };
  // "Lunch break" (Stefan's wish of 2026-12-14): half an hour of break today from now, written at once (the toast offers
  // the way back). The minute ticks so that it is not offered past 23:30 (it would run past midnight) and its hint
  // names the end that a click writes.
  let minute = $state(0);
  $effect(() => {
    const timer = setInterval(() => (minute += 1), 60_000);
    return () => clearInterval(timer);
  });
  // What a click writes is read at the click, never from the tick (it counts from the mount, not from the full minute).
  // its length is the one chosen for the vault (Stefan's choice of 2026-12-14: minutes typed in, 30 until then)
  const lunchNow = () => (canQuick && app.timeArea !== '' ? lunchBreak(wallTime(app.nowMs()), lunchLength(app)) : null);
  const typeLunch = (field: HTMLInputElement, done: boolean): void => {
    const minutes = lunchMinutesOf(field.value);
    if (minutes !== null) setLunchLength(app, minutes);
    else if (done) field.value = String(lunchLength(app));
  };
  const lunch = $derived((void minute, lunchNow()));
  // "Work from now" (Stefan's choice of 2026-12-14): an entry of work today from the minute of now, set later with "end
  // now". With the capability `time_open_entries` it is open (way B, 2026-12-16: no end, it counts up to now); without it
  // one step of the grid (a quarter hour when it has none), never past midnight (`openEnd` stops at 00:00, so at 23:55
  // it is shorter).
  const workNow = () => {
    if (!canQuick || app.timeArea === '') return null;
    const at = wallTime(app.nowMs());
    const start = at.slice(11, 16);
    const end = openEnd(start, stepOf(calendarGrid(app)));
    return end === null ? null : { date: at.slice(0, 10), start, end };
  };
  const work = $derived((void minute, workNow()));
  const takeWork = (): void => {
    const span = workNow();
    if (span !== null && !app.locked) void app.saveTimeEntry({ ...emptyForm(app.timeArea, span.date, span.start, span.end), open: app.canOpenTime }, null);
  };
  // "End now" (Stefan's choice of 2026-12-14): offered while an entry of today runs; of several running at once the one
  // begun last. It sets the end to the minute of now (`time_set` like the form, on the version read), with Undo.
  let todayDoc = $state<TimeEntries | null>(null);
  const todayTick = $derived(holdsOpen(todayDoc) ? tick60 : -1);
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void app.timeTick;
    void todayTick;
    const day = app.today;
    if (!canQuick) {
      todayDoc = null;
      return;
    }
    const abort = new AbortController();
    app
      .timeEntriesIn(day, day, abort.signal)
      .then((read) => {
        if (!abort.signal.aborted) todayDoc = read;
      })
      .catch(() => {
        if (!abort.signal.aborted) todayDoc = null;
      });
    return () => abort.abort();
  });
  // Always there (Stefan's wish of 2026-12-16): while nothing runs it sets the end of the entry of today begun last
  // before now to now (`running` false); without such an entry it stays, disabled, and says why. Of the running ones an
  // open entry (way B) comes first: it is the one waiting for its end, a range that holds now has one already. One begun
  // in this very minute is running but has no end yet (`end` null: an end at its beginning is no span), and says so.
  const endingNow = (): { entry: TimeEntryItem; end: string | null; running: boolean } | null => {
    if (!canQuick) return null;
    const at = wallTime(app.nowMs());
    const latest = (list: TimeEntryItem[]): TimeEntryItem | undefined => list.toSorted((a, b) => (b.start ?? '').localeCompare(a.start ?? ''))[0];
    const items = todayDoc?.items ?? [];
    const runs = items.filter((e) => runningAt(e, at));
    const running = latest(runs.filter((e) => e.open === true)) ?? latest(runs);
    const last = running ?? latest(items.filter((e) => !e.all_day && e.date === at.slice(0, 10) && endNow(e.date, e.start ?? '', at) !== null));
    if (!last?.start) return null;
    return { entry: last, end: endNow(last.date, last.start, at), running: running !== undefined };
  };
  const ending = $derived((void minute, endingNow()));
  const typeWord = (type: string): string => typeWords(app.timeBook, type, app.lang, t('time.type.unknown'));
  const endingName = (e: TimeEntryItem): string => e.title || typeWord(e.type);
  const takeEnd = (): void => {
    const now = endingNow();
    if (now !== null && now.end !== null && !app.locked) void app.saveTimeEntry({ ...formOf(now.entry), end: now.end, open: false }, now.entry);
  };
  const takeLunch = (): void => {
    const span = lunchNow();
    if (span !== null && !app.locked) void app.saveTimeEntry({ ...emptyForm(app.timeArea, span.date, span.start, span.end), type: 'lunch_break' }, null);
  };

  // The table: the days of a week or a month, the months of a year.
  const tableRows = $derived<TimeStatsPeriod[]>(span === 'year' ? (stats?.months ?? []) : (stats?.days ?? []));
  const rowName = (row: TimeStatsPeriod): string =>
    span === 'year' ? monthFormat.format(parseDate(row.from) ?? new Date()) : longDay(row.period);
  const typeName = (x: TimeStatsSum): string => {
    const name = typeWord(x.type);
    return x.reason ? `${name} (${t(`time.reason.${x.reason}` as Key)})` : name;
  };
  const planTitle = $derived.by(() => {
    if (chosen === null) return '';
    if (planSpan === 'day') return t('worktime.plan', { date: longDay(chosen) });
    if (planSpan === 'week') return t('worktime.plan.week', { from: longDay(planDays[0]!), to: longDay(planDays.at(-1)!) });
    return t('worktime.plan.month', { month: `${monthFormat.format(parseDate(chosen)!)} ${chosen.slice(0, 4)}` });
  });
  const prevName = $derived(planSpan === 'day' ? t('worktime.plan.prev') : t(`worktime.plan.prev.${planSpan}`));
  const nextName = $derived(planSpan === 'day' ? t('worktime.plan.next') : t(`worktime.plan.next.${planSpan}`));
  const prevHint = $derived(planSpan === 'day' ? t('worktime.plan.prev.hint') : t(`worktime.plan.prev.hint.${planSpan}`));
  const nextHint = $derived(planSpan === 'day' ? t('worktime.plan.next.hint') : t(`worktime.plan.next.hint.${planSpan}`));
  /** A day of the month of the plan opens its day plan. */
  const openDay = (day: string): void => {
    planSpan = 'day';
    planGo(day);
  };
  const otherText = (row: TimeStatsPeriod): string =>
    row.by_type
      .filter((x) => x.type !== 'work' && (x.minutes > 0 || x.days > 0))
      .map((x) => (x.minutes > 0 ? t('time.sum.minutes', { type: typeName(x), hours: hoursText(x.minutes) }) : t('time.sum.days', { type: typeName(x), n: x.days })))
      .join(' · ');
</script>

{#snippet tile(day: string | null)}
  {#if day === null}
    <td class="off" aria-hidden="true"></td>
  {:else}
    {@const work = workOf(day)}
    {@const times = weekTimes?.get(day)}
    {@const away = absencesOf(day).length > 0}
    <td
      role="gridcell"
      tabindex={day === focusDay ? 0 : -1}
      class="level-{heatLevel(work, most)}"
      class:today={day === app.today} aria-current={day === app.today ? 'date' : undefined}
      class:chosen={day === chosen}
      class:away
      data-day={day}
      data-work={work}
      aria-label={dayLabel(day)}
      aria-selected={day === chosen}
      title={dayLabel(day)}
      onclick={() => void chooseDay(day)}
    >
      <span class="num" aria-hidden="true">{Number(day.slice(8))}</span>
      {#if times}
        <span class="hours" aria-hidden="true" data-worktime-whole>{hoursText(times.whole)}</span>
        <span class="net" aria-hidden="true" data-worktime-net>{t('worktime.net', { hours: hoursText(times.net) })}</span>
      {:else if work > 0}<span class="hours" aria-hidden="true">{hoursText(work)}</span>{/if}
      {#if away}<span class="sign" aria-hidden="true">◌</span>{/if}
    </td>
  {/if}
{/snippet}

<section class="worktime" aria-label={t('nav.worktime')} bind:this={root}>
  <header class="intro">
    <div class="head">
      <h2>{t('nav.worktime')}</h2>
      <Info hint={t('worktime.intro')} label={t('hint.about', { what: t('nav.worktime') })} />
    </div>
    {#if app.canTimeStats}
      <div class="bar">
        {#if canQuick}
          <div class="add" data-worktime-add>
            <button type="button" onclick={newEntry} disabled={app.locked} data-worktime-new>{t('time.new')}</button>
            {#if work !== null}
              <button type="button" onclick={takeWork} disabled={app.locked} data-hint={app.canOpenTime ? t('worktime.work.hint_open', { start: work.start }) : t('worktime.work.hint', { start: work.start, end: work.end })} data-worktime-work
                >{t('worktime.work')}</button
              >
            {/if}
            {#if lunch !== null}
              <button type="button" onclick={takeLunch} disabled={app.locked} data-hint={t('worktime.lunch.hint', { n: lunchLength(app), start: lunch.start, end: lunch.end })} data-worktime-lunch
                >{t('worktime.lunch', { n: lunchLength(app) })}</button
              >
            {/if}
            {#if canQuick && app.timeArea !== ''}
              <button
                type="button"
                onclick={takeEnd}
                disabled={app.locked || ending === null || ending.end === null}
                data-hint={ending === null
                  ? t('worktime.end.none')
                  : ending.end === null
                    ? t('worktime.end.this_minute', { what: endingName(ending.entry), start: ending.entry.start ?? '' })
                    : t(ending.running ? 'worktime.end.hint' : 'worktime.end.hint_last', { what: endingName(ending.entry), start: ending.entry.start ?? '', end: ending.end })}
                data-worktime-end>{t('worktime.end')}</button
              >
            {/if}
          </div>
        {/if}
        <div class="nav" role="group" aria-label={heading}>
          <button type="button" onclick={() => go(-1)}>‹ {t('calendar.prev')}</button>
          <button type="button" onclick={toToday}>{t('calendar.today')}</button>
          <button type="button" onclick={() => go(1)}>{t('calendar.next')} ›</button>
        </div>
        {#if app.canExportTime}
          <button type="button" aria-haspopup="dialog" onclick={() => (exportOpen = true)} data-hint={t('worktime.export.hint')} data-worktime-export
            >{t('worktime.export')}</button
          >
        {/if}
        <h3 class="when" aria-live="polite" data-worktime-heading>{heading}</h3>
        <label data-hint={t('hint.form.worktime.span')}>
          <span>{t('taskcal.span')}</span>
          <select value={span} onchange={(e) => setSpan(e.currentTarget.value as WorktimeSpan)} data-worktime-span>
            {#each WORKTIME_SPANS as s (s)}<option value={s}>{t(`taskcal.span.${s}` as Key)}</option>{/each}
          </select>
        </label>
        {#if canQuick}
          <label data-hint={t('worktime.lunch.length.hint', { min: LUNCH_MIN, max: LUNCH_MAX })}>
            <span>{t('worktime.lunch.length')}</span>
            <input
              type="number"
              inputmode="numeric"
              min={LUNCH_MIN}
              max={LUNCH_MAX}
              step="1"
              value={lunchLength(app)}
              oninput={(e) => typeLunch(e.currentTarget, false)}
              onchange={(e) => typeLunch(e.currentTarget, true)}
              data-worktime-lunch-length
            />
          </label>
        {/if}
      </div>
      {#if app.canLogTime && app.timeArea !== ''}<WorktimeQuick {app} day={newDay} />{/if}
      <p class="status" aria-live="polite" data-worktime-status>
        {t('worktime.total', { hours: hoursText(workTotal) })}{#if absentDays > 0}<span data-worktime-absent> · {t('worktime.absent', { n: absentDays })}</span>{/if}
        {#if loading}<span> · {t('worktime.loading')}</span>{/if}
        {#if failed}<span data-worktime-failed> · {t('worktime.failed')}</span>{/if}
        {#if problemFiles > 0}<span data-worktime-problems> · {t('worktime.problems', { n: problemFiles })}</span>{/if}
      </p>
      {#if categoryText !== ''}<p class="status" data-worktime-categories>{categoryText}</p>{/if}
    {/if}
  </header>

  {#if !app.canTimeStats}
    <p class="none" data-worktime-unsupported>{t('worktime.unsupported')}</p>
  {:else}
    {#if span === 'year'}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div class="year" role="group" aria-label={heading} onkeydown={(e) => void onGridKey(e)} data-worktime-year>
        {#each monthsOf(period.from.slice(0, 4)) as month (month.from)}
          <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
          <table class="heat" role="grid" aria-label={monthFormat.format(parseDate(month.from)!)}>
            <caption>{monthFormat.format(parseDate(month.from)!)}</caption>
            <thead><tr>{#each narrowWeekdays as name, i (i)}<th scope="col" abbr={weekdays[i]}>{name}</th>{/each}</tr></thead>
            <tbody>
              {#each gridOf(month) as week, w (w)}
                <tr>{#each week as day, i (day ?? `off-${w}-${i}`)}{@render tile(day)}{/each}</tr>
              {/each}
            </tbody>
          </table>
        {/each}
      </div>
    {:else}
      <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
      <table class="tiles" class:week={span === 'week'} role="grid" aria-label={heading} onkeydown={(e) => void onGridKey(e)} data-worktime-grid>
        <thead><tr>{#each weekdays as name, i (i)}<th scope="col">{name}</th>{/each}</tr></thead>
        <tbody>
          {#each gridOf(period) as week, w (w)}
            <tr>{#each week as day, i (day ?? `off-${w}-${i}`)}{@render tile(day)}{/each}</tr>
          {/each}
        </tbody>
      </table>
      {#if weekSum !== null && weekSum.whole > 0}
        <p class="weeksum" data-worktime-weeksum>{t('worktime.week', { whole: hoursText(weekSum.whole), net: hoursText(weekSum.net) })}</p>
      {/if}
    {/if}
    <p class="legend" aria-hidden="true">
      {t('worktime.legend')}
      {#each [1, 2, 3, 4] as level (level)}<span class="swatch level-{level}"></span>{/each}
      <span class="sign">◌</span> {t('time.type.absence')}
    </p>

    {#if chosen !== null}
      <section class="plan" aria-label={planTitle} data-worktime-plan={chosen} data-worktime-plan-span={planSpan}>
        <div class="planhead">
          <h3>{planTitle}</h3>
          {#if planSpan === 'month'}<p class="hint">{t('worktime.plan.hint.month')}</p>{:else if canNew}<p class="hint">{t('worktime.plan.hint')}</p>{/if}
          <fieldset class="planspan push" data-hint={t('worktime.plan.span.hint')} data-worktime-plan-spans>
            <legend>{t('worktime.plan.span')}</legend>
            {#each PLAN_SPANS as s (s)}
              <label class:on={planSpan === s}>
                <input type="radio" name="worktime-plan-span" value={s} checked={planSpan === s} onchange={() => (planSpan = s)} data-worktime-plan-span-choice={s} />
                {t(`worktime.plan.span.${s}`)}
              </label>
            {/each}
          </fieldset>
          <div class="plannav" role="group" aria-label={planTitle} data-worktime-plan-nav>
            <button
              type="button"
              aria-label={t(`worktime.plan.back.${span}`)}
              data-hint={t('worktime.plan.jump.hint', { what: t(`worktime.plan.back.${span}`) })}
              onclick={() => planGo(planStep(chosen!, span, -1))}
              data-worktime-plan-back>‹‹</button
            >
            <button type="button" data-hint={prevHint} onclick={(e) => planGo(planStep(chosen!, planBy(e), -1))} data-worktime-plan-prev>‹ {prevName}</button>
            <button type="button" data-hint={t('worktime.plan.today.hint')} onclick={() => planGo(app.today)} data-worktime-plan-today>{t('worktime.plan.today')}</button>
            <button type="button" data-hint={nextHint} onclick={(e) => planGo(planStep(chosen!, planBy(e), 1))} data-worktime-plan-next>{nextName} ›</button>
            <button
              type="button"
              aria-label={t(`worktime.plan.on.${span}`)}
              data-hint={t('worktime.plan.jump.hint', { what: t(`worktime.plan.on.${span}`) })}
              onclick={() => planGo(planStep(chosen!, span, 1))}
              data-worktime-plan-on>››</button
            >
          </div>
          <button type="button" onclick={() => (picks = null)} data-worktime-plan-close>{t('worktime.plan.close')}</button>
        </div>
        {#if onlyTag !== null}
          <p class="only" role="status" data-worktime-only>
            {t('worktime.only', { tag: onlyTag })}
            <button type="button" onclick={() => (onlyTag = null)} data-worktime-only-off>{t('worktime.only.off')}</button>
          </p>
        {/if}
        {#if planSpan === 'month'}
          <WorktimeMonth {app} days={planDays} items={planItems} onday={openDay} />
        {:else}
          <ForeignCalendars {app} days={planDays} items={planDoc?.items ?? []} />
          <Lazy
            {app}
            load={() => import('./TimeGrid.svelte')}
            extra={{ days: planDays, meetings: [], marks: new Map(), time: planLayout, timeSums: onlyTag === null ? (planDoc?.sums ?? []) : [], makes: 'time' as const, opensAt: PLAN_OPENS_AT }}
          />
        {/if}
      </section>
    {/if}

    <TimeLegend {app} used={usedTypes} />
    <details class="table" bind:open={figuresOpen} data-worktime-figures>
      <summary>{t('worktime.figures')}</summary>
      <Lazy
        {app}
        when={figuresOpen}
        load={() => import('./WorktimeFigures.svelte')}
        extra={{ shown: stats, shownFailed: failed, period, tag: onlyTag, onpick: pickTag }}
      />
    </details>
    <details class="table" data-worktime-table>
      <summary>{t('worktime.table')}</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('worktime.col.period')}</th>
            <th scope="col">{t('worktime.col.work')}</th>
            <th scope="col">{t('worktime.col.other')}</th>
          </tr>
        </thead>
        <tbody>
          {#each tableRows as row (row.period)}
            <tr data-worktime-row={row.period}>
              <th scope="row">{rowName(row)}</th>
              <td>{hoursText(row.work)}</td>
              <td>{otherText(row)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </details>
  {/if}
</section>

<Lazy
  {app}
  when={exportOpen}
  load={() => import('./TimeExportDialog.svelte')}
  extra={{ open: exportOpen, onclose: () => (exportOpen = false) }}
  onfailed={() => (exportOpen = false)}
/>

<style>
  .worktime {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.6rem 0.8rem;
  }
  button,
  select {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    cursor: pointer;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .head h2 {
    margin: 0;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.8rem;
  }
  .bar label {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .when {
    margin: 0;
    min-inline-size: 12rem;
  }
  .push {
    margin-inline-start: auto;
  }
  .add {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .status,
  .none,
  .legend,
  .hint {
    margin: 0;
    color: var(--muted);
  }
  .tiles {
    inline-size: 100%;
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 3px;
  }
  .tiles th {
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--muted);
  }
  .tiles td {
    block-size: 4rem;
    vertical-align: top;
    padding: 0.25rem 0.35rem;
    border-radius: 4px;
    background: var(--surface-2);
    cursor: pointer;
    position: relative;
  }
  .tiles.week td {
    block-size: 6rem;
  }
  .tiles td .hours {
    display: block;
    font-size: 1.05rem;
    font-weight: 600;
    margin-block-start: 0.2rem;
  }
  .tiles td .net {
    display: block;
    font-size: 0.85rem;
  }
  /* A bracket under the row of the week: it says the sum of all of it. */
  .weeksum {
    margin: -0.25rem 0 0.5rem;
    padding: 0.35rem 0.5rem 0.2rem;
    border: 2px solid var(--line);
    border-block-start: 0;
    border-radius: 0 0 8px 8px;
    text-align: center;
    font-weight: 600;
  }
  .tiles td .num {
    font-size: 0.8rem;
  }
  .tiles td .sign {
    position: absolute;
    inset-block-start: 0.2rem;
    inset-inline-end: 0.3rem;
  }
  td.off {
    background: transparent;
    cursor: default;
  }
  td.today {
    outline: 2px solid var(--tertiary);
    outline-offset: -2px;
  }
  td.chosen {
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  td.away {
    background-image: repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, var(--muted) 30%, transparent) 4px 6px);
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
  .heat td {
    inline-size: 1.4rem;
    block-size: 1.4rem;
    padding: 0;
    text-align: center;
    font-size: 0.6rem;
    border-radius: 3px;
    background: var(--surface-2);
    cursor: pointer;
    position: relative;
  }
  .heat td .num,
  .heat td .hours {
    display: none;
  }
  .heat td .sign {
    font-size: 0.7rem;
  }
  td.level-1,
  .swatch.level-1 {
    background-color: color-mix(in srgb, var(--accent) 25%, var(--surface));
  }
  td.level-2,
  .swatch.level-2 {
    background-color: color-mix(in srgb, var(--accent) 50%, var(--surface));
  }
  td.level-3,
  .swatch.level-3 {
    background-color: color-mix(in srgb, var(--accent) 75%, var(--surface));
    color: var(--accent-text);
  }
  td.level-4,
  .swatch.level-4 {
    background-color: var(--accent);
    color: var(--accent-text);
  }
  .swatch {
    display: inline-block;
    inline-size: 0.9rem;
    block-size: 0.9rem;
    border-radius: 3px;
    margin-inline-start: 0.2rem;
    vertical-align: middle;
  }
  .table table {
    border-collapse: collapse;
    margin-block-start: 0.4rem;
  }
  .table th,
  .table td {
    text-align: start;
    padding: 0.2rem 0.6rem;
    border-block-end: 1px solid var(--line);
  }
  .plan {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    border-block-start: 1px solid var(--line);
    padding-block-start: 0.6rem;
  }
  .planhead {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.4rem 0.8rem;
  }
  .planhead h3 {
    margin: 0;
  }
  .only {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.8rem;
    margin: 0;
  }
  .planspan {
    display: inline-flex;
    align-items: center;
    gap: 0;
    margin-block: 0;
    margin-inline-end: 0;
    padding: 0;
    border: 0;
  }
  .planspan legend {
    float: inline-start;
    padding-inline-end: 0.4rem;
    color: var(--muted);
  }
  .planspan label {
    display: inline-flex;
    align-items: center;
    min-block-size: 24px;
    padding: 0.2rem 0.6rem;
    background: var(--surface-2);
    border: 1px solid var(--line);
    margin-inline-start: -1px;
    cursor: pointer;
  }
  .planspan label:first-of-type {
    border-start-start-radius: var(--radius);
    border-end-start-radius: var(--radius);
  }
  .planspan label:last-of-type {
    border-start-end-radius: var(--radius);
    border-end-end-radius: var(--radius);
  }
  .planspan label.on {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .planspan label:has(:focus-visible) {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  /* the radio itself is drawn by its label: out of sight, still in the tab order and read out */
  .planspan input {
    position: absolute;
    opacity: 0;
    inline-size: 1px;
    block-size: 1px;
    margin: 0;
  }
  @media (pointer: coarse) {
    .planspan label {
      min-block-size: 44px;
    }
  }
  .planhead .plannav {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }
</style>
