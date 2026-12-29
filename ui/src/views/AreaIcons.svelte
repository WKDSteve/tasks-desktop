<script lang="ts" module>
  // The pictures of the areas in the rail (`lib/shellAreas.ts`), drawn in the ink of the text. The name stands beside
  // each in the rail, so they say nothing to a screen reader.
  import type { Snippet } from 'svelte';
  import type { AreaId } from '../lib/shellAreas';

  export const AREA_ICONS: Readonly<Record<AreaId, Snippet>> = { tasks, plan, review, office, lists, documents, learning };
</script>

{#snippet tasks()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.5" y="2.5" width="13" height="13" rx="2.5" /><path d="m5.8 9.2 2.2 2.2 4.3-4.6" /></svg>
{/snippet}
{#snippet plan()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.5 4.5h7M5.5 9h8M9 13.5h6.5" stroke-width="2.4" stroke-linecap="round" /></svg>
{/snippet}
{#snippet review()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.5 15.5h13M4.5 13V9M9 13V3.5M13.5 13V6.5" stroke-width="1.8" /></svg>
{/snippet}
{#snippet office()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.5" y="3.5" width="13" height="12" rx="2" /><path d="M2.5 7.2h13M6 1.8v3M12 1.8v3" /></svg>
{/snippet}
{#snippet lists()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M7 4.5h8.5M7 9h8.5M7 13.5h8.5" /><circle cx="3.3" cy="4.5" r="1" /><circle cx="3.3" cy="9" r="1" /><circle cx="3.3" cy="13.5" r="1" /></svg>
{/snippet}
{#snippet documents()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 2.5h6.5L14 6v9.5H4zM10.5 2.5V6H14M6.5 9.5h5M6.5 12.3h5" /></svg>
{/snippet}
{#snippet learning()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M9 3.5 1.8 7 9 10.5 16.2 7zM4.8 8.6v4c1.2 1.2 2.6 1.8 4.2 1.8s3-.6 4.2-1.8v-4" /></svg>
{/snippet}
