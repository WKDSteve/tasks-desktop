<script lang="ts">
  // The time travel (concept D1 to D8 in the vault): a player in the timeline "actual" that plays the history of the
  // filter of the list, from the first day of a period to today. The series of the days (made, finished, open) is
  // fetched once per filter and period (`TimeTravelSeries`, D6) and played from memory: a frame changes only where the
  // lanes end, how much of the area "open" shows, the window band and the head, never asks the hub or the engine. The
  // state of the player is a plain value (`lib/timeTravel.ts`); `requestAnimationFrame` moves it while it plays or
  // glides. Nothing starts on its own; with reduced motion there is no smooth mode and no glide, Play takes one step
  // (D7). A change of the filter holds it (D4). The stand is said in words only while it holds (`aria-live`).
  import type { App } from '../lib/app.svelte';
  import { onDestroy, onMount, untrack } from 'svelte';
  import Info from 'appkit-ui/Info.svelte';
  import { parseDate } from '../lib/calendar';
  import { translate, type Key } from '../lib/i18n';
  import {
    SPEEDS,
    WIDTHS,
    createPlayer,
    dateAt,
    first,
    seek,
    setLoop,
    setMode,
    setReduced,
    setSpeed,
    setWidth,
    step,
    tick,
    today,
    toggle,
    windowAt,
    pause,
    NO_STOPS,
    type Mode,
    type Player,
  } from '../lib/timeTravel';
  import { followSeries, standOf } from '../lib/timeTravelData';
  import { areaPaths, laneAt, lanesOf, monthsIn, mostOpen, openAt } from '../lib/timeTravelDraw';
  import { effectOf, milestonesOf, openStand, within, type Milestone } from '../lib/timeTravelEffects';
  import { TimeTravelSeries } from '../lib/timeTravelSeries.svelte';
  import type { ActualBar } from '../lib/timelineActual';
  import type { History, HistoryEvent } from '../lib/contract';
  import { markHidden } from '../lib/text';

  let { app, bars }: { app: App; bars: readonly ActualBar[] } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  /** The periods offered, in days up to today (the timeline "actual" reads the finished tasks of a year). */
  const PERIODS = [30, 120, 365] as const;
  const MODES: readonly Mode[] = ['smooth', 'steps'];

  // One series for the life of the view (its `app` never changes); made in a closure that reads the prop.
  const series = ((): TimeTravelSeries => new TimeTravelSeries(app))();
  /** The width of the stage in px (the picture is drawn to it). */
  let stageWidth = $state(0);
  let days = $state<number>(120);
  let player = $state.raw<Player>(createPlayer({ span: 0 }));

  const vault = $derived(app.snapshot?.vault?.id ?? null);
  /** What was made and finished: a Backlog changed, or other tasks are open. A change of a task that stays open moves neither. */
  const taskStand = $derived(`${app.finishedTick}|${(app.snapshot?.tasks ?? []).map((x) => x.id).toSorted().join(' ')}`);
  /** How long that must be quiet before the days are read again, in ms: a run of changes is one question. */
  const QUIET_MS = 400;

  // The series of the filter's areas, the period and the vault: asked once (the series asks nothing for the same again).
  $effect(() => {
    void vault;
    const areas = app.matchAreas.join('|');
    const until = app.today;
    const d = days;
    void areas;
    untrack(() => void series.load(d, until, taskStand));
  });
  // Something was made or finished while the view is open: the same days again, behind the player's back.
  $effect(() => {
    const now = taskStand;
    const timer = setTimeout(() => void series.load(days, app.today, now), QUIET_MS);
    return () => clearTimeout(timer);
  });
  // A new series: the player holds and takes its span; the very first one starts at its end (today).
  $effect(() => {
    void series.generation;
    untrack(() => {
      const s = series.series;
      if (!s) return;
      const span = Math.max(0, s.days.length - 1);
      act(player.span === 0 ? createPlayer({ span, speed: player.speed, width: player.width, mode: player.mode, loop: player.loop, reduced: player.reduced }) : followSeries(player, s));
    });
  });
  // What a special filter adds (`timeTravelEffects.ts`; so far the milestones of a project): the events of the days of
  // the series, asked only when the filter plays an animation and the engine says them.
  const chosen = $derived(app.can('history_events') ? effectOf(app.filter) : null);
  /** The vault and the days the events are of: those of another vault or period are never drawn. */
  const scope = $derived(series.series ? JSON.stringify([vault, series.series.since, series.series.until]) : null);
  // Asked again when something may have been finished or opened again: a Backlog changed (`finishedTick`), or the open
  // plans, stages and projects are others. Not on every change of a task: that moves neither.
  const eventsStand = $derived(chosen === null ? '' : `${app.finishedTick}|${openStand(app.snapshot)}`);
  let events = $state.raw<{ scope: string; stand: string; doc: History } | null>(null);
  let eventsFailed = $state(false);
  $effect(() => {
    const asked = { scope, stand: eventsStand };
    if (chosen === null || asked.scope === null) return;
    const held = untrack(() => events);
    if (held?.scope === asked.scope && held.stand === asked.stand) return;
    const [, since, until] = JSON.parse(asked.scope) as [string | null, string, string];
    const of = { scope: asked.scope, stand: asked.stand };
    const abort = new AbortController();
    eventsFailed = false;
    app.history({ since, until }, abort.signal).then(
      (doc) => {
        if (!abort.signal.aborted) events = { ...of, doc };
      },
      () => {
        if (!abort.signal.aborted) eventsFailed = true;
      },
    );
    return () => abort.abort();
  });
  // While a new answer is on its way those of the same vault and period stay: nothing flickers, the playing goes on.
  const milestones = $derived.by((): Milestone[] => {
    const s = series.series;
    return s && events?.scope === scope ? milestonesOf(events.doc, chosen, s.since, s.until) : [];
  });
  const stops = $derived(chosen && milestones.length > 0 ? { at: milestones.map((m) => m.pos), ms: chosen.effect.holdMs } : NO_STOPS);

  // The filter of the list holds the playing (D4): what is shown changes under the head.
  const filterKey = $derived(JSON.stringify(app.filter));
  $effect(() => {
    void filterKey;
    untrack(() => {
      if (player.playing || player.glide) act(pause(player));
    });
  });

  // ── the frames ────────────────────────────────────────────────────────────────────────────────────────────────
  let raf = 0;
  let last: number | null = null;
  function frame(ts: number): void {
    const dt = last === null ? 0 : ts - last;
    last = ts;
    player = tick(player, dt, stops);
    draw();
    if (player.playing || player.glide) raf = requestAnimationFrame(frame);
    else {
      raf = 0;
      last = null;
    }
  }
  /** Take a new state of the player, and run the frames while it plays or glides. */
  function act(next: Player): void {
    player = next;
    if (raf === 0 && (next.playing || next.glide) && typeof requestAnimationFrame === 'function') {
      last = null;
      raf = requestAnimationFrame(frame);
    }
    draw();
  }

  let media: MediaQueryList | null = null;
  let scheme: MediaQueryList | null = null;
  const onMotion = (): void => act(setReduced(player, media?.matches ?? false));
  const onScheme = (): void => {
    colors = null;
    draw();
  };
  onMount(() => {
    media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (media) {
      act(setReduced(player, media.matches));
      media.addEventListener('change', onMotion);
    }
    scheme = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    scheme?.addEventListener('change', onScheme);
  });
  onDestroy(() => {
    if (raf !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    raf = 0;
    media?.removeEventListener('change', onMotion);
    scheme?.removeEventListener('change', onScheme);
    series.stop();
  });

  // ── what is shown ─────────────────────────────────────────────────────────────────────────────────────────────
  const shown = $derived(series.series);
  const span = $derived(player.span);
  const pos = $derived(player.pos);
  const windowDays = $derived(windowAt(pos, player.width));
  const stand = $derived(shown ? standOf(shown, windowDays.from, windowDays.to) : null);
  const open = $derived(shown ? openAt(shown, pos) : null);
  const paths = $derived(shown ? areaPaths(shown) : { line: '', area: '' });
  const most = $derived(shown ? mostOpen(shown) : 0);
  const lanes = $derived(shown ? lanesOf(bars, shown.since, shown.until) : []);
  const months = $derived(shown ? monthsIn(shown.since, span) : []);
  const pct = (p: number): string => `${span > 0 ? (p / span) * 100 : 100}%`;
  /** Where a day lies on the stage, in px: the head and the window move by `translate` (on the compositor). */
  const px = (p: number): number => (span > 0 ? (p / span) * stageWidth : stageWidth);
  const day = $derived(shown ? dateAt(shown.since, pos) : app.today);
  const longFormat = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
  const shortFormat = $derived(new Intl.DateTimeFormat(app.lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }));
  const monthFormat = $derived(new Intl.DateTimeFormat(app.lang, { month: 'short', timeZone: 'UTC' }));
  const speedFormat = $derived(new Intl.NumberFormat(app.lang, { maximumFractionDigits: 1 }));
  const longDay = $derived(longFormat.format(parseDate(day) ?? new Date()));
  const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));
  // Said only while the player holds: a screen reader would talk without end while it plays (D7).
  const quiet = $derived(!player.playing && !player.glide);
  /** The milestones told of: the one the player stays at while it plays, those of the window while it holds. */
  const reached = $derived(
    player.playing ? (player.stay > 0 ? within(milestones, pos, pos) : []) : quiet ? within(milestones, windowDays.from, windowDays.to) : [],
  );
  /** A plan or project by its title; a finished one is in no list of the page, so its name is read off its id. */
  function titleOf(id: string): string {
    const known = app.snapshot?.plans.find((p) => p.id === id) ?? app.snapshot?.projects?.find((p) => p.id === id);
    return markHidden(known?.title ?? id.slice(id.indexOf('/') + 1).replaceAll('-', ' '));
  }
  const eventText = (e: HistoryEvent): string => t(`timetravel.event.${e.kind}`, { title: titleOf(e.id), phase: markHidden(e.phase ?? '') });
  const reachedText = $derived(
    reached.map((m) => t('timetravel.milestone', { day: shortFormat.format(parseDate(dateAt(shown?.since ?? app.today, m.pos)) ?? new Date()), what: m.events.map(eventText).join('; ') })),
  );
  const said = $derived(
    stand
      ? t('timetravel.said', {
          day: longDay,
          open: open === null ? '?' : Math.round(open),
          created: stand.created,
          finished: stand.finished,
        })
      : '',
  );

  // ── the lanes, drawn on a canvas (a few thousand thin bars per frame) ───────────────────────────────────────────
  let canvas = $state<HTMLCanvasElement | null>(null);
  const laneBox = $derived(Math.max(40, Math.min(240, lanes.length * 4)));
  type Colors = Record<'open' | 'fresh' | 'done', string>;
  let colors: Colors | null = null;
  function colorsOf(c: HTMLCanvasElement): Colors {
    const style = getComputedStyle(c);
    return {
      open: style.getPropertyValue('--accent').trim(),
      fresh: style.getPropertyValue('--ok').trim(),
      done: style.getPropertyValue('--muted').trim(),
    };
  }
  function draw(): void {
    const c = canvas;
    if (!c || typeof c.getContext !== 'function') return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const ratio = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(stageWidth));
    const h = laneBox;
    if (c.width !== Math.round(w * ratio) || c.height !== Math.round(h * ratio)) {
      c.width = Math.round(w * ratio);
      c.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // The colours of the tokens, read once per theme: a style read in every frame costs a big page a frame or two.
    colors ??= colorsOf(c);
    const n = lanes.length;
    if (n === 0 || span === 0) return;
    const row = h / n;
    const thick = Math.max(1, Math.min(4, row - 1));
    const x = (d: number): number => (d / span) * w;
    for (let i = 0; i < n; i += 1) {
      const look = laneAt(lanes[i]!, player.pos, player.width);
      if (!look) continue;
      ctx.globalAlpha = look.kind === 'done' ? look.alpha * 0.5 : look.alpha;
      ctx.fillStyle = colors![look.kind];
      ctx.fillRect(x(look.x0), i * row + (row - thick) / 2, Math.max(1, x(look.x1) - x(look.x0)), thick);
    }
    ctx.globalAlpha = 1;
  }
  // Drawn again when what it draws or its size changes; while it plays, every frame draws.
  $effect(() => {
    void lanes;
    void stageWidth;
    void laneBox;
    void app.theme;
    untrack(() => {
      colors = null;
      draw();
    });
  });

  // ── the keys: Space plays or holds, the arrows step, Home and End go to the first day and today ─────────────────
  function onKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const el = event.target as HTMLElement;
    const field = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
    const range = el instanceof HTMLInputElement && el.type === 'range';
    if (event.key === ' ') {
      // a button or a field does its own (a button clicks itself), the scrubber and the rest play or hold
      if (el instanceof HTMLButtonElement || (field && !range)) return;
      event.preventDefault();
      act(toggle(player));
      return;
    }
    if (field) return; // the arrows of a field (the scrubber too) are the field's
    const next =
      event.key === 'ArrowLeft'
        ? step(player, -1)
        : event.key === 'ArrowRight'
          ? step(player, 1)
          : event.key === 'Home'
            ? first(player)
            : event.key === 'End'
              ? today(player)
              : null;
    if (next === null) return;
    event.preventDefault();
    act(next);
  }
</script>

{#if series.available}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section class="travel" aria-labelledby="timetravel-title" onkeydown={onKey} data-timetravel>
    <h3 id="timetravel-title">
      {t('timetravel.title')}
      <Info hint={t('timetravel.help')} label={t('hint.about', { what: t('timetravel.title') })} />
    </h3>
    <div class="controls">
      <div class="transport">
        <button type="button" aria-label={t('timetravel.back')} data-hint={t('hint.timetravel.back')} onclick={() => act(step(player, -1))} data-timetravel-back>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3h2v10H3zM14 3v10L6 8z" /></svg>
        </button>
        <!-- its label says Play or Hold: no aria-pressed beside it (a screen reader would say a pressed "Play") -->
        <button
          type="button"
          class="primary"
          data-playing={player.playing}
          data-hint={t(player.reduced ? 'hint.timetravel.play_reduced' : 'hint.timetravel.play')}
          onclick={() => act(toggle(player))}
          data-timetravel-play
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            {#if player.playing}<path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" />{:else}<path d="M4 2.5v11L13.5 8z" />{/if}
          </svg>
          <span>{t(player.playing ? 'timetravel.hold' : 'timetravel.play')}</span>
        </button>
        <button type="button" aria-label={t('timetravel.forward')} data-hint={t('hint.timetravel.forward')} onclick={() => act(step(player, 1))} data-timetravel-forward>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11 3h2v10h-2zM2 3v10l8-5z" /></svg>
        </button>
        <button type="button" data-hint={t('hint.timetravel.today')} onclick={() => act(today(player))} data-timetravel-today>{t('timeline.today')}</button>
      </div>
      <fieldset class="seg" data-hint={t('hint.timetravel.mode')}>
        <legend class="sr">{t('timetravel.mode')}</legend>
        {#each MODES as m (m)}
          <label>
            <input
              type="radio"
              name="timetravel-mode"
              value={m}
              checked={player.mode === m}
              disabled={m === 'smooth' && player.reduced}
              onchange={() => act(setMode(player, m))}
              data-timetravel-mode={m}
            />
            <span>{t(`timetravel.mode.${m}` as Key)}</span>
          </label>
        {/each}
      </fieldset>
      <label data-hint={t('hint.timetravel.speed')}>
        <span>{t('timetravel.speed')}</span>
        <select value={String(player.speed)} onchange={(e) => act(setSpeed(player, Number(e.currentTarget.value)))} data-timetravel-speed>
          {#each SPEEDS as s (s)}<option value={String(s)}>{speedFormat.format(s)}×</option>{/each}
        </select>
      </label>
      <label data-hint={t('hint.timetravel.window')}>
        <span>{t('timetravel.window')}</span>
        <select value={String(player.width)} onchange={(e) => act(setWidth(player, Number(e.currentTarget.value)))} data-timetravel-window>
          {#each Object.entries(WIDTHS) as [name, width] (name)}<option value={String(width)}>{t(`timetravel.window.${name}` as Key)}</option>{/each}
        </select>
      </label>
      <label data-hint={t('hint.timetravel.period')}>
        <span>{t('timetravel.period')}</span>
        <select value={String(days)} onchange={(e) => (days = Number(e.currentTarget.value))} data-timetravel-period>
          {#each PERIODS as d (d)}<option value={String(d)}>{t('timetravel.period.days', { n: d })}</option>{/each}
        </select>
      </label>
      <label class="check" data-hint={t('hint.timetravel.loop')}>
        <input type="checkbox" checked={player.loop} onchange={(e) => act(setLoop(player, e.currentTarget.checked))} data-timetravel-loop />
        <span>{t('timetravel.loop')}</span>
      </label>
    </div>

    {#if series.state === 'failed'}
      <p class="note" role="alert" data-timetravel-failed>{t('timetravel.failed', { why: series.problem })}</p>
    {:else if !shown}
      <p class="note">{t('taskcal.loading')}</p>
    {:else}
      <div class="status">
        <p class="date" data-timetravel-date={day}>{longDay}</p>
        <input
          type="range"
          min="0"
          max={span}
          step="1"
          value={Math.round(pos)}
          aria-label={t('timetravel.scrubber')}
          aria-valuetext={longDay}
          data-hint={t('hint.timetravel.scrubber')}
          oninput={(e) => act(seek(player, Number(e.currentTarget.value)))}
          data-timetravel-scrubber
        />
      </div>
      <dl class="kpis">
        {#if open !== null}
          <div class="kpi open"><dt>{t('timetravel.open')}</dt><dd data-timetravel-open>{Math.round(open)}</dd></div>
        {/if}
        <div class="kpi made"><dt>{t('timetravel.created')}</dt><dd data-timetravel-created>{stand?.created ?? 0}</dd></div>
        <div class="kpi fin"><dt>{t('timetravel.finished')}</dt><dd data-timetravel-finished>{stand?.finished ?? 0}</dd></div>
        <div class="kpi bal"><dt>{t('timetravel.balance')}</dt><dd data-timetravel-balance>{signed(stand?.balance ?? 0)}</dd></div>
      </dl>
      <p class="sr" aria-live="polite" data-timetravel-said>{[...(quiet ? [said] : []), ...reachedText].join(' ')}</p>
      {#if chosen}
        <!-- Room of its own from the start: the picture below does not jump when a milestone comes. Read out by the line above. -->
        <div class="milestones" aria-hidden="true" data-timetravel-milestones={milestones.length}>
          {#each reachedText as text (text)}<p data-timetravel-reached><span class="gem" aria-hidden="true"></span>{text}</p>{/each}
        </div>
        {#if eventsFailed && events?.scope !== scope}<p class="note" role="status" data-timetravel-events-failed>{t('timetravel.events_failed')}</p>{/if}
      {/if}
      {#if shown.whole}<p class="note">{t('timetravel.whole')}</p>{/if}

      <div class="stage" bind:clientWidth={stageWidth} aria-hidden="true">
        {#if paths.line !== ''}
          <span class="yl top">{most}</span>
          <svg class="area" viewBox="0 0 1000 100" preserveAspectRatio="none">
            <defs><clipPath id="timetravel-clip"><rect x="0" y="-5" width={span > 0 ? (pos / span) * 1000 : 1000} height="110" /></clipPath></defs>
            <path class="ghost" d={paths.line} />
            <g clip-path="url(#timetravel-clip)"><path class="fill" d={paths.area} /><path class="ln" d={paths.line} /></g>
          </svg>
        {/if}
        {#each milestones as m (m.pos)}
          <span
            class="gem on-axis"
            class:past={m.pos <= pos}
            class:now={reached.includes(m)}
            style:left={pct(m.pos)}
            style:--grow={chosen?.effect.grow}
            data-timetravel-gem={m.pos}
          ></span>
        {/each}
        <canvas bind:this={canvas} class="lanes" style:height="{laneBox}px" data-timetravel-lanes={lanes.length}></canvas>
        <div class="axis">
          {#each months as m (m.day)}<span class="m" style:left={pct(m.pos)}>{monthFormat.format(parseDate(m.day) ?? new Date())}</span>{/each}
        </div>
        <div class="window" style:translate="{px(windowDays.from)}px 0" style:width="{px(windowDays.to - windowDays.from + 1)}px"></div>
        <div class="head" style:translate="{px(pos)}px 0" data-timetravel-head><span class="bubble">{shortFormat.format(parseDate(day) ?? new Date())}</span></div>
      </div>
    {/if}
  </section>
{/if}

<style>
  .travel {
    display: grid;
    gap: 0.6rem;
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 0.6rem 0.8rem 0.8rem;
    background: var(--surface);
  }
  h3 {
    margin: 0;
    font-size: 1em;
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
  }
  .transport {
    display: flex;
    gap: 0.35rem;
    align-items: center;
  }
  button {
    font: inherit;
    color: var(--text);
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.3rem 0.6rem;
    min-height: 2rem;
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    cursor: pointer;
  }
  button.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
    min-width: 7rem;
    justify-content: center;
  }
  button svg {
    width: 1rem;
    height: 1rem;
    fill: currentColor;
  }
  label {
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
  .seg {
    display: inline-flex;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    overflow: hidden;
    margin: 0;
    padding: 0;
  }
  .seg label {
    position: relative;
    cursor: pointer;
    gap: 0;
  }
  .seg input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .seg span {
    display: block;
    padding: 0.3rem 0.7rem;
    color: var(--text);
  }
  .seg input:checked + span {
    background: var(--surface-2);
    font-weight: 600;
    box-shadow: inset 0 -2px 0 var(--accent);
  }
  .seg input:disabled + span {
    color: var(--muted);
    cursor: not-allowed;
  }
  .seg input:focus-visible + span {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .status {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 1rem;
    align-items: center;
  }
  .date {
    margin: 0;
    font-size: 1.2em;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    min-width: 16ch;
  }
  input[type='range'] {
    width: 100%;
    @supports (accent-color: red) {
      accent-color: var(--accent);
    }
  }
  .kpis {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.5rem;
    margin: 0;
  }
  .kpi {
    border: 1px solid var(--line);
    border-inline-start: 3px solid var(--kc, var(--line));
    border-radius: 6px;
    padding: 0.4rem 0.6rem;
    display: flex;
    flex-direction: column-reverse;
  }
  .kpi dd {
    margin: 0;
    font-size: 1.35em;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .kpi dt {
    color: var(--muted);
    font-size: 0.85em;
  }
  .kpi.open {
    --kc: var(--accent);
  }
  .kpi.made {
    --kc: var(--ok);
  }
  .kpi.fin {
    --kc: var(--muted);
  }
  .stage {
    position: relative;
    margin: 1.6rem 0 0 2rem;
  }
  .area {
    display: block;
    width: 100%;
    height: 4.5rem;
    overflow: visible;
  }
  .area .fill {
    fill: var(--accent);
    opacity: 0.16;
  }
  .area .ln {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }
  .area .ghost {
    fill: none;
    stroke: var(--line);
    stroke-width: 1.5;
    stroke-dasharray: 3 3;
    vector-effect: non-scaling-stroke;
  }
  .yl {
    position: absolute;
    left: -2rem;
    width: 1.7rem;
    text-align: end;
    font-size: 0.75em;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .yl.top {
    top: 0;
  }
  .lanes {
    display: block;
    width: 100%;
    margin-top: 0.4rem;
    border-top: 1px solid var(--line);
  }
  .axis {
    position: relative;
    height: 1.5rem;
    border-top: 1px solid var(--line);
    font-size: 0.75em;
    color: var(--muted);
  }
  .axis .m {
    position: absolute;
    top: 0.25rem;
    transform: translateX(-50%);
    white-space: nowrap;
  }
  .window {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 1.5rem;
    background: var(--accent);
    opacity: 0.1;
    pointer-events: none;
    border-radius: 4px;
  }
  .head {
    position: absolute;
    left: 0;
    top: -0.4rem;
    bottom: 1.5rem;
    width: 0;
    border-inline-start: 2px solid var(--text);
    pointer-events: none;
  }
  .bubble {
    position: absolute;
    bottom: 100%;
    transform: translate(-50%, -4px);
    background: var(--text);
    color: var(--surface);
    font-size: 0.75em;
    font-weight: 600;
    padding: 0.1rem 0.4rem;
    border-radius: 6px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .note {
    color: var(--muted);
    margin: 0;
  }
  .milestones {
    min-height: 1.8rem;
  }
  .milestones p {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    padding: 0.15rem 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  /* A milestone: a diamond, hollow while it lies ahead of the head, filled once it is reached. */
  .gem {
    flex: none;
    box-sizing: border-box;
    width: 0.7rem;
    height: 0.7rem;
    rotate: 45deg;
    border: 2px solid var(--ok);
    background: var(--ok);
  }
  .gem.on-axis {
    position: absolute;
    top: 4.5rem;
    margin: -0.35rem 0 0 -0.35rem;
    z-index: 1;
    background: var(--surface);
  }
  .gem.on-axis.past {
    background: var(--ok);
  }
  .gem.on-axis.now {
    scale: var(--grow);
    outline: 2px solid var(--text);
    outline-offset: 1px;
  }
  /* It grows once and stays: nothing blinks. Without motion it is large at once. */
  @media (prefers-reduced-motion: no-preference) {
    .gem.on-axis {
      transition: scale 250ms ease-out;
    }
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (max-width: 40rem) {
    .kpis {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .status {
      grid-template-columns: 1fr;
    }
  }
</style>
