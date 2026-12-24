<script lang="ts">
  // Bars of recorded time, stacked by the type of the entries in the colour of its category (as the hour grid): the
  // drawing is a picture only, the same figures are a table a screen reader always has and "As table" shows instead.
  import type { App } from '../lib/app.svelte';
  import type { Key } from '../lib/i18n';
  import { hoursText } from '../lib/timeEntries';
  import { categoryLabel, colourClass, infoOf, typeWords } from '../lib/timeTypes';
  import { minutesIn, typesIn, type TimeBar } from '../lib/worktimeFigures';
  import { worktimeFigureTexts as texts, type WorktimeFigureKey } from '../lib/worktimeFigureTexts';

  let {
    app,
    id,
    caption,
    bars,
  }: {
    app: App;
    /** Unique on the page: names the table and the switch. */
    id: string;
    caption: string;
    bars: readonly TimeBar[];
  } = $props();
  const t = (key: WorktimeFigureKey | Key, params: Record<string, string | number> = {}) => texts.t(app.lang, key, params);

  let asTable = $state(false);
  const top = $derived(Math.max(1, ...bars.map(minutesIn)));
  const columns = $derived(
    typesIn(
      bars,
      app.timeBook.types.map((x) => x.name),
    ),
  );
  const withWork = $derived(bars.some((b) => b.work !== undefined));
  const withNote = $derived(bars.some((b) => b.note));
  const showNumbers = $derived(bars.length <= 14);
  const typeName = (type: string, reason?: string): string => {
    const name = typeWords(app.timeBook, type, app.lang, t('time.type.unknown'));
    return reason ? `${name} (${t(`time.reason.${reason}` as Key)})` : name;
  };
  /** The categories drawn, each once with its colour (a type outside every category by itself): two can share a colour. */
  const legend = $derived([
    ...new Map(
      columns
        .filter((c) => bars.some((b) => b.by_type.some((x) => x.type === c.type && x.minutes > 0)))
        .map((c) => {
          const category = infoOf(app.timeBook, c.type)?.category;
          const name = (category === undefined ? null : categoryLabel(app.timeBook, category, app.lang)) ?? typeName(c.type);
          return [category ?? `type ${c.type}`, { colour: colourClass(app.timeBook, c.type), name }] as const;
        }),
    ),
  ]);
  /** What a type has in a row: its hours, its whole days, or a dash. */
  function cell(bar: TimeBar, type: string, reason?: string): string {
    const x = bar.by_type.find((s) => s.type === type && s.reason === reason);
    const parts = [...(x && x.minutes > 0 ? [hoursText(x.minutes)] : []), ...(x && x.days > 0 ? [t('figures.days_n', { n: x.days })] : [])];
    return parts.length > 0 ? parts.join(' + ') : '–';
  }
</script>

<div class="card" data-time-bars={id}>
  <div class="head">
    <h4 id="{id}-caption">{caption}</h4>
    <button type="button" aria-pressed={asTable} aria-controls="{id}-table" data-hint={t('figures.table.hint')} onclick={() => (asTable = !asTable)}>{t('figures.as_table')}</button>
  </div>
  {#if !asTable}
    <div class="cols" aria-hidden="true" style:--n={bars.length} class:dense={bars.length > 31}>
      {#each bars as bar (bar.key)}
        <div class="col" title={t('figures.bar', { name: bar.name, hours: hoursText(minutesIn(bar)) })}>
          <span class="num">{showNumbers && minutesIn(bar) > 0 ? hoursText(minutesIn(bar)) : ''}</span>
          <div class="stack">
            {#each bar.by_type.filter((x) => x.minutes > 0) as x (`${x.type} ${x.reason ?? ''}`)}
              <span class="seg {colourClass(app.timeBook, x.type)}" style:block-size="{(x.minutes / top) * 100}%" title={t('figures.bar', { name: typeName(x.type, x.reason), hours: hoursText(x.minutes) })} data-seg={x.type}></span>
            {/each}
          </div>
          <span class="tick">{bar.tick}</span>
        </div>
      {/each}
    </div>
    <p class="legend" aria-hidden="true">
      {#each legend as [key, { colour, name }] (key)}<span><span class="key {colour}"></span> {name}</span>{/each}
    </p>
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (a region that scrolls sideways is reached by the keyboard) -->
  <div class="scroll" class:sr-only={!asTable} id="{id}-table" role="region" aria-labelledby="{id}-caption" tabindex={asTable ? 0 : -1}>
    <table>
      <caption class="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{t('figures.col.row')}</th>
          {#if withWork}<th scope="col" class="n">{t('figures.col.work')}</th>{/if}
          {#each columns as c (`${c.type} ${c.reason ?? ''}`)}<th scope="col" class="n">{typeName(c.type, c.reason)}</th>{/each}
          {#if withNote}<th scope="col">{t('figures.col.note')}</th>{/if}
        </tr>
      </thead>
      <tbody>
        {#each bars as bar (bar.key)}
          <tr data-time-bar={bar.key}>
            <th scope="row">{bar.name}</th>
            {#if withWork}<td class="n">{hoursText(bar.work ?? 0)}</td>{/if}
            {#each columns as c (`${c.type} ${c.reason ?? ''}`)}<td class="n">{cell(bar, c.type, c.reason)}</td>{/each}
            {#if withNote}<td>{bar.note ?? ''}</td>{/if}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</div>

<style>
  .card {
    display: grid;
    gap: 0.4rem;
    min-inline-size: 0;
    position: relative;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
  }
  h4 {
    margin: 0;
    font-size: 0.95rem;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    min-block-size: 24px;
    cursor: pointer;
  }
  button[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(var(--n), minmax(0, 1fr));
    gap: 2px;
    block-size: 10rem;
  }
  .cols.dense {
    gap: 1px;
  }
  .col {
    display: grid;
    grid-template-rows: 1rem minmax(0, 1fr) 1rem;
    min-inline-size: 0;
    min-block-size: 0;
  }
  .stack {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    min-block-size: 0;
    border-block-end: 1px solid var(--line);
  }
  /* the types of a category have one colour: a line of the background keeps them apart */
  .seg {
    flex: none;
    box-sizing: border-box;
    background: var(--time-color);
    border-block-start: 1px solid var(--surface);
  }
  .num,
  .tick {
    overflow: hidden;
    text-align: center;
    font-size: 0.7rem;
    white-space: nowrap;
  }
  .tick {
    color: var(--muted);
  }
  /* quarter hours: the word of the full hour runs over the three bars after it */
  .dense .tick {
    overflow: visible;
    text-align: start;
    inline-size: 0;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    margin: 0;
    font-size: 0.85em;
    color: var(--muted);
  }
  .key {
    display: inline-block;
    inline-size: 0.9em;
    block-size: 0.9em;
    vertical-align: -0.1em;
    background: var(--time-color);
  }
  .scroll {
    overflow-x: auto;
  }
  table {
    border-collapse: collapse;
    font-size: 0.9em;
  }
  th,
  td {
    padding: 0.2rem 0.5rem;
    border-block-end: 1px solid var(--line);
    text-align: start;
  }
  .n {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }
  .sr-only {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
