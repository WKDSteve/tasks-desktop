<script lang="ts">
  // The side bar of the area Lists: the lists of the vault with how many of their entries are open, the one shown
  // marked. The view reads them and shows the one pressed (`listsSide`).
  import type { App } from '../lib/app.svelte';
  import { translate } from '../lib/i18n';
  import { listsSide } from '../lib/listsSide.svelte';
  import { listsText } from '../lib/listsTexts';
  import type { SideId } from '../lib/sideBar';
  import { markHidden } from '../lib/text';
  import SideRows from './SideRows.svelte';

  let { app, onopened }: { app: App; section: SideId; onopened?: () => void } = $props();
  const side = $derived(listsSide(app));
</script>

{#if side.items?.length === 0}
  <p>{listsText(app.lang, 'lists.side.none')}</p>
{:else}
  <SideRows
    {app}
    label={translate(app.lang, 'nav.lists')}
    rows={(side.items ?? []).map((l) => ({ id: l.id, title: markHidden(l.title), suffix: String(l.open) }))}
    current={side.shown ?? undefined}
    onpick={(id) => {
      side.choose?.(id);
      onopened?.();
    }}
  />
{/if}

<style>
  p {
    margin: 0;
    padding: 0 0.6rem 0.6rem;
    color: var(--muted);
    font-size: 0.85rem;
  }
</style>
