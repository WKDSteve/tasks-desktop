<script lang="ts">
  // How the chosen plan grew: its tasks and the finished ones day by day, as two step lines on one axis, named at their
  // ends (`tasks.plan_history`, capability `plan_history`; rule WEB-13). The engine reads the git history of the vault
  // for it, which takes seconds: asked for the one plan shown, a moment after it was chosen, and again only when its
  // tasks change. Drawn in the real width of the card, so the words keep their size on a phone. Nothing moves: a line
  // that wanders to its new place shows numbers that never were.
  import type { App } from '../lib/app.svelte';
  import type { PlanHistory } from '../lib/contract';
  import { ApiError } from '../lib/api';
  import { formatNumber } from '../lib/i18n';
  import Info from 'appkit-ui/Info.svelte';
  import type { ProbePoint } from '../lib/dayProbe';
  import { daysOf, endOf, heightOf, historyKey, linesOf, spread } from '../lib/planHistory';
  import { planHistoryText, type PlanHistoryKey } from '../lib/planHistoryTexts';
  import DayProbe from './DayProbe.svelte';

  let { app, id }: { app: App; id: string } = $props();
  const w = (key: PlanHistoryKey, params: Record<string, string | number> = {}) => planHistoryText(app.lang, key, params);
  const n = (value: number): string => formatNumber(app.lang, value);

  /** A plan passed by on the way to another one is not worth a read of the git history. */
  const WAIT_MS = 300;

  const can = $derived(app.can('plan_history') && id !== '' && app.phase === 'ready');
  const key = $derived(historyKey(id, app.tasks, app.today));
  let answer = $state.raw<PlanHistory | null>(null);
  let failed = $state(false);
  let again = $state(0);
  // The answer for another plan is never drawn under this one; that of an older state of this plan stays until the new one.
  const doc = $derived(answer?.id === id ? answer : null);

  $effect(() => {
    void key;
    void again;
    if (!can) return;
    const plan = id;
    const abort = new AbortController();
    failed = false;
    const timer = setTimeout(() => {
      app
        .planHistory(plan, abort.signal)
        .then((read) => {
          if (!abort.signal.aborted) answer = read;
        })
        .catch((error: unknown) => {
          if (abort.signal.aborted) return;
          // a plan that is gone has no history: the next snapshot takes the card away
          if (error instanceof ApiError && error.code === 'not_found') answer = null;
          failed = true;
        });
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  });

  // The frame, in pixels of the page (the drawing is as wide as the card).
  const HEIGHT = 190;
  const TOP = 10;
  const BOTTOM = 26;
  const PLOT = HEIGHT - TOP - BOTTOM;
  const LINE = 16;
  /** The room a word of the drawing takes, by its letters: the names at the ends differ by language and number. */
  const LETTER = 7.2;
  let measured = $state(0);
  const width = $derived(measured > 0 ? measured : 640);

  const end = $derived(doc ? endOf(doc) : { total: 0, done: 0, open: 0 });
  const names = $derived.by(() => {
    const row = (what: 'total' | 'open' | 'done', y: number) => ({ what, text: `${w(what)} ${n(end[what])}`, y });
    const max = lines?.max ?? 1;
    const top = heightOf(end.total, max, PLOT);
    const low = heightOf(end.done, max, PLOT);
    const rows = [row('total', top), ...(end.open > 0 ? [row('open', (top + low) / 2)] : []), row('done', low)];
    const ys = spread(rows.map((r) => r.y), LINE, PLOT);
    return rows.map((r, i) => ({ ...r, y: ys[i] ?? r.y }));
  });
  const left = $derived(12 + LETTER * n(doc ? Math.max(1, ...doc.points.map((p) => p.total)) : 1).length);
  const right = $derived(18 + LETTER * Math.max(...(['total', 'open', 'done'] as const).map((what) => `${w(what)} ${n(end[what])}`.length)));
  const plotWidth = $derived(Math.max(60, width - left - right));
  const lines = $derived(doc ? linesOf(doc.points, plotWidth, PLOT) : null);

  const days = $derived(doc ? daysOf(doc.points) : []);
  let probed = $state<number | null>(null);
  const shown = $derived(probed === null ? null : (days[probed] ?? null));
  const locale = $derived(app.lang === 'de' ? 'de-DE' : 'en-GB');
  const longDay = $derived(new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const shortDay = $derived(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const dayOf = (format: Intl.DateTimeFormat, day: string): string => format.format(new Date(`${day}T12:00:00Z`));
  const points = $derived(
    days.map(
      (day): ProbePoint => ({
        key: day.day,
        at: day.at,
        head: dayOf(longDay, day.day),
        total: n(day.total),
        totalName: w('total'),
        lines: [
          { name: w('done'), value: n(day.done), swatch: 'plan-done' },
          { name: w('open'), value: n(day.total - day.done) },
        ],
      }),
    ),
  );
  const first = $derived(doc?.points[0]?.day ?? '');
  const last = $derived(doc?.points.at(-1)?.day ?? '');
</script>

{#if can}
  <section class="card" aria-labelledby="plan-history-title" data-plan-history={doc?.id ?? ''}>
    <div class="headline">
      <h2 class="eyebrow" id="plan-history-title">{w('title')}</h2>
      <Info hint={w('hint')} label={w('about')} />
    </div>
    {#if failed}
      <p class="muted" role="status" data-plan-history-failed>
        {w('failed')}
        <button type="button" class="retry" onclick={() => (again += 1)}>{w('retry')}</button>
      </p>
    {/if}
    {#if !doc}
      {#if !failed}<p class="muted wait" role="status">{w('loading')}</p>{/if}
    {:else if end.total === 0}
      <p class="muted" data-plan-history-none>{w('none')}</p>
    {:else if lines}
      <div class="plot" bind:clientWidth={measured}>
        <DayProbe {points} bind:active={probed} label={w('probe')} unknown="" inset={{ start: left / width, end: right / width }} hair={false}>
          <svg
            width={width}
            height={HEIGHT}
            viewBox={`0 0 ${width} ${HEIGHT}`}
            role="img"
            aria-label={w('chart', { since: dayOf(shortDay, first), until: dayOf(shortDay, last), total: n(end.total), done: n(end.done), open: n(end.open) })}
          >
            <g transform={`translate(${left} ${TOP})`}>
              {#each lines.ticks as tick (tick.value)}
                <line class="grid" x1="0" x2={plotWidth} y1={tick.y} y2={tick.y} />
                <text class="axis" x="-6" y={tick.y} text-anchor="end" dominant-baseline="middle">{n(tick.value)}</text>
              {/each}
              <path class="total" data-line="total" d={lines.total} />
              <path class="done" data-line="done" d={lines.done} />
              {#if end.open > 0}
                <line class="gap" x1={plotWidth + 5} x2={plotWidth + 5} y1={heightOf(end.total, lines.max, PLOT)} y2={heightOf(end.done, lines.max, PLOT)} />
              {/if}
              {#each names as name (name.what)}
                <text class="name {name.what}-name" data-name={name.what} x={plotWidth + 11} y={name.y} dominant-baseline="middle">{name.text}</text>
              {/each}
              {#if shown}
                <line class="probe" x1={shown.at * plotWidth} x2={shown.at * plotWidth} y1="0" y2={PLOT} />
                <circle class="dot total-dot" cx={shown.at * plotWidth} cy={heightOf(shown.total, lines.max, PLOT)} r="4" />
                <circle class="dot" cx={shown.at * plotWidth} cy={heightOf(shown.done, lines.max, PLOT)} r="4" />
              {/if}
              <text class="axis" x="0" y={PLOT + 19}>{dayOf(shortDay, first)}</text>
              {#if last !== first}<text class="axis" x={plotWidth} y={PLOT + 19} text-anchor="end">{dayOf(shortDay, last)}</text>{/if}
            </g>
          </svg>
        </DayProbe>
      </div>
      <p class="muted" data-basis={doc.basis}>{w(`basis.${doc.basis}`)}</p>
      {#if doc.undated > 0}<p class="muted" data-undated>{w('undated', { n: n(doc.undated) })}</p>{/if}
      {#if doc.incomplete.length > 0}<p class="muted" data-incomplete>{w('incomplete', { n: n(doc.incomplete.length) })}</p>{/if}
      <details>
        <summary>{w('numbers')}</summary>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (a box that scrolls is reached with the keys) -->
        <div class="numbers" role="region" aria-label={w('numbers')} tabindex="0">
          <table>
            <caption>{w('caption')}</caption>
            <thead>
              <tr>
                <th scope="col">{w('day')}</th>
                <th scope="col">{w('total')}</th>
                <th scope="col">{w('done')}</th>
                <th scope="col">{w('open')}</th>
              </tr>
            </thead>
            <tbody>
              {#each doc.points as point (point.day)}
                <tr>
                  <th scope="row">{dayOf(shortDay, point.day)}</th>
                  <td>{n(point.total)}</td>
                  <td>{n(point.done)}</td>
                  <td>{n(point.total - point.done)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </details>
    {/if}
  </section>
{/if}

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.9rem 1rem;
    /* the drawing takes its width from the card, never the other way round */
    min-inline-size: 0;
  }
  .headline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin: 0 0 0.5rem;
  }
  .eyebrow {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    margin: 0;
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0.25rem 0;
  }
  /* The room of the drawing is kept while it is read: what stands below does not jump. */
  .wait {
    min-block-size: 190px;
  }
  .plot {
    min-inline-size: 0;
  }
  svg {
    display: block;
    max-inline-size: 100%;
  }
  .grid {
    stroke: var(--line);
    stroke-width: 1;
  }
  text {
    font-size: 12px;
    fill: var(--muted);
  }
  .name {
    fill: var(--text);
  }
  .open-name {
    fill: var(--muted);
  }
  .total,
  .done {
    fill: none;
    stroke-width: 2;
    stroke-linejoin: round;
  }
  .total {
    stroke: var(--text);
    stroke-dasharray: 5 4;
  }
  .done {
    stroke: var(--accent);
  }
  .gap,
  .probe {
    stroke: var(--muted);
    stroke-width: 1;
  }
  .dot {
    fill: var(--accent);
    stroke: var(--surface);
    stroke-width: 1.5;
  }
  .total-dot {
    fill: var(--text);
  }
  .card :global(.swatch.plan-done) {
    background: var(--accent);
  }
  .retry {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }
  .retry:hover {
    border-color: var(--accent);
  }
  summary {
    cursor: pointer;
    font-size: 0.85rem;
    color: var(--accent);
    inline-size: fit-content;
  }
  .numbers {
    overflow: auto;
    max-block-size: 20rem;
  }
  table {
    border-collapse: separate;
    border-spacing: 0;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }
  caption {
    text-align: start;
    color: var(--muted);
    padding-block: 0.3rem;
  }
  thead th {
    position: sticky;
    inset-block-start: 0;
    background: var(--surface);
  }
  th,
  td {
    padding: 0.2rem 0.75rem 0.2rem 0;
    text-align: end;
    border-block-end: 1px solid var(--line);
    font-weight: normal;
  }
  thead th {
    font-weight: 600;
  }
  th:first-child {
    text-align: start;
  }
  @media (pointer: coarse) {
    summary,
    .retry {
      min-block-size: 2.75rem;
      align-content: center;
    }
  }
</style>
