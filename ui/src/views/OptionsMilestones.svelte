<script lang="ts">
  // Whether a milestone that is reached is congratulated on, in the tab "Appearance" of the dialog Options.
  import type { App } from '../lib/app.svelte';
  import { cheerOn, setCheer } from '../lib/milestoneReached.svelte';
  import { cheerTexts } from '../lib/milestoneReachedTexts';

  let { app }: { app: App } = $props();
</script>

{#if app.can('milestones')}
  <fieldset data-options-milestones>
    <legend>{cheerTexts.text(app.lang, 'cheer.legend')}</legend>
    <label class="check" data-hint={cheerTexts.text(app.lang, 'cheer.hint')}>
      <input type="checkbox" data-pref="milestone-cheer" checked={cheerOn(app)} onchange={(e) => setCheer(app, e.currentTarget.checked)} />
      {cheerTexts.text(app.lang, 'cheer.switch')}
    </label>
  </fieldset>
{/if}
