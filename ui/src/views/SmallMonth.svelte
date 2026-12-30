<script lang="ts">
  // A small month in the side bar of the area Office: a day pressed there is the day the calendar beside it goes to.
  // Turning the month here turns only this one. One stop for Tab; the arrows go over the days, Page Up and Page Down
  // over the months, Home and End to the ends of the week.
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { addMonths, cursorDay, dayAfterKey, daysOf, parseDate, sameMonth } from '../lib/calendar';
  import { translate, type Key } from '../lib/i18n';
  import type { Place } from '../lib/officeSide.svelte';

  let { app, place, onopened }: { app: App; place: Place; onopened?: (() => void) | undefined } = $props();
  const t = (key: Key) => translate(app.lang, key);

  const stands = $derived(place.day ?? app.today);
  /** Another month looked at here, until the calendar goes somewhere. */
  let turned = $state<{ of: string; day: string } | null>(null);
  const shown = $derived(turned?.of === stands ? turned.day : stands);
  const days = $derived(daysOf('month', shown));
  const weeks = $derived(Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7)));
  const cursor = $derived(cursorDay('month', days, shown, app.today, shown));

  const monthFormat = $derived(new Intl.DateTimeFormat(app.lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }));
  const dayFormat = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
  const longName = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'long', timeZone: 'UTC' }));
  const shortName = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'narrow', timeZone: 'UTC' }));
  const heading = $derived(monthFormat.format(parseDate(shown)!));

  let grid = $state<HTMLElement | null>(null);
  const turn = (months: 1 | -1): void => void (turned = { of: stands, day: addMonths(shown, months) });

  const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];
  async function onKey(event: KeyboardEvent): Promise<void> {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !KEYS.includes(event.key)) return;
    const day = event.target instanceof HTMLElement ? event.target.dataset['smallDay'] : undefined;
    const next = day === undefined ? null : dayAfterKey('month', day, event.key);
    if (next === null) return;
    event.preventDefault();
    turned = { of: stands, day: next };
    await tick();
    grid?.querySelector<HTMLElement>(`[data-small-day="${next}"]`)?.focus();
  }
  function choose(day: string): void {
    turned = null;
    place.go(day);
    onopened?.();
  }
</script>

<div class="small">
  <div class="head">
    <button type="button" class="turn" aria-label={t('shell.side.month.prev')} onclick={() => turn(-1)}>‹</button>
    <span aria-live="polite" data-small-month={shown.slice(0, 7)}>{heading}</span>
    <button type="button" class="turn" aria-label={t('shell.side.month.next')} onclick={() => turn(1)}>›</button>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
  <table role="grid" aria-label={heading} bind:this={grid} onkeydown={(e) => void onKey(e)}>
    <thead>
      <tr>{#each days.slice(0, 7) as day (day)}<th scope="col" abbr={longName.format(parseDate(day)!)}>{shortName.format(parseDate(day)!)}</th>{/each}</tr>
    </thead>
    <tbody>
      {#each weeks as week (week[0])}
        <tr>
          {#each week as day (day)}
            <td role="gridcell" aria-selected={day === place.day} class:on={day >= place.from && day <= place.to}>
              <button
                type="button"
                class:dim={!sameMonth(day, shown)}
                tabindex={day === cursor ? 0 : -1}
                aria-label={dayFormat.format(parseDate(day)!)}
                aria-current={day === app.today ? 'date' : undefined}
                data-small-day={day}
                onclick={() => choose(day)}>{Number(day.slice(8))}</button
              >
            </td>
          {/each}
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .small {
    display: grid;
    gap: 0.25rem;
    padding: 0 0.6rem 0.6rem;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.85rem;
    font-weight: 600;
  }
  table {
    inline-size: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  th {
    padding: 0.1rem 0;
    color: var(--muted);
    font-weight: 400;
  }
  td {
    padding: 0;
  }
  td.on {
    background: var(--accent-soft);
  }
  button {
    border: 1px solid transparent;
    border-radius: var(--radius);
    background: none;
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }
  td button {
    inline-size: 100%;
    min-block-size: 1.6rem;
    padding: 0;
  }
  .turn {
    min-inline-size: 1.75rem;
    min-block-size: 1.75rem;
  }
  button:hover {
    background: var(--surface-2);
  }
  .dim {
    color: var(--muted);
  }
  [aria-current] {
    border-color: var(--accent);
    font-weight: 700;
  }
  [aria-selected='true'] button {
    text-decoration: underline;
    font-weight: 700;
  }
  @media (pointer: coarse) {
    td button,
    .turn {
      min-block-size: 2.75rem;
    }
    .turn {
      min-inline-size: 2.75rem;
    }
  }
</style>
