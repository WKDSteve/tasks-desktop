<script lang="ts">
  // The statistics of Worktime: the hours by type per day, week or month, per case or tag, per weekday, over the day and
  // per week as a trend, for the period shown above or for days of one's own choice. Every number is the engine's
  // (`tasks.time_stats`), each drawing has its table. A tag shows only its entries in the plan (`onpick`).
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { TimeStats, TimeStatsPeriod } from '../lib/contract';
  import { parseDate } from '../lib/calendar';
  import { type Key } from '../lib/i18n';
  import { everyVisibleMinute } from '../lib/minuteTick';
  import { holdsOpen, hoursText } from '../lib/timeEntries';
  import { busyQuarters, cutOf, daysIn, lastDay, MAX_DAYS, type TimeBar } from '../lib/worktimeFigures';
  import { worktimeFigureTexts as texts, type WorktimeFigureKey } from '../lib/worktimeFigureTexts';
  import TimeBars from './TimeBars.svelte';

  let {
    app,
    shown,
    shownFailed,
    period,
    tag,
    onpick,
  }: {
    app: App;
    /** The figures of the period shown above; null while they are on their way or could not be read. */
    shown: TimeStats | null;
    shownFailed: boolean;
    period: { from: string; to: string };
    /** The tag the plan is cut to. */
    tag: string | null;
    onpick: (tag: string | null, days: { from: string; to: string }) => void;
  } = $props();
  const t = (key: WorktimeFigureKey | Key, params: Record<string, string | number> = {}) => texts.t(app.lang, key, params);

  let free = $state(false);
  let from = $state('');
  let to = $state('');
  const valid = $derived(daysIn(from, to) > 0 && daysIn(from, to) <= MAX_DAYS);
  function setFree(on: boolean): void {
    // the first free window is the one shown: something to change, never an empty chart
    if (on && from === '') [from, to] = [period.from, period.to];
    free = on;
  }

  let read = $state<TimeStats | null>(null);
  let failed = $state(false);
  let minute = $state(0);
  $effect(() => everyVisibleMinute(() => (minute += 1)));
  const openTick = $derived(free && holdsOpen(read) ? minute : -1);
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void app.timeTick;
    void openTick;
    if (!free || !valid) return;
    const [since, until] = [from, to];
    const abort = new AbortController();
    app.timeStatsIn(since, until, abort.signal).then(
      (answer) => {
        if (abort.signal.aborted) return;
        read = answer;
        failed = false;
      },
      () => {
        if (abort.signal.aborted) return;
        read = null;
        failed = true;
      },
    );
    return () => abort.abort();
  });
  // the figures of another window are not those of this one: none until the answer is there
  const own = $derived(valid && read !== null && read.since === from && read.until === to ? read : null);
  const stats = $derived(free ? own : shown);
  const broken = $derived(free ? failed : shownFailed);
  const days = $derived(free ? { from, to } : period);

  const format = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat(app.lang, { ...options, timeZone: 'UTC' });
  const dayName = $derived(format({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
  const shortDay = $derived(format({ day: 'numeric', month: 'short' }));
  const monthName = $derived(format({ month: 'long', year: 'numeric' }));
  const monthTick = $derived(format({ month: 'short' }));
  const weekday = $derived(format({ weekday: 'short' }));
  const longWeekday = $derived(format({ weekday: 'long' }));
  const at = (day: string): Date => parseDate(day) ?? new Date(0);
  const note = (row: TimeStatsPeriod): { note?: string } => (row.partial ? { note: t('figures.partial') } : {});

  const cut = $derived(stats === null ? 'days' : cutOf(stats.since, stats.until));
  const weekBars = $derived<TimeBar[]>(
    (stats?.weeks ?? []).map((w) => {
      const n = Number(w.period.slice(-2));
      const name = t('figures.week.name', { n, from: shortDay.format(at(w.from)), to: shortDay.format(at(w.to)) });
      return { key: w.period, name, tick: t('figures.week', { n }), by_type: w.by_type, work: w.work, ...note(w) };
    }),
  );
  const monthBars = $derived<TimeBar[]>(
    (stats?.months ?? []).map((m) => ({ key: m.period, name: monthName.format(at(m.from)), tick: monthTick.format(at(m.from)), by_type: m.by_type, work: m.work, ...note(m) })),
  );
  const dayBars = $derived<TimeBar[]>(
    (stats?.days ?? []).map((d) => ({ key: d.period, name: dayName.format(at(d.period)), tick: String(Number(d.period.slice(8))), by_type: d.by_type, work: d.work })),
  );
  const main = $derived(cut === 'weeks' ? weekBars : cut === 'months' ? monthBars : dayBars);
  // 2024-01-01 is a Monday, the weekday 1 of the engine
  const weekdayBars = $derived<TimeBar[]>(
    (stats?.weekdays ?? []).map((w) => {
      const day = at(`2024-01-0${w.weekday}`);
      const worked = t('figures.worked', { worked: w.worked, dates: w.dates });
      return { key: String(w.weekday), name: longWeekday.format(day), tick: weekday.format(day), by_type: w.by_type, work: w.work, note: worked };
    }),
  );
  const quarterBars = $derived<TimeBar[]>(
    busyQuarters(stats?.quarters ?? []).map((q) => ({
      key: q.start,
      name: q.start,
      tick: q.start.endsWith(':00') ? String(Number(q.start.slice(0, 2))) : '',
      by_type: q.by_type,
    })),
  );

  /** The rows of the tags shown at once; the engine sorts them, most time first. */
  const SOME = 12;
  let all = $state(false);
  const tags = $derived(stats?.tags ?? []);
  const listed = $derived(all ? tags : tags.slice(0, SOME));
  const most = $derived(Math.max(1, ...tags.map((x) => x.minutes)));
  /** The time per project and per case over the window (capabilities `time_projects`/`time_cases`), as the engine sorted it. */
  const projects = $derived(stats?.projects ?? []);
  const mostProject = $derived(Math.max(1, ...projects.map((x) => x.minutes)));
  const cases = $derived(stats?.cases ?? []);
  const mostCase = $derived(Math.max(1, ...cases.map((x) => x.minutes)));
  const empty = $derived(stats !== null && stats.totals.every((x) => x.count === 0));
  const said = $derived.by(() => {
    if (free && !valid) return t('figures.wrong', { n: MAX_DAYS });
    if (stats === null) return t(broken ? 'figures.failed' : 'figures.loading');
    if (empty) return t('figures.none');
    return [stats.open ? t('figures.open') : '', stats.open_start ? t('figures.open_start') : ''].filter(Boolean).join(' ');
  });
  const toggle = (name: string): void => onpick(untrack(() => tag) === name ? null : name, days);
</script>

<div class="figures" data-worktime-figures-body>
  <div class="window" data-hint={t('figures.window.hint', { n: MAX_DAYS })}>
    <label>
      <span>{t('figures.window')}</span>
      <select value={free ? 'free' : 'shown'} onchange={(e) => setFree(e.currentTarget.value === 'free')} data-figures-window>
        <option value="shown">{t('figures.window.shown')}</option>
        <option value="free">{t('figures.window.free')}</option>
      </select>
    </label>
    {#if free}
      <label><span>{t('figures.from')}</span> <input type="date" bind:value={from} required aria-invalid={!valid} aria-describedby="figures-note" data-figures-from /></label>
      <label>
        <span>{t('figures.to')}</span>
        <input type="date" bind:value={to} min={from} max={from === '' ? undefined : lastDay(from)} required aria-invalid={!valid} aria-describedby="figures-note" data-figures-to />
      </label>
    {/if}
  </div>
  <p class="note" role="status" id="figures-note" data-figures-note>{said}</p>
  {#if stats !== null && !empty}
    <TimeBars {app} id="figures-main" caption={t(`figures.${cut}`)} bars={main} />
    <section class="tags" aria-labelledby="figures-tags">
      <h4 id="figures-tags">{t('figures.tags')}</h4>
      <p class="note">{t('figures.tags.hint')}</p>
      <table data-figures-tags>
        <thead>
          <tr>
            <th scope="col">{t('figures.tags.tag')}</th>
            <th scope="col" class="n">{t('figures.tags.hours')}</th>
            <th scope="col" class="n">{t('figures.tags.count')}</th>
            <td></td>
          </tr>
        </thead>
        <tbody>
          {#each listed as row (row.tag ?? '')}
            <tr data-figures-tag={row.tag ?? ''}>
              <th scope="row">
                {#if row.tag !== undefined}
                  {@const name = row.tag}
                  <button type="button" aria-pressed={tag === name} onclick={() => toggle(name)}>#{name}</button>
                {:else}
                  {t('figures.tags.none')}
                {/if}
              </th>
              <td class="n">{hoursText(row.minutes)}{row.days > 0 ? ` + ${t('figures.days_n', { n: row.days })}` : ''}</td>
              <td class="n">{row.count}</td>
              <td class="share" aria-hidden="true"><span style:inline-size="{(row.minutes / most) * 100}%"></span></td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if tags.length > SOME}
        <button type="button" class="more" aria-expanded={all} onclick={() => (all = !all)} data-figures-all>{all ? t('figures.tags.less') : t('figures.tags.all', { n: tags.length })}</button>
      {/if}
      {#if stats.tags_truncated}<p class="note">{t('figures.tags.truncated')}</p>{/if}
    </section>
    {#if app.can('time_projects') && projects.length > 0}
      <section class="tags" aria-labelledby="figures-projects">
        <h4 id="figures-projects">{t('figures.projects')}</h4>
        <table data-figures-projects>
          <thead>
            <tr>
              <th scope="col">{t('figures.projects.project')}</th>
              <th scope="col" class="n">{t('figures.tags.hours')}</th>
              <th scope="col" class="n">{t('figures.tags.count')}</th>
              <td></td>
            </tr>
          </thead>
          <tbody>
            {#each projects as row (row.project)}
              <tr data-figures-project={row.project}>
                <th scope="row">{row.project}</th>
                <td class="n">{hoursText(row.minutes)}{row.days > 0 ? ` + ${t('figures.days_n', { n: row.days })}` : ''}</td>
                <td class="n">{row.count}</td>
                <td class="share" aria-hidden="true"><span style:inline-size="{(row.minutes / mostProject) * 100}%"></span></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>
    {/if}
    {#if app.can('time_cases') && cases.length > 0}
      <section class="tags" aria-labelledby="figures-cases">
        <h4 id="figures-cases">{t('figures.cases')}</h4>
        <table data-figures-cases>
          <thead>
            <tr>
              <th scope="col">{t('figures.cases.case')}</th>
              <th scope="col" class="n">{t('figures.tags.hours')}</th>
              <th scope="col" class="n">{t('figures.tags.count')}</th>
              <td></td>
            </tr>
          </thead>
          <tbody>
            {#each cases as row (row.case_kind + (row.case_flow ?? ''))}
              <tr data-figures-case={row.case_kind + (row.case_flow ? '-' + row.case_flow : '')}>
                <th scope="row">{row.case_kind === 'sap' ? 'SAP' : 'CS'}{row.case_flow ? ` · ${t(`time.case_flow.${row.case_flow}` as Key)}` : ''}</th>
                <td class="n">{hoursText(row.minutes)}{row.days > 0 ? ` + ${t('figures.days_n', { n: row.days })}` : ''}</td>
                <td class="n">{row.count}</td>
                <td class="share" aria-hidden="true"><span style:inline-size="{(row.minutes / mostCase) * 100}%"></span></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>
    {/if}
    <TimeBars {app} id="figures-weekdays" caption={t('figures.weekdays')} bars={weekdayBars} />
    {#if quarterBars.length > 0}<TimeBars {app} id="figures-quarters" caption={t('figures.quarters')} bars={quarterBars} />{/if}
    {#if cut !== 'weeks' && weekBars.length > 1}<TimeBars {app} id="figures-trend" caption={t('figures.trend')} bars={weekBars} />{/if}
  {/if}
</div>

<style>
  .figures {
    display: grid;
    gap: 1rem;
    margin-block-start: 0.6rem;
    min-inline-size: 0;
  }
  .window {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.8rem;
  }
  .window label {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  select,
  input,
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    min-block-size: 24px;
  }
  button {
    cursor: pointer;
  }
  th button {
    max-inline-size: 100%;
    overflow-wrap: anywhere;
    text-align: start;
  }
  button[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .note {
    margin: 0;
    color: var(--muted);
  }
  .tags {
    display: grid;
    gap: 0.4rem;
    min-inline-size: 0;
  }
  .more {
    justify-self: start;
  }
  h4 {
    margin: 0;
    font-size: 0.95rem;
  }
  table {
    border-collapse: collapse;
    inline-size: 100%;
  }
  th,
  td {
    padding: 0.2rem 0.5rem;
    border-block-end: 1px solid var(--line);
    text-align: start;
    font-weight: normal;
  }
  .n {
    text-align: end;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .share {
    inline-size: 45%;
  }
  .share span {
    display: block;
    block-size: 0.7rem;
    background: var(--chart-1);
  }
</style>
