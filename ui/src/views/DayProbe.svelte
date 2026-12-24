<script lang="ts">
  // The readout of a chart over days or weeks: the pointer anywhere over the drawing means the nearest day (the whole
  // height, never only the mark), and the day's figures stand beside it at once. The arrow keys walk the days, a finger
  // shows them with the first tap; a choice (a click, Enter, the button of the readout) hands the day to the chart's
  // own action. The drawing is the chart's: it gets the day shown through `active` and marks it itself.
  import type { Snippet } from 'svelte';
  import { nearestPoint, pointLeft, pointText, stepPoint, type ProbeInset, type ProbePoint } from '../lib/dayProbe';

  let {
    points,
    active = $bindable(null),
    label,
    unknown,
    inset = { start: 0, end: 0 },
    hair = true,
    choose = null,
    children,
  }: {
    points: readonly ProbePoint[];
    /** The index of the point shown, or null. */
    active?: number | null;
    /** What the keys walk, for a screen reader ("Days of the history"). */
    label: string;
    /** What stands for a day the chart knows nothing of. */
    unknown: string;
    inset?: ProbeInset;
    /** Draw the line of the day over the box; off for a chart that draws it itself, inside its plot. */
    hair?: boolean;
    /** What a choice of a day does, with the words of its button and its hint; null: the chart only shows. */
    choose?: { label: string; hint: string; run: (point: ProbePoint) => void } | null;
    children: Snippet;
  } = $props();

  let box: HTMLElement | undefined = $state();
  let keys: HTMLElement | undefined = $state();
  /** The kind of the pointer that spoke last: a finger shows with its tap and chooses with the button only. */
  let pointer = $state('mouse');
  /** Shown by a tap: stays until a tap elsewhere, Escape or the focus leaving. */
  let pinned = $state(false);

  const shown = $derived(active === null ? null : (points[active] ?? null));
  const left = $derived(shown ? pointLeft(shown, inset) : 0);
  const flip = $derived(left > 55);

  function indexAt(event: PointerEvent | MouseEvent): number | null {
    if (!box) return null;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return nearestPoint(points, (event.clientX - rect.left) / rect.width, inset);
  }
  const inReadout = (event: Event): boolean => event.target instanceof Element && event.target.closest('[data-probe-readout]') !== null;

  function onMove(event: PointerEvent): void {
    pointer = event.pointerType;
    // over the readout the day stays: its text can be read and its button reached (WCAG 1.4.13, hoverable)
    if (inReadout(event)) return;
    active = indexAt(event);
  }
  function onDown(event: PointerEvent): void {
    pointer = event.pointerType;
    if (event.pointerType !== 'touch' || inReadout(event)) return;
    active = indexAt(event);
    pinned = true;
  }
  function onLeave(event: PointerEvent): void {
    if (event.pointerType === 'touch' || pinned) return;
    // walked to by the keys: the day stays while the keys are on it
    if (keys && document.activeElement === keys && keys.matches(':focus-visible')) return;
    active = null;
  }
  function onClick(event: MouseEvent): void {
    if (inReadout(event) || pointer === 'touch' || !choose) return;
    const index = indexAt(event);
    const point = index === null ? undefined : points[index];
    if (point) choose.run(point);
  }
  function onKeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      if (active === null) return;
      active = null;
      pinned = false;
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      if (!shown || !choose) return;
      event.preventDefault();
      choose.run(shown);
      return;
    }
    const next = stepPoint(event.key, active, points.length);
    if (next === null) return;
    event.preventDefault();
    active = next;
  }
  function onFocusOut(event: FocusEvent): void {
    if (event.relatedTarget instanceof Node && box?.contains(event.relatedTarget)) return;
    // a tap on the drawing takes the focus from the button of the readout: the day stays
    if (pinned && event.relatedTarget === null) return;
    active = null;
    pinned = false;
  }

  // shown by a tap: a tap anywhere else puts it away
  $effect(() => {
    if (!pinned) return;
    const away = (event: PointerEvent): void => {
      if (event.target instanceof Node && box?.contains(event.target)) return;
      active = null;
      pinned = false;
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  });

  // a chart drawn anew with fewer days never shows a day it has not got
  $effect(() => {
    if (active !== null && active >= points.length) active = null;
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the keys are the slider's inside) -->
<div
  class="probe-box"
  class:can-choose={choose !== null}
  bind:this={box}
  data-probe
  onpointermove={onMove}
  onpointerdown={onDown}
  onpointerleave={onLeave}
  onclick={onClick}
  onfocusout={onFocusOut}
>
  {@render children()}
  {#if points.length > 0}
    <div
      class="keys"
      bind:this={keys}
      role="slider"
      tabindex="0"
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin="0"
      aria-valuemax={points.length - 1}
      aria-valuenow={active ?? points.length - 1}
      aria-valuetext={shown ? pointText(shown, unknown) : pointText(points[points.length - 1] as ProbePoint, unknown)}
      data-probe-keys
      data-hint={choose?.hint}
      onkeydown={onKeydown}
      onfocus={() => {
        if (active === null && keys?.matches(':focus-visible')) active = points.length - 1;
      }}
    ></div>
  {/if}
  {#if shown}
    {#if hair}<span class="hair" data-probe-hair style:inset-inline-start="{left}%" aria-hidden="true"></span>{/if}
    <div
      class="readout"
      class:flip
      style:inset-inline-start={flip ? undefined : `calc(${left}% + 0.6rem)`}
      style:inset-inline-end={flip ? `calc(${100 - left}% + 0.6rem)` : undefined}
      data-probe-readout
      data-probe-day={shown.key}
    >
      <p class="head">{shown.head}</p>
      {#if shown.total === null}
        <p class="row"><span class="name">{shown.gap ?? unknown}</span></p>
      {:else}
        <p class="row total">
          <strong class="value">{shown.total}</strong>
          <span class="name">{shown.totalName}{#if shown.note}{` (${shown.note})`}{/if}</span>
        </p>
        {#each shown.lines as line, i (i)}
          <p class="row">
            {#if line.swatch !== undefined}<span class="swatch {line.swatch}" aria-hidden="true"></span>{/if}
            <strong class="value">{line.value}</strong>
            <span class="name">{line.name}</span>
          </p>
        {/each}
      {/if}
      {#if choose}
        <button type="button" class="choose" data-probe-choose data-hint={choose.hint} onclick={() => choose.run(shown)}>{choose.label}</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .probe-box {
    position: relative;
    /* a finger scrolls the page up and down and walks the days sideways */
    touch-action: pan-y;
  }
  .probe-box.can-choose {
    cursor: pointer;
  }
  .keys {
    position: absolute;
    inset: 0;
    border-radius: var(--radius);
  }
  .keys:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .hair {
    position: absolute;
    inset-block: 0;
    inline-size: 0;
    border-inline-start: 1px solid var(--muted);
    pointer-events: none;
  }
  .readout {
    position: absolute;
    inset-block-start: 0.25rem;
    z-index: 2;
    display: grid;
    gap: 0.15rem;
    max-inline-size: max(45%, 9rem);
    padding: 0.4rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    font-size: 0.85rem;
    cursor: default;
  }
  .head {
    margin: 0;
    color: var(--muted);
  }
  .row {
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: 0.35rem;
  }
  .value {
    font-variant-numeric: tabular-nums;
  }
  .name {
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .swatch {
    flex: none;
    align-self: center;
    inline-size: 0.7rem;
    block-size: 0.2rem;
    border-radius: 1px;
  }
  .choose {
    justify-self: start;
    margin-block-start: 0.2rem;
    padding: 0.15rem 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }
  .choose:hover {
    text-decoration: underline;
  }
  @media (pointer: coarse) {
    .choose {
      min-block-size: 2.75rem;
    }
  }
</style>
