<script lang="ts">
  // The inner tabs of a family of views (lib/viewFamilies.ts): links to the views of the family the engine serves, the
  // one shown marked. Links and not `role="tab"`: each is a place of its own with an address, opened in a new tab with a
  // middle click like an entry of the menu. The strip stays while its tabs change, so the focus stays on the link.
  import type { View } from '../lib/app.svelte';

  let {
    label,
    tabs,
    current,
    onselect,
  }: {
    label: string;
    tabs: readonly { id: View; label: string; hint: string; href: string; onopennew?: () => void }[];
    current: View;
    onselect: (view: View) => void;
  } = $props();

  function clicked(event: MouseEvent, tab: (typeof tabs)[number]): void {
    if (event.shiftKey || event.altKey) return;
    if (event.ctrlKey || event.metaKey || event.button === 1) {
      if (!tab.onopennew) return;
      event.preventDefault();
      tab.onopennew();
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    onselect(tab.id);
  }
</script>

<nav class="family" aria-label={label}>
  <ul>
    {#each tabs as tab (tab.id)}
      <li>
        <a
          href={tab.href}
          aria-current={tab.id === current ? 'page' : undefined}
          data-hint={tab.hint}
          onclick={(event) => clicked(event, tab)}
          onauxclick={(event) => clicked(event, tab)}>{tab.label}</a
        >
      </li>
    {/each}
  </ul>
</nav>

<style>
  .family {
    margin-block-end: 0.75rem;
    border-block-end: 1px solid var(--line);
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  a {
    display: block;
    padding: 0.4rem 0.8rem;
    border-block-end: 3px solid transparent;
    color: var(--muted);
    text-decoration: none;
  }
  a:hover {
    color: var(--text);
  }
  a[aria-current='page'] {
    border-block-end-color: var(--accent);
    color: var(--text);
    font-weight: 600;
  }
  @media (pointer: coarse) {
    a {
      padding-block: 0.7rem;
    }
  }
  @media (forced-colors: active) {
    a[aria-current='page'] {
      border-block-end-color: Highlight;
    }
  }
  @media print {
    .family {
      display: none;
    }
  }
</style>
