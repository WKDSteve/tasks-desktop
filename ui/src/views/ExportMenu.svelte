<script lang="ts">
  // The button Export at the end of the tabs: what the view shows (or the marked tasks), as a file, on the clipboard or
  // for the printer. The one place for it; the palette has the same entries.
  import Pop from 'appkit-ui/Pop.svelte';
  import type { App } from '../lib/app.svelte';
  import { translate } from '../lib/i18n';
  import Lazy from './Lazy.svelte';
  import { loader } from './loader';

  let { app }: { app: App } = $props();

  const loadEntries = loader(() => import('./ExportEntries.svelte'));

  /**
   * The copies as rich text and with the links written out need the kit: loaded as the list opens, so the press on an
   * entry writes at once (a browser such as Safari takes a write only close to the press).
   */
  function ready(_: HTMLElement): void {
    void app.preloadCopy().catch(() => undefined);
  }
</script>

<Pop label={translate(app.lang, 'export.choices')} hint={app.ownTables ? '' : translate(app.lang, 'export.hint')} name="export" kind="strip-button">
  {#snippet button()}<span aria-hidden="true">⤓</span><span class="strip-word">{translate(app.lang, 'export.button')}</span>{/snippet}
  {#snippet children(shut)}<div use:ready><Lazy {app} load={loadEntries} words={false} extra={{ shut }} /></div>{/snippet}
</Pop>
