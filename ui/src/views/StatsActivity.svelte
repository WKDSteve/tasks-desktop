<script lang="ts">
  // The section "Period and sessions" of the statistics: the figures of a period (a day, a week, a month, or days the
  // person names) beside those of the period before, the working sessions of the period from the git history of the
  // vault, and a bar per day that repeats them for the eye (finished upward, created downward). The period is chosen as
  // in the tile Today, which links here with its own. Every figure is the engine's (`tasks.activity`): the page asks
  // for the period, for the one before it and for the sessions of both, and lays the answers out. An engine without
  // the capability draws no section; one without the sessions draws the figures and the bars.
  import { tick, untrack } from 'svelte';
  import Info from 'appkit-ui/Info.svelte';
  import type { App } from '../lib/app.svelte';
  import type { Activity } from '../lib/contract';
  import { canPage, currentPeriod, holdsDay, PERIOD_MODES, shiftPeriod, type Period, type PeriodMode } from '../lib/daily';
  import type { ProbePoint } from '../lib/dayProbe';
  import { narrows } from '../lib/filter';
  import { translate, type Key } from '../lib/i18n';
  import { machinesText } from '../lib/machinesTexts';
  import { markHidden } from '../lib/text';
  import { decimalText } from '../lib/numbers';
  import { activityAsk, barsOf, commitsOf, figuresOf, GAPS, sessionRows, type ActivityPrefs, type FigureValue, type SessionRow } from '../lib/statsActivity';
  import type { CardTable } from '../lib/statsExport';
  import DayProbe from './DayProbe.svelte';
  import RepoCommits from './RepoCommits.svelte';
  import { repoCommitsWord } from './repoCommitsWords';
  import { readLeftOut } from '../lib/repoCommits';
  import Lazy from './Lazy.svelte';
  import StatsCard from './StatsCard.svelte';
  import { activityWord, type ActivityWord } from './statsActivityWords';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const w = (key: ActivityWord, params: Record<string, string | number> = {}) => activityWord(app.lang, key, params);

  const prefs = $derived(app.statsActivity);
  const period = $derived<Period>(
    prefs.mode === 'custom'
      ? currentPeriod('custom', app.today, { from: prefs.from, to: prefs.to })
      : { mode: prefs.mode, anchor: app.statsActivityAnchor ?? app.today },
  );
  const ask = $derived(activityAsk(period, app.today));
  const days = $derived(ask.now);
  const rangeText = $derived(days.since === days.until ? days.since : `${days.since} – ${days.until}`);
  // With a machine chosen the engine counts its finished tasks only (no session, no commit of the vault names one), and
  // the balance stays that of all machines: what would mix both is not shown.
  const machine = $derived(app.machineScope().machine?.[0] ?? '');
  const away = $derived(!holdsDay(period, app.today));
  const withSessions = $derived(app.can('activity_sessions'));
  // The sessions take the commits of the repos of the tiles too, where the engine can: not with an area, which would
  // not narrow them.
  let leftOut = $state.raw<ReadonlySet<string>>(readLeftOut());
  // The page without a hub has no repos to read.
  const canRepos = $derived(withSessions && app.machineActions && app.can('activity_extra_commits'));

  // Of the filter the engine takes one area (or one area group): several names count the whole vault, and the page
  // says so; the other parts of the filter (status, tags, a search) do not narrow what the engine counts from the files.
  const area = $derived(app.filter.areas.length > 0 ? app.finishedArea : undefined);
  const whole = $derived(app.filter.areas.length > 0 && area === undefined);
  const withRepos = $derived(canRepos && area === undefined);
  const out = $derived(withRepos ? [...leftOut].sort().join('.') : '');
  const narrowed = $derived(!whole && narrows({ ...app.filter, areas: [] }));

  function choose(next: Partial<ActivityPrefs>): void {
    app.setStatsActivity({ ...prefs, ...next });
  }
  function pickMode(mode: PeriodMode): void {
    app.statsActivityAnchor = null;
    choose({ mode });
  }
  function turn(direction: -1 | 1): void {
    const moved = shiftPeriod(period, direction);
    if (moved.mode === 'custom') choose({ from: moved.from, to: moved.to });
    else app.statsActivityAnchor = holdsDay(moved, app.today) ? null : moved.anchor;
  }
  let prevButton = $state<HTMLButtonElement | undefined>();
  async function backToToday(): Promise<void> {
    if (prefs.mode === 'custom') pickMode('week');
    else app.statsActivityAnchor = null;
    // the button is gone with the next drawing: the focus goes to its neighbour, not to the body of the page
    await tick();
    prevButton?.focus();
  }

  // ── the answers of the engine ────────────────────────────────────────────────────────────────────────────────────
  interface Answer {
    key: string;
    now: Activity;
    /** The sum the period is compared with; null: nothing to compare with, or that answer failed (`missing`). */
    before: (Activity & { repo_commits?: { cut: boolean } }) | null;
    /** By session; null: not asked (no capability) or that answer failed (`missing`). */
    sessions: (Activity & { repo_commits?: { cut: boolean } }) | null;
    /** The answers that failed while the figures of the period came: said by name, the rest stands. */
    missing: { before: boolean; sessions: boolean };
  }
  let answer = $state.raw<Answer | null>(null);
  let failed = $state(false);
  let loading = $state(false);
  let retries = $state(0);
  // what the answers are for; the state of the vault is a reason to ask again, not a part of what is shown
  const shownKey = $derived(`${days.since}|${days.until}|${ask.before?.since ?? ''}|${ask.before?.until ?? ''}|${ask.by}|${area ?? ''}|${withSessions ? prefs.gap : ''}|${machine}`);
  const askKey = $derived(`${shownKey}|${app.snapshot?.rev ?? ''}|${withRepos}|${out}`);

  // Three questions for one choice, each answered on its own: the figures of the period, the sum they are compared
  // with, the sessions. A choice made meanwhile ends them (the signal), and an answer that comes all the same is
  // dropped. Without the figures of the period nothing new is shown; one of the other two failing leaves the rest.
  $effect(() => {
    void askKey;
    void retries;
    if (!app.can('activity') || app.phase !== 'ready') return;
    const abort = new AbortController();
    const key = untrack(() => shownKey);
    const { now, before, by } = untrack(() => ask);
    const name = untrack(() => area);
    const scope = name !== undefined ? { area: name } : {};
    const on = untrack(() => app.machineScope());
    const gap = untrack(() => prefs.gap);
    const sessions = untrack(() => withSessions);
    // the commits of the period come with its sessions; those it is compared with have to be asked for
    const commits = sessions && untrack(() => app.can('activity_commits'));
    const extra = untrack(() => (withRepos ? { repos: 1 as const, ...(out !== '' ? { out } : {}) } : null));
    const mixed = on.machine !== undefined;
    loading = true;
    void Promise.allSettled([
      app.activity({ ...scope, ...on, since: now.since, until: now.until, by }, abort.signal),
      // of what it is compared with only the sum is shown: by week keeps the answer short
      // with the repos, the commits it is compared with have to count them too: by session, whose sum is the same
      before === null ? Promise.resolve(null) : app.activity({ ...scope, ...on, since: before.since, until: before.until, ...(extra && !mixed ? { by: 'session' as const, gap, ...extra } : { by: 'week' as const, ...(commits ? { commits: 1 as const } : {}) }) }, abort.signal),
      sessions ? app.activity({ ...scope, since: now.since, until: now.until, by: 'session', gap, ...extra }, abort.signal) : Promise.resolve(null),
    ]).then(([nowDoc, beforeDoc, sessionDoc]) => {
      if (abort.signal.aborted) return;
      loading = false;
      // the figures of the period did not come: what was read before stays where it is, under the message
      if (nowDoc.status === 'rejected') {
        failed = true;
        return;
      }
      failed = false;
      answer = {
        key,
        now: nowDoc.value,
        before: beforeDoc.status === 'fulfilled' ? beforeDoc.value : null,
        sessions: sessionDoc.status === 'fulfilled' ? sessionDoc.value : null,
        missing: { before: beforeDoc.status === 'rejected', sessions: sessionDoc.status === 'rejected' },
      };
    });
    return () => abort.abort();
  });
  // an answer is shown under the days it is for only: while the next period is on its way a dash stands there
  const read = $derived(answer !== null && answer.key === shownKey ? answer : null);

  // ── the figures ──────────────────────────────────────────────────────────────────────────────────────────────────
  const figures = $derived(
    read === null
      ? []
      : figuresOf(read.now.total, read.before?.total ?? null, machine === '' ? commitsOf(read.sessions, read.before) : null).filter(
          (f) => machine === '' || (f.figure !== 'balance' && f.figure !== 'ratio'),
        ),
  );
  const whole2 = (n: number): string => decimalText(app.lang, Math.round(n * 100) / 100);
  const signed = (n: number): string => (n > 0 ? `+${whole2(n)}` : n < 0 ? `−${whole2(-n)}` : '±0');

  function valueText(f: FigureValue): string {
    if (f.figure === 'ratio') {
      const per = f.per ?? { finished: 0, created: 0 };
      return per.finished === 0 && per.created === 0 ? w('ratio.none') : w('ratio', per);
    }
    if (f.value === null) return '–';
    if (f.figure === 'balance') return signed(f.value);
    if (f.figure === 'effort') return w('days', { n: whole2(f.value) });
    if (f.figure === 'lead') return f.p90 !== undefined ? w('lead', { n: whole2(f.value), p90: whole2(f.p90) }) : w('days', { n: whole2(f.value) });
    return whole2(f.value);
  }
  /** What the balance means, in words: the sign alone would be colour-and-arrow only. */
  const directionOf = (balance: number): ActivityWord => (balance > 0 ? 'shrinks' : balance < 0 ? 'grows' : 'even');
  function deltaWords(delta: number): string {
    return delta === 0 ? w('delta.same') : w(delta > 0 ? 'delta.more' : 'delta.less', { n: whole2(Math.abs(delta)) });
  }
  const canOpen = (f: FigureValue): boolean =>
    f.value !== null && f.value > 0 && (f.figure === 'created' || (f.figure === 'finished' && app.can('finished')));
  function openFigure(figure: 'created' | 'finished', range = days): void {
    if (figure === 'created') app.listCreatedIn(range);
    else app.showFinishedIn(range);
  }

  // ── the sessions ─────────────────────────────────────────────────────────────────────────────────────────────────
  const sessions = $derived(read?.sessions?.sessions ? sessionRows(read.sessions.sessions, days) : []);
  const unavailable = $derived(read?.sessions?.unavailable ?? null);
  const dayFormat = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }));
  const dayText = (day: string): string => dayFormat.format(new Date(`${day}T00:00:00Z`));
  function durationText(row: SessionRow): string {
    if (row.minutes === 0) return w('single');
    const h = Math.floor(row.minutes / 60);
    const m = row.minutes % 60;
    return h > 0 ? w('duration.h', { h, m }) : w('duration.m', { m });
  }
  const timeText = (row: SessionRow): string =>
    row.minutes === 0 ? row.from : `${row.from}–${row.to}${row.endDay !== undefined ? ` (${w('until.day', { day: dayText(row.endDay) })})` : ''}`;
  const oneDay = (day: string) => ({ since: day, until: day });

  // A row unfolds into the tasks its session made and finished. The engine names them by the id their file had then:
  // an open one opens over this view, any other is looked up among the finished ones, which says when it is not there.
  const uid = $props.id();
  /** The tasks of one list shown before the button that shows the rest. */
  const TASKS_FIRST = 25;
  let unfolded = $state<readonly string[]>([]);
  let shownWhole = $state<readonly string[]>([]);
  const titles = $derived(new Map(unfolded.length > 0 ? app.tasks.map((task) => [task.id, task.title]) : []));
  const tasksRowId = (row: SessionRow): string => `${uid}-tasks-${row.key.replaceAll(':', '-')}`;
  function toggleTasks(row: SessionRow): void {
    unfolded = unfolded.includes(row.key) ? unfolded.filter((key) => key !== row.key) : [...unfolded, row.key];
  }
  async function showWhole(key: string, list: HTMLElement | null): Promise<void> {
    shownWhole = [...shownWhole, key];
    // the button is gone with the next drawing: the focus goes to the first task it brought
    await tick();
    list?.querySelectorAll<HTMLElement>('button')[TASKS_FIRST]?.focus();
  }
  function openTask(id: string): void {
    if (titles.has(id)) app.peek(id);
    else void app.openFinishedTask(id);
  }

  // ── the bars ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const chart = $derived(barsOf(read?.now.rows ?? []));
  const byWeek = $derived(read?.now.by === 'week');
  const barHead = (start: string, end: string): string => (byWeek ? w('week_of', { day: dayText(start) }) : start === end ? dayText(start) : `${start} – ${end}`);
  let probed = $state<number | null>(null);
  const points = $derived(
    chart.bars.map(
      (bar, i, all): ProbePoint => ({
        key: bar.start,
        at: (i + 0.5) / all.length,
        head: barHead(bar.start, bar.end),
        total: machine === '' ? signed(bar.finished - bar.created) : String(bar.finished),
        totalName: w(machine === '' ? 'f.balance' : 'f.finished'),
        lines: [
          { name: w('f.finished'), value: String(bar.finished), swatch: 'up' },
          { name: w('f.created'), value: String(bar.created), swatch: 'down' },
        ],
      }),
    ),
  );
  /** The day under a column, short: every day of a week, every other of a month, the first of a week. */
  const tickOf = (start: string, index: number, count: number): string =>
    count <= 14 || index % Math.ceil(count / 12) === 0 ? start.slice(8, 10) + (count <= 14 || byWeek ? `.${start.slice(5, 7)}.` : '') : '';

  // ── the card as tables (export, print) ───────────────────────────────────────────────────────────────────────────
  function tables(): CardTable[] {
    if (read === null) return [];
    const out: CardTable[] = [
      {
        title: `${w('period')} ${rangeText}`,
        headers: [t('stats.card.figure'), t('stats.card.number')],
        rows: figures.map((f) => [w(`f.${f.figure}`), valueText(f)]),
      },
    ];
    if (sessions.length > 0) {
      out.push({
        title: machine === '' ? w('sessions') : `${w('sessions')} (${machinesText(app.lang, 'machines.all')})`,
        headers: [w('col.day'), w('col.time'), w('col.duration'), w('col.commits'), w('col.created'), w('col.finished'), w('col.balance')],
        rows: sessions.map((s) => [s.day, timeText(s), durationText(s), String(s.commits), String(s.created), String(s.finished), signed(s.balance)]),
      });
    }
    if (chart.bars.length > 1) {
      out.push({
        title: w(byWeek ? 'chart.weeks' : 'chart'),
        headers: [w('col.day'), w('col.finished'), w('col.created')],
        rows: chart.bars.map((b) => [b.start, String(b.finished), String(b.created)]),
      });
    }
    return out;
  }

  // opened from the tile Today: the section comes into view (unfolded) and takes the focus
  let section: HTMLElement | undefined = $state();
  $effect(() => {
    if (app.activityShown === 0 || !section) return;
    const el = section;
    // once per opening: a later visit of the statistics by the menu or Back stays where it is
    app.activityShown = 0;
    if (app.statsFolded.includes('activity')) app.setStatsCardOpen('activity', true);
    void tick().then(() => {
      el.scrollIntoView({ block: 'start' });
      el.querySelector<HTMLElement>('select')?.focus();
    });
  });
</script>

{#snippet taskList(session: string, which: 'created' | 'finished', ids: readonly string[])}
  {#if ids.length > 0}
    {@const key = `${session}|${which}`}
    {@const shown = shownWhole.includes(key) ? ids : ids.slice(0, TASKS_FIRST)}
    <section data-session-list={which}>
      <h4 id="{uid}-{which}-{session.replaceAll(':', '-')}">{w(`tasks.${which}`, { n: ids.length })}</h4>
      <ul aria-labelledby="{uid}-{which}-{session.replaceAll(':', '-')}">
        {#each shown as id (id)}
          {@const title = titles.get(id)}
          <li>
            <button type="button" class="linkish" data-session-task={id} data-hint={w('hint.task')} onclick={() => openTask(id)}>{markHidden(title ?? id)}</button>
            {#if title !== undefined}<span class="aside" translate="no">{markHidden(id)}</span>{/if}
          </li>
        {/each}
      </ul>
      {#if shown.length < ids.length}
        <button type="button" class="linkish" data-session-all data-hint={w('hint.tasks.all')} onclick={(e) => void showWhole(key, e.currentTarget.closest('section'))}
          >{w('tasks.all', { n: ids.length })}</button
        >
      {/if}
    </section>
  {/if}
{/snippet}

{#if app.can('activity')}
  <StatsCard {app} card="activity" title={w('title')} {tables} bind:section>
    {#snippet head()}
      <Info hint={w('about')} label={t('hint.about', { what: w('title') })} />
    {/snippet}
    <Lazy {app} words={false} load={() => import('./MachineFilter.svelte')} />
    <div class="activity" data-activity data-activity-days="{days.since}..{days.until}" data-activity-read={read ? `${read.now.since}..${read.now.until}` : undefined}>
      <div class="bar">
        <label class="field" data-hint={w('hint.mode')}
          >{w('period')}
          <select value={prefs.mode} data-activity-mode onchange={(e) => pickMode(e.currentTarget.value as PeriodMode)}>
            {#each PERIOD_MODES as mode (mode)}
              <option value={mode}>{t(`daily.mode.${mode}` as Key)}</option>
            {/each}
          </select>
        </label>
        {#if prefs.mode === 'custom'}
          <label class="field" data-hint={t('hint.form.period.from')}
            >{t('daily.from')}
            <input type="date" data-date="from" value={days.since} max={app.today} onchange={(e) => choose({ from: e.currentTarget.value, to: prefs.to ?? days.until })} /></label
          >
          <label class="field" data-hint={t('hint.form.period.to')}
            >{t('daily.to')}
            <input type="date" data-date="to" value={days.until} max={app.today} onchange={(e) => choose({ to: e.currentTarget.value, from: prefs.from ?? days.since })} /></label
          >
        {/if}
        <div class="turn">
          <button type="button" class="icon" data-turn="prev" bind:this={prevButton} aria-label={t('daily.prev')} data-hint={w('hint.prev')} onclick={() => turn(-1)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>
          </button>
          <span class="range" data-activity-range>{rangeText}</span>
          <button type="button" class="icon" data-turn="next" aria-label={t('daily.next')} data-hint={w('hint.next')} disabled={!canPage(period, 1, app.today)} onclick={() => turn(1)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
          </button>
          {#if away}
            <button type="button" class="linkish" data-activity-today data-hint={w('hint.today')} onclick={() => void backToToday()}>{t('daily.today')}</button>
          {/if}
        </div>
        {#if withSessions}
          <label class="field" data-hint={w('hint.gap')}
            >{w('gap')}
            <select value={prefs.gap} data-activity-gap onchange={(e) => choose({ gap: Number(e.currentTarget.value) })}>
              {#each GAPS as gap (gap)}
                <option value={gap}>{w('gap.minutes', { n: gap })}</option>
              {/each}
            </select>
          </label>
        {/if}
      </div>
      <div class="muted" role="status">{loading && read === null ? t('state.loading') : ''}</div>
      {#if machine !== ''}
        <p class="note" data-activity-machine>{machinesText(app.lang, 'machines.activity', { name: markHidden(app.machineLabel(machine)) })}</p>
      {/if}
      {#if whole}
        <p class="note" data-activity-whole>{w('whole')}</p>
      {:else if narrowed}
        <p class="note" data-activity-narrowed>{w('narrowed')}</p>
      {/if}

      {#if failed}
        <p class="problem" role="alert" data-activity-failed>
          {w(read ? 'failed.stale' : 'failed')}
          <button type="button" class="linkish" data-activity-retry data-hint={w('hint.retry')} onclick={() => (retries += 1)}>{w('retry')}</button>
        </p>
      {/if}
      {#if read}
        {#if ask.running}
          <p class="note" data-activity-running>{ask.before === null ? w('running.day') : w('running', { n: ask.begun ?? 0 })}</p>
        {/if}
        {#if read.missing.before}
          <p class="note" data-activity-missing="before">
            {w('missing.before')}
            <button type="button" class="linkish" data-hint={w('hint.retry')} onclick={() => (retries += 1)}>{w('retry')}</button>
          </p>
        {/if}
        {#if read.now.incomplete.length > 0}
          <p class="note" data-activity-incomplete>{w('incomplete', { n: read.now.incomplete.length })}</p>
        {/if}
        <ul class="figures" data-activity-figures>
          {#each figures as f (f.figure)}
            <li data-activity-figure={f.figure} data-hint={w(`hint.f.${f.figure}`)}>
              {#if canOpen(f) && (f.figure === 'created' || f.figure === 'finished')}
                {@const which = f.figure}
                <button type="button" class="figure" aria-label={w(`open.${which}`, { n: valueText(f), range: rangeText })} onclick={() => openFigure(which)}>
                  <span class="num">{valueText(f)}</span>
                  <span class="name">{w(`f.${f.figure}`)}</span>
                </button>
              {:else}
                <span class="num" class:words={f.figure === 'ratio'}>{valueText(f)}</span>
                <span class="name">{w(`f.${f.figure}`)}</span>
              {/if}
              {#if f.figure === 'balance' && f.value !== null}
                <span class="direction" data-direction={directionOf(f.value)}
                  ><span aria-hidden="true">{f.value > 0 ? '▲' : f.value < 0 ? '▼' : '●'}</span> {w(directionOf(f.value))}</span
                >
              {/if}
              {#if f.figure === 'effort' && (f.without ?? 0) > 0}
                <span class="aside">{w('effort.without', { n: f.without ?? 0 })}</span>
              {/if}
              {#if f.atLeast}
                <span class="aside" data-commits-least>{w('commits.least')}</span>
              {/if}
              {#if f.delta !== null}
                <span class="delta" data-delta={f.delta} data-hint={deltaWords(f.delta)}><span aria-hidden="true">{signed(f.delta)}</span><span class="sr-only">{deltaWords(f.delta)}</span></span>
              {/if}
            </li>
          {/each}
        </ul>
        <RepoCommits {app} {days} before={ask.before} figure onchoice={(next) => (leftOut = next)} />

        {#if withSessions}
          <h3 class="sub">{w('sessions')}</h3>
          {#if canRepos}
            <p class="note" data-sessions-repos>
              {repoCommitsWord(app.lang, withRepos ? 'sessions.with' : 'sessions.area')}
              {#if read.sessions?.repo_commits?.cut || read.before?.repo_commits?.cut}<span data-sessions-repos-cut>{repoCommitsWord(app.lang, 'sessions.cut')}</span>{/if}
            </p>
          {/if}
          {#if read.sessions === null}
            <!-- the question itself failed (the hub, the network): not a word about git, which was never asked -->
            <p class="empty" data-sessions-empty="failed">
              {w('missing.sessions')}
              <button type="button" class="linkish" data-hint={w('hint.retry')} onclick={() => (retries += 1)}>{w('retry')}</button>
            </p>
          {:else if unavailable !== null}
            <!-- the page without a hub has no git to start, whatever is installed: it does not blame the machine -->
            <p class="empty" data-sessions-empty={unavailable}>{w(unavailable === 'no_git' && !app.machineActions ? 'sessions.web' : `sessions.${unavailable}`)}</p>
          {:else if sessions.length === 0}
            {@const commits = read.sessions.total.commits ?? 0}
            <p class="empty" data-sessions-empty={commits > 0 ? 'none_began' : 'none'}>{commits > 0 ? w('sessions.none_began', { n: commits }) : w('sessions.none')}</p>
          {:else}
            {#if read.sessions.truncated}
              <p class="note" data-sessions-truncated>{w('sessions.truncated')}</p>
            {/if}
            <table class="sessions" data-sessions>
              <caption class="sr-only">{w('sessions.caption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{w('col.day')}</th>
                  <th scope="col">{w('col.time')}</th>
                  <th scope="col">{w('col.duration')}</th>
                  <th scope="col" class="n">{w('col.commits')}</th>
                  <th scope="col" class="n">{w('col.created')}</th>
                  <th scope="col" class="n">{w('col.finished')}</th>
                  <th scope="col" class="n">{w('col.balance')}</th>
                </tr>
              </thead>
              <tbody>
                {#each sessions as s (s.key)}
                  <tr data-session={s.key}>
                    <th scope="row" data-label={w('col.day')}>
                      {#if s.tasks}
                        {@const open = unfolded.includes(s.key)}
                        <button
                          type="button"
                          class="more"
                          data-session-more
                          data-hint={w('hint.tasks')}
                          aria-expanded={open}
                          aria-controls={open ? tasksRowId(s) : undefined}
                          onclick={() => toggleTasks(s)}
                          ><span class="caret" aria-hidden="true">{open ? '▾' : '▸'}</span>{dayText(s.day)}<span class="sr-only">, {w('tasks.of', { time: s.from })}</span></button
                        >
                      {:else}<span class="caret" aria-hidden="true"></span>{dayText(s.day)}{/if}
                    </th>
                    <td data-label={w('col.time')}>{timeText(s)}</td>
                    <td data-label={w('col.duration')}>{durationText(s)}</td>
                    <td class="n" data-label={w('col.commits')}>{s.commits}</td>
                    <td class="n" data-label={w('col.created')}>
                      {#if s.created > 0}
                        <button type="button" class="linkish" data-session-open="created" data-hint={w('hint.session.created')} onclick={() => openFigure('created', oneDay(s.day))}
                          >{s.created}<span class="sr-only"> {w('f.created')}, {dayText(s.day)}</span></button
                        >
                      {:else}0{/if}
                    </td>
                    <td class="n" data-label={w('col.finished')}>
                      {#if s.finished > 0 && app.can('finished')}
                        <button type="button" class="linkish" data-session-open="finished" data-hint={w('hint.session.finished')} onclick={() => openFigure('finished', oneDay(s.day))}
                          >{s.finished}<span class="sr-only"> {w('f.finished')}, {dayText(s.day)}</span></button
                        >
                      {:else}{s.finished}{/if}
                    </td>
                    <td class="n" data-label={w('col.balance')}>{signed(s.balance)}</td>
                  </tr>
                  {#if s.tasks && unfolded.includes(s.key)}
                    <tr class="tasks-row" id={tasksRowId(s)} data-session-tasks={s.key}>
                      <td colspan="7">
                        <div class="tasks">
                          {@render taskList(s.key, 'finished', s.tasks.finished)}
                          {@render taskList(s.key, 'created', s.tasks.created)}
                        </div>
                        {#if s.tasks.cut}<p class="note" data-session-tasks-cut>{w('tasks.cut')}</p>{/if}
                      </td>
                    </tr>
                  {/if}
                {/each}
              </tbody>
            </table>
          {/if}
        {/if}

        {#if chart.bars.length > 1}
          <h3 class="sub" id="stats-activity-chart">{w(byWeek ? 'chart.weeks' : 'chart')}</h3>
          {#if chart.top === 0}
            <p class="empty" data-activity-chart="none">{w('chart.none')}</p>
          {:else}
            <DayProbe {points} bind:active={probed} label={w(byWeek ? 'chart.weeks' : 'chart')} unknown={w('unknown')} hair={false}>
              <div class="chart" aria-hidden="true" data-activity-chart style:--n={chart.bars.length}>
                {#each chart.bars as bar, i (bar.start)}
                  <div class="col" class:probed={probed === i} data-bar={bar.start}>
                    <div class="half up-half"><span class="abar up" style:block-size="{bar.up * 100}%"></span></div>
                    <div class="half down-half"><span class="abar down" style:block-size="{bar.down * 100}%"></span></div>
                    <span class="tick">{tickOf(bar.start, i, chart.bars.length)}</span>
                  </div>
                {/each}
              </div>
            </DayProbe>
            <ul class="legend" aria-hidden="true">
              <li><span class="key up"></span> {w('chart.up')}</li>
              <li><span class="key down"></span> {w('chart.down')}</li>
            </ul>
          {/if}
        {/if}
      {/if}
    </div>
  </StatsCard>
{/if}

<style>
  .activity {
    display: grid;
    gap: 0.6rem;
    container-type: inline-size;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.75rem;
  }
  .field {
    display: grid;
    gap: 0.15rem;
    font-size: 0.85rem;
  }
  .turn {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .range {
    font-variant-numeric: tabular-nums;
    padding-inline: 0.25rem;
  }
  /* The colours of the buttons are the tokens': a button without them takes the browser's own, which the dark scheme
     of the page does not match. */
  .icon {
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: var(--muted);
    cursor: pointer;
    padding: 0.3rem 0.4rem;
    line-height: 1;
  }
  .icon:hover:not(:disabled) {
    background: var(--surface-2);
    color: var(--text);
  }
  .icon:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .icon svg {
    display: block;
    inline-size: 1rem;
    block-size: 1rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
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
  .note {
    margin: 0;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .problem {
    margin: 0;
    color: var(--bad);
  }
  .empty {
    margin: 0;
    padding: 0.75rem;
    border: 1px dashed var(--line);
    border-radius: 0.4rem;
    color: var(--muted);
  }
  .sub {
    margin: 0.4rem 0 0;
    font-size: 0.9rem;
  }

  .figures {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1.75rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .figures li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.15rem 0.4rem;
  }
  .figure {
    display: inline-flex;
    align-items: baseline;
    gap: 0.4rem;
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: inherit;
    font: inherit;
    cursor: pointer;
    padding: 0 0.2rem;
  }
  .figure:hover {
    background: var(--surface-2);
  }
  .figure .num {
    color: var(--accent);
  }
  .num {
    font-size: 1.4rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .num.words {
    font-size: 1rem;
  }
  .name,
  .aside,
  .direction {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .delta {
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
    border: 1px solid var(--line);
    border-radius: 999px;
    padding: 0 0.4rem;
  }

  .sessions {
    inline-size: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  .sessions th,
  .sessions td {
    text-align: start;
    padding: 0.25rem 0.5rem;
    border-block-end: 1px solid var(--line);
    font-weight: normal;
  }
  .sessions thead th {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .sessions .n {
    text-align: end;
  }
  .more {
    background: none;
    border: 0;
    padding: 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    text-align: start;
  }
  .more:hover {
    text-decoration: underline;
  }
  .caret {
    display: inline-block;
    inline-size: 1.1em;
    color: var(--muted);
  }
  .tasks {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr));
    gap: 0.5rem 1.5rem;
    inline-size: 100%;
    padding-block: 0.25rem 0.5rem;
  }
  .tasks h4 {
    margin: 0 0 0.2rem;
    font-size: 0.85rem;
  }
  .tasks ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.25rem;
  }
  .tasks li {
    overflow-wrap: anywhere;
  }
  .tasks li .linkish {
    text-align: start;
  }
  /* Narrow: a card per session, every value with its name before it. */
  @container (max-width: 34rem) {
    /* the names of the columns stand before every value instead (`data-label`) */
    .sessions thead {
      display: none;
    }
    .sessions,
    .sessions tbody {
      display: block;
    }
    .sessions tr {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.1rem 0.75rem;
      padding: 0.5rem;
      margin-block-end: 0.5rem;
      border: 1px solid var(--line);
      border-radius: 0.4rem;
    }
    .sessions th,
    .sessions td,
    .sessions .n {
      display: flex;
      justify-content: space-between;
      gap: 0.5rem;
      text-align: start;
      padding: 0;
      border: 0;
    }
    .sessions tbody th {
      grid-column: 1 / -1;
      justify-content: flex-start;
      gap: 0;
      font-weight: 600;
    }
    .sessions td::before {
      content: attr(data-label);
      color: var(--muted);
      font-size: 0.85rem;
    }
    /* the tasks hang on the card they belong to */
    .sessions tr.tasks-row {
      display: block;
      margin-block-start: -0.5rem;
      border-block-start: 0;
    }
    .sessions .tasks-row td {
      display: block;
    }
    .sessions .tasks-row td::before {
      content: none;
    }
  }

  .chart {
    display: grid;
    grid-template-columns: repeat(var(--n), minmax(0, 1fr));
    gap: 2px;
    block-size: 9rem;
  }
  .col {
    display: grid;
    grid-template-rows: 1fr 1fr auto;
    min-inline-size: 0;
  }
  .col.probed .half {
    background: var(--surface-2);
  }
  .half {
    display: flex;
    flex-direction: column;
    min-block-size: 0;
  }
  .up-half {
    justify-content: flex-end;
    border-block-end: 1px solid var(--line);
  }
  /* not `.seg`: the statistics colour every `.seg` below them by the field of the bars */
  .abar {
    display: block;
    min-block-size: 0;
    inline-size: 76%;
    max-inline-size: 2.5rem;
    margin-inline: auto;
  }
  .abar.up {
    border-start-start-radius: 3px;
    border-start-end-radius: 3px;
  }
  .abar.down {
    border-end-start-radius: 3px;
    border-end-end-radius: 3px;
  }
  /* The two directions in two colours and, the lower one, a pattern: never colour alone (the legend names them). */
  .up,
  .activity :global(.swatch.up) {
    background: var(--chart-1);
  }
  .down,
  .activity :global(.swatch.down) {
    background: repeating-linear-gradient(135deg, var(--chart-2) 0 3px, transparent 3px 5px), color-mix(in srgb, var(--chart-2) 55%, transparent);
  }
  .tick {
    overflow: hidden;
    text-align: center;
    font-size: 0.75em;
    color: var(--muted);
    white-space: nowrap;
    min-block-size: 1.2em;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    list-style: none;
    margin: 0;
    padding: 0;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .key {
    display: inline-block;
    inline-size: 0.8em;
    block-size: 0.8em;
    border-radius: 2px;
  }
  @media (forced-colors: active) {
    .abar,
    .key {
      background: CanvasText;
    }
    .abar.down,
    .key.down {
      background: repeating-linear-gradient(135deg, CanvasText 0 2px, Canvas 2px 5px);
    }
  }
  @media print {
    .turn .icon,
    .turn .linkish {
      display: none;
    }
  }
</style>
