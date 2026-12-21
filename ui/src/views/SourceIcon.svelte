<script lang="ts" module>
  import type { SourceIcon } from '../lib/foreignCalendars';

  // Drawn here and told apart by their shape alone: an envelope, a camera, a calendar with a round letter, a calendar.
  // They are no logos, and no picture is ever fetched for one.
  const PATHS: Record<SourceIcon, string> = {
    outlook: 'M1.5 3.5h13v9h-13zM1.5 4l6.5 5 6.5-5',
    zoom: 'M1.5 4.5h8.5v7h-8.5zM10 7.2l4.5-2.7v7L10 8.8z',
    google: 'M2 3h12v11H2zM5 1.5V4M11 1.5V4M10 7.4A2.4 2.4 0 1 0 10.4 9.5H8.3',
    general: 'M2 3h12v11H2zM2 6.5h12M5 1.5V4M11 1.5V4',
  };
</script>

<script lang="ts">
  // The symbol of a calendar of another program. With `label` it is a picture with a name; without one the text beside
  // it says the same and a screen reader is spared it.
  let { icon, label = null }: { icon: SourceIcon; label?: string | null } = $props();
</script>

<svg viewBox="0 0 16 16" role={label === null ? undefined : 'img'} aria-label={label ?? undefined} aria-hidden={label === null ? 'true' : undefined} data-source-icon={icon}
  ><path d={PATHS[icon]} fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg
>

<style>
  svg {
    display: inline-block;
    width: 1.1em;
    height: 1.1em;
    vertical-align: -0.2em;
    flex: none;
  }
</style>
