<script lang="ts">
  // For the tests: a view of the area Office with the sections of the side bar beside it, as the page has them.
  import type { Component } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { SideId } from '../lib/sideBar';
  import SideOffice from './SideOffice.svelte';

  let { app, view, name, sections }: { app: App; view: Component<{ app: App }>; name: App['view']; sections: readonly SideId[] } = $props();
  const View = $derived(view);
  // Which sections the side bar has follows the view shown.
  $effect.pre(() => void (app.view = name));
</script>

<View {app} />
<aside>{#each sections as section (section)}<div data-section={section}><SideOffice {app} {section} /></div>{/each}</aside>
