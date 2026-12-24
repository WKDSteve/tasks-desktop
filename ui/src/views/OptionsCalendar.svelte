<script lang="ts">
  // Whether the calendar has the layer "Time" at all, in the tab "Look" of the dialog Options; for the vault the hub
  // reads, kept in this browser at once (lib/calendarTime.svelte.ts). Only with an engine that reads calendar entries.
  import type { App } from '../lib/app.svelte';
  import { setTimeLayer, timeLayer } from '../lib/calendarTime.svelte';
  import { calendarTimeTexts, type CalendarTimeKey } from '../lib/calendarTimeTexts';

  let { app }: { app: App } = $props();
  const t = (key: CalendarTimeKey) => calendarTimeTexts.text(app.lang, key);
</script>

{#if app.canTimeEntries}
  <fieldset data-options-calendar>
    <legend>{t('layer.legend')}</legend>
    <label class="check" data-hint={t('layer.on.hint')}>
      <input type="checkbox" data-pref="calendar-time" checked={timeLayer(app).on} onchange={(e) => setTimeLayer(app, { on: e.currentTarget.checked })} />
      {t('layer.on')}
    </label>
  </fieldset>
{/if}
