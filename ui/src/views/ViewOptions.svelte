<script lang="ts">
  // What a view offers under "View options" at the end of the tabs: how it groups, orders and draws what it shows. The
  // view writes `<ViewOptions {app}>…</ViewOptions>` with its controls; nothing is drawn here, the strip (AreaTabs)
  // draws them in its popover for as long as the view stands. Styles and state stay those of the view.
  import type { Snippet } from 'svelte';
  import type { App } from '../lib/app.svelte';

  let { app, children }: { app: App; children: Snippet } = $props();

  $effect(() => {
    const mine = children;
    app.viewOptions = mine;
    return () => {
      // The next view may have put its own there already.
      if (app.viewOptions === mine) app.viewOptions = null;
    };
  });
</script>
