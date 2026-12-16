<script lang="ts">
  // The links inside the label of a learning point (a reading point with the pages of a book, `lib/paths.ts`
  // pointLinks): each a small element that shows its text; more than POINT_LINKS_SHOWN are folded under their count
  // (a `<details>`, so "Find in page" still reaches them). A link the page may open (`http:`/`https:`) opens in a new
  // tab; any other target (a file beside the vault, with `#page=N`) is only named: the page opens no file. That name
  // (file and page) is no `title` only: the chip takes the focus and shows it in the hint popup (hover, focus, tap),
  // and it stands as text for a screen reader, in reading order and as the chip's description.
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { POINT_LINKS_SHOWN, localTarget, type PointLink } from '../lib/paths';
  import { markHidden } from '../lib/text';

  let { app, links, label }: { app: App; links: PointLink[]; label: string } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const uid = $props.id();

  function whereTo(target: string): string {
    const to = localTarget(target);
    const file = markHidden(to.file);
    return to.page === undefined ? t('paths.links.local', { file }) : t('paths.links.local_page', { file, page: to.page });
  }
</script>

{#snippet chips()}
  <ul class="chips" aria-label={t('paths.links.of', { label })}>
    {#each links as link, i (i)}
      {@const text = markHidden(link.text)}
      <li>
        {#if link.href}
          <a class="chip" href={link.href} target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" title={markHidden(link.target)}>{text}</a>
        {:else}
          {@const where = whereTo(link.target)}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <span
            class="chip local"
            tabindex="0"
            data-hint={where}
            data-hint-own
            aria-describedby="{uid}-to-{i}"
            data-target={link.target}>{text}</span
          ><span class="sr-only" id="{uid}-to-{i}">{where}</span>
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
