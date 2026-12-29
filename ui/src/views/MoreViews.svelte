<script lang="ts">
  // The views of an area that are rarely needed (`more` of `lib/shellAreas.ts`), behind one button beside the tabs. A
  // picture and not a word: a word would read as one more tab. Each is a link with the address of the view.
  import Pop from 'appkit-ui/Pop.svelte';

  let { label, views, onselect }: { label: string; views: readonly { view: string; label: string; hint: string; href: string }[]; onselect: (view: string) => void } =
    $props();
</script>

<Pop {label} hint={label} name="more-views" kind="more-views">
  {#snippet button()}
    <span class="sr-only">{label}</span>
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
  {/snippet}
  {#snippet children(shut)}
    <ul>
      {#each views as one (one.view)}
        <li>
          <a
            href={one.href}
            data-hint={one.hint}
            onclick={(e) => {
              if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              shut();
              onselect(one.view);
            }}>{one.label}</a
          >
        </li>
      {/each}
    </ul>
  {/snippet}
</Pop>

<style>
  :global(.more-views) {
    display: inline-grid;
    place-items: center;
    min-inline-size: 28px;
    min-block-size: 28px;
    padding: 0;
    background: none;
    color: var(--muted);
    border: 0;
    border-radius: var(--radius);
    cursor: pointer;
  }
  :global(.more-views:hover) {
    background: var(--surface-2);
    color: var(--text);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  a {
    display: block;
    min-block-size: 24px;
    padding: 0.3rem 0.75rem;
    color: var(--text);
    text-decoration: none;
    border-radius: var(--radius);
  }
  a:hover {
    background: var(--surface-2);
  }
  @media (pointer: coarse) {
    :global(.more-views) {
      min-inline-size: 44px;
      min-block-size: 44px;
    }
    a {
      padding-block: 0.7rem;
    }
  }
</style>
