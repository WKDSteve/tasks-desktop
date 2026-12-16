<script lang="ts">
  // The links inside the label of a learning point (a reading point with the pages of a book, `lib/paths.ts`
  // pointLinks): each a small element that shows its text and names its target on hover; more than
  // POINT_LINKS_SHOWN are folded under their count (a `<details>`, so "Find in page" still reaches them). A link the
  // page may open (`http:`/`https:`) opens in a new tab; any other target (a file beside the vault, with `#page=N`) is
  // only named: the page opens no file.
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { POINT_LINKS_SHOWN, type PointLink } from '../lib/paths';
  import { markHidden } from '../lib/text';

  let { app, links, label }: { app: App; links: PointLink[]; label: string } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
</script>

{#snippet chips()}
  <ul class="chips" aria-label={t('paths.links.of', { label })}>
    {#each links as link, i (i)}
      {@const text = markHidden(link.text)}
      <li>
        {#if link.href}
          <a class="chip" href={link.href} target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" title={markHidden(link.target)}>{text}</a>
        {:else}
          <span class="chip local" title={markHidden(link.target)} data-target={link.target}>{text}</span>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<div class="point-links" data-point-links={links.length}>
  {#if links.length > POINT_LINKS_SHOWN}
    <details>
      <summary>{t('paths.links.count', { n: links.length })}</summary>
      {@render chips()}
    </details>
  {:else}
    {@render chips()}
  {/if}
</div>

<style>
  .point-links {
    font-size: 0.9em;
  }
  summary {
    cursor: pointer;
    color: var(--muted);
    width: fit-content;
  }
  .chips {
    list-style: none;
    margin: 0.2rem 0 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }
  .chip {
    display: inline-block;
    border: 1px solid var(--line);
    border-radius: 0.6em;
    padding: 0 0.45em;
    overflow-wrap: anywhere;
  }
  .chip.local {
    color: var(--muted);
  }
</style>
