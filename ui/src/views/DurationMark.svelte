<script lang="ts">
  // The mark in front of the length of a block in the hour grid (Stefan's choice of 2026-12-14: an hourglass as a
  // picture, not a dash, drawn in the colour of the text, light and dark alike; in the options per vault a few
  // characters or an SVG of one's own instead). It is only a picture: the length is read out through the label of the
  // block, so the mark is hidden from screen readers.
  //
  // An SVG of one's own is a CSS mask over the colour of the text, never an element of its own (no `<img>`, no markup of
  // the page; why: lib/durationMark.svelte.ts and docs/SECURITY.md). Until its picture is known to load, and when it does
  // not, the hourglass stands in its place.
  import type { App } from '../lib/app.svelte';
  import { durationMark, maskUrl, syncMask } from '../lib/durationMark.svelte';

  let { app }: { app: App } = $props();

  const mark = $derived(durationMark(app));
  const mask = $derived(mark.kind === 'svg' ? maskUrl(app) : null);

  $effect(() => syncMask(app));
</script>

{#if mark.kind === 'char'}
  <span class="char" data-duration-mark="char" aria-hidden="true">{mark.char}</span>
{:else if mask}
  <span class="mask" data-duration-mark="svg" aria-hidden="true" style:mask-image={`url("${mask}")`}></span>
{:else}
  <svg class="mark" data-duration-mark="builtin" viewBox="0 0 16 16" aria-hidden="true" focusable="false"
    ><path
      d="M4 1.5h8M4 14.5h8M5 1.5v2.2c0 1.6 3 2.8 3 4.3 0-1.5 3-2.7 3-4.3V1.5M5 14.5v-2.2c0-1.6 3-2.8 3-4.3 0 1.5 3 2.7 3 4.3v2.2"
    /></svg
  >
{/if}

<style>
  .mark,
  .mask {
    display: inline-block;
    width: 0.85em;
    height: 0.85em;
    margin-inline: 0.15em 0.05em;
    vertical-align: -0.1em;
    pointer-events: none;
  }
  .mark {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* Only the opacity of the picture counts: it is drawn in the colour of the text. Forced colours would replace the
     background and the mark would vanish; currentColor follows the forced text colour. */
  .mask {
    background-color: currentColor;
    mask-repeat: no-repeat;
    mask-position: center;
    mask-size: contain;
    forced-color-adjust: none;
  }
  .char {
    margin-inline: 0.15em 0.05em;
    pointer-events: none;
  }
</style>
