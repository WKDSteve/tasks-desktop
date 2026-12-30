<script lang="ts">
  // The choice of the areas of the filter, with how many tasks each would keep. One component for the filter bar and
  // for the bar at the top (Options > "Area filter in the top bar"): both change the one filter of the page, so they
  // never disagree.
  import MultiSelect from 'appkit-ui/MultiSelect.svelte';
  import type { App } from '../lib/app.svelte';
  import { areaOptions, areasNote } from '../lib/areaOptions';
  import { translate, type Key } from '../lib/i18n';

  let { app, hint }: { app: App; hint: string } = $props();

  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const options = $derived(areaOptions(app));
</script>

<MultiSelect
  label={t('nav.areas')}
  {hint}
  note={areasNote(app)}
  {options}
  selected={app.filter.areas}
  onchange={(areas) => (app.filter = { ...app.filter, areas })}
  clearLabel={t('kit.select.clear', { label: t('nav.areas') })}
  resetLabel={t('multi.reset')}
  searchLabel={t('multi.search')}
/>
