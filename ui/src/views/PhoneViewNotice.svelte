<script lang="ts">
  // Said once on the PC, after a hub with paired phones took the new default: a phone sees every area, the private ones
  // too, until the PC hides them. The words are here: they are needed once, not at the start of the app.
  import type { App } from '../lib/app.svelte';

  let { app }: { app: App } = $props();

  const WORDS = {
    en: {
      told: 'Paired phones now show every area, the private ones too. To hide them from one phone:',
      ok: 'Understood',
    },
    de: {
      told: 'Gekoppelte Handys zeigen jetzt alle Bereiche, auch die privaten. Für ein Handy ausblenden:',
      ok: 'Verstanden',
    },
  };

  let show = $state(false);

  $effect(() => {
    let gone = false;
    app.phoneView().then(
      (view) => {
        if (!gone) show = view.paired && !view.told;
        // Switched on before the hub was told of it.
        if (app.briefShown && !view.brief) app.setBriefShown(true);
      },
      () => undefined,
    );
    return () => (gone = true);
  });

  function understood(): void {
    show = false;
    // Kept by the hub; a failure only says it again next time.
    app.phoneViewTold().catch(() => undefined);
  }
</script>

{#if show}
  <p class="banner" role="status">
    {WORDS[app.lang].told} <code translate="no">tasks-hub devices hide-private &lt;id&gt;</code>
    <button type="button" onclick={understood}>{WORDS[app.lang].ok}</button>
  </p>
{/if}
