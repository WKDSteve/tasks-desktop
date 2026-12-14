<script lang="ts">
  // The mark in front of the length of a block in the hour grid (Stefan's choice of 2026-12-14: an hourglass as a
  // picture, not a dash, drawn in the colour of the text, light and dark alike). It is only a picture: the length is read
  // out through the label of the block, so the mark is hidden from screen readers.
</script>

<svg class="mark" data-duration-mark="builtin" viewBox="0 0 16 16" aria-hidden="true" focusable="false"
  ><path
    d="M4 1.5h8M4 14.5h8M5 1.5v2.2c0 1.6 3 2.8 3 4.3 0-1.5 3-2.7 3-4.3V1.5M5 14.5v-2.2c0-1.6 3-2.8 3-4.3 0 1.5 3 2.7 3 4.3v2.2"
  /></svg
>

<style>
  .mark {
    width: 0.85em;
    height: 0.85em;
    margin-inline: 0.15em 0.05em;
    vertical-align: -0.1em;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
