<script lang="ts">
  // The page of a vault whose marker file (`tasks-vault.json`) the engine refuses: the engine's own words for what is
  // wrong with it, and the way on after it was repaired. The hub reads the file again when its engine starts anew; the
  // web variant looks at it again by itself, so it has no button.
  import { onMount } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';

  let { app }: { app: App } = $props();
  const t = (key: Key) => translate(app.lang, key);

  onMount(() => void app.readMarker());
</script>

{#if app.marker?.problem}
  <p><code translate="no">{markHidden(app.marker.problem)}</code></p>
{/if}
{#if app.mode !== 'web'}
  <button type="button" class="primary" aria-disabled={app.readingAgain} onclick={() => void app.readVaultAgain()}>{t('marker.again')}</button>
{/if}
<!-- The region is always there, so that a screen reader is told when the words appear. -->
<p role="status">{#if app.markerAgain}{t(`marker.again.${app.markerAgain}`)}{/if}</p>
