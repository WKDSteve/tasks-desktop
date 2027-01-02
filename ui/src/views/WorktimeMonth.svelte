<script lang="ts">
  // The plan of Worktime as a month (Stefan's wish of 2026-12-18): a cell per day, in it the calendar entries of that day
  // listed (whole days first, then by their beginning); past `SHOWN` a "+n" that opens the day. The number of a day opens
  // its plan, an entry its form. The arrow keys go over the days (one stop in the tab order, the day the keys stand on),
  // Enter or Space opens the day; the entries are for a pointer or a finger, the plan of the day has them for the keys.
  // The page lays out only (WEB-13): the entries and their minutes are the engine's.
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { dayAfterKey, parseDate } from '../lib/calendar';
  import type { TimeEntryItem } from '../lib/contract';
  import { gridOf } from '../lib/taskCalendar';
  import { carriedMarks, carriedWords } from '../lib/carried';
  import { formOf, spanWords } from '../lib/timeEntries';
  import { colourClass, markOf as typeMark, typeWords } from '../lib/timeTypes';
  import { coverWords } from '../lib/coverWords';
  import { entriesByDay } from '../lib/worktime';
  import { type Key } from '../lib/i18n';
  import { worktimeTexts, type WorktimeKey } from '../lib/worktimeTexts';

  let {
    app,
    days,
    items,
    onday,
  }: {
    app: App;
    /** The days of the month, in order. */
    days: readonly string[];
    /** The entries of those days, as the engine read them. */
    items: readonly TimeEntryItem[];
    /** Open the plan of a day. */
    onday: (day: string) => void;
  } = $props();
  const t = (key: WorktimeKey | Key, params: Record<string, string | number> = {}) => worktimeTexts.t(app.lang, key, params);

  /** The entries a cell lists before the rest is a "+n". */
  const SHOWN = 3;
  const period = $derived({ from: days[0] ?? app.today, to: days.at(-1) ?? app.today });
  const byDay = $derived(entriesByDay(items));
  const entriesOf = (day: string): TimeEntryItem[] => byDay.get(day) ?? [];

  const weekday = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'short', timeZone: 'UTC' }));
  const longDay = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
  const MONDAYS = ['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-06', '2024-01-07'];
  const weekdays = $derived(MONDAYS.map((d) => weekday.format(parseDate(d)!)));
  const longOf = (day: string): string => longDay.format(parseDate(day) ?? new Date());

  const typeName = (type: string): string => typeWords(app.timeBook, type, app.lang, t('time.type.unknown'));
  const markOf = (type: string): string => typeMark(app.timeBook, type, (x) => t(`time.mark.${x}` as Key));
  const whenOf = (e: TimeEntryItem): string => (e.all_day ? t('time.form.all_day') : spanWords(e, t('time.open'), t('time.open_start')));
  // What of an entry does not count, as the engine said (`covered`, `counted`): the same words as the hour grid.
  const coverText = (e: TimeEntryItem): string => coverWords(e, items, t, (x) => typeName(x.type), app.timeBook);
  const entryLabel = (e: TimeEntryItem, cover = ''): string => {
    const what = e.reason ? `${typeName(e.type)} (${t(`time.reason.${e.reason}` as Key)})` : typeName(e.type);
    return [what, whenOf(e), e.title, ...carriedWords(e, t), cover].filter((x) => x !== '').join(' · ');
  };
  const dayLabel = (day: string): string => {
    const n = entriesOf(day).length;
    return n === 0 ? t('worktime.month.day_none', { date: longOf(day) }) : t('worktime.month.day', { date: longOf(day), n });
  };

  // The day the keys stand on: the one moved to last, else today in this month, else the first.
  let cursor = $state<string | null>(null);
  const focusDay = $derived(
    cursor !== null && cursor >= period.from && cursor <= period.to ? cursor : app.today >= period.from && app.today <= period.to ? app.today : period.from,
  );
  let root: HTMLElement | undefined = $state();
  async function onKey(event: KeyboardEvent): Promise<void> {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const day = (event.target as HTMLElement).dataset.monthDay;
    if (day === undefined) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    let next = dayAfterKey('month', day, event.key);
    if (next === null) return;
    event.preventDefault();
    // the month of the plan is its frame: the keys stop at its ends (the arrows of the plan go on)
    if (next < period.from) next = period.from;
    if (next > period.to) next = period.to;
    cursor = next;
    await tick();
    root?.querySelector<HTMLElement>(`[data-month-day="${next}"]`)?.focus();
  }
</script>

<div class="frame" role="region" aria-label={t('worktime.month.region')} bind:this={root} data-worktime-month>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <table onkeydown={(e) => void onKey(e)}>
    <thead><tr>{#each weekdays as name, i (i)}<th scope="col">{name}</th>{/each}</tr></thead>
    <tbody>
      {#each gridOf(period) as week, w (w)}
        <tr>
          {#each week as day, i (day ?? `off-${w}-${i}`)}
            {#if day === null}
              <td class="off"></td>
            {:else}
              {@const list = entriesOf(day)}
              <td class:today={day === app.today} aria-current={day === app.today ? 'date' : undefined} data-month-cell={day}>
                <button
                  type="button"
                  class="num"
                  tabindex={day === focusDay ? 0 : -1}
                  aria-label={dayLabel(day)}
                  aria-current={day === app.today ? 'date' : undefined}
                  data-month-day={day}
                  onfocus={() => (cursor = day)}
                  onclick={() => onday(day)}>{Number(day.slice(8))}</button
                >
                {#if list.length > 0}
                  <ul>
                    {#each list.length > SHOWN + 1 ? list.slice(0, SHOWN) : list as e (e.id)}
                      {@const cover = coverText(e)}
                      <li>
                        <button
                          type="button"
                          class="entry {colourClass(app.timeBook, e.type)}"
                          class:open={e.open === true}
                          class:covered={e.covered === true}
                          class:partial={cover !== '' && e.covered !== true}
                          tabindex="-1"
                          title={cover === '' ? entryLabel(e) : undefined}
                          aria-label={entryLabel(e, cover)}
                          data-hint={cover === '' ? undefined : entryLabel(e, cover)}
                          data-time-entry={e.id}
                          data-covered={e.covered === true ? '' : undefined}
                          onclick={() => app.openTimeEntry(formOf(e), e)}
                        >
                          <span class="when">{e.all_day ? '◷' : e.open_start === true ? `→${e.end ?? ''}` : (e.start ?? '')}</span>
                          <span class="what">{#each carriedMarks(e) as mark (mark)}<span class="mark">{mark}</span> {/each}{#if markOf(e.type) !== ''}<span class="mark">{markOf(e.type)}</span> {/if}{e.title || typeName(e.type)}</span>
                        </button>
                      </li>
                    {/each}
                  </ul>
                  {#if list.length > SHOWN + 1}
                    <button type="button" class="more" tabindex="-1" aria-label={t('worktime.month.more.label', { n: list.length - SHOWN, date: longOf(day) })} data-month-more={day} onclick={() => onday(day)}
                      >{t('worktime.month.more', { n: list.length - SHOWN })}</button
                    >
                  {/if}
                {/if}
              </td>
            {/if}
          {/each}
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .frame {
    overflow-x: auto;
    max-inline-size: 100%;
  }
  table {
    inline-size: 100%;
    min-inline-size: 42rem;
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 3px;
  }
  th {
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--muted);
  }
  /* the height of a cell is its least: a day with more entries grows its row */
  td {
    block-size: 6.5rem;
    vertical-align: top;
    padding: 0.2rem;
    border-radius: 4px;
    background: var(--surface-2);
  }
  td.off {
    background: transparent;
  }
  td.today {
    outline: 2px solid var(--tertiary);
    outline-offset: -2px;
  }
  button {
    font: inherit;
    color: var(--text);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius);
    cursor: pointer;
    min-block-size: 24px;
  }
  .num {
    min-inline-size: 24px;
    padding: 0 0.3rem;
    font-size: 0.8rem;
    font-weight: 600;
  }
  .num:hover {
    border-color: var(--line);
  }
  ul {
    list-style: none;
    margin: 0.1rem 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .entry {
    display: flex;
    gap: 0.25rem;
    inline-size: 100%;
    padding: 0 0.25rem;
    font-size: 0.72rem;
    text-align: start;
    border-inline-start: 3px solid var(--time-color, var(--muted));
    background: color-mix(in srgb, var(--time-color, var(--muted)) 16%, var(--surface));
  }
  .entry.open {
    border-block-end: 2px dashed var(--time-color, var(--muted));
  }
  /* covered (the engine counts no minute of it): hatched, the text muted, as in the hour grid; the label says by what */
  .entry.covered {
    color: var(--muted);
    border-inline-start-style: dashed;
    background: repeating-linear-gradient(
      -45deg,
      color-mix(in srgb, var(--time-color, var(--muted)) 14%, var(--surface)) 0 4px,
      var(--surface) 0 8px
    );
  }
  /* partly covered: a dotted beginning edge; the label says how much counts */
  .entry.partial {
    border-inline-start-style: dotted;
  }
  .entry .when {
    flex: none;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .entry .what {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more {
    font-size: 0.72rem;
    color: var(--muted);
    padding: 0 0.25rem;
  }
  .more:hover {
    color: var(--text);
    border-color: var(--line);
  }
  @media (pointer: coarse) {
    .num,
    .more {
      min-block-size: 44px;
      min-inline-size: 44px;
    }
  }
  .mark {
    display: inline-block;
    min-inline-size: 1.1em;
    text-align: center;
    border: 1px solid currentcolor;
    border-radius: 3px;
    padding: 0 0.1em;
    font-size: 0.8em;
    line-height: 1.2;
  }
</style>
