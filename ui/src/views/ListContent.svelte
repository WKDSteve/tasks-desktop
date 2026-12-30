<script lang="ts">
  // A list with the content of what is chosen in it beside it: Inbox, Paths, Reports with Reference works, Look up. The
  // one place that says how the two share the page and where they stop standing side by side. In a narrow window there is
  // one at a time: the list, and one level deeper the content with a button back to the list. The part that is not shown
  // is out of reach of the keyboard too (it is not drawn, but keeps what was entered in it).
  import { tick, type Snippet } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { translate } from '../lib/i18n';

  let {
    app,
    list,
    content,
    open = $bindable(false),
    fill = false,
  }: {
    app: App;
    list: Snippet;
    content: Snippet;
    /** Narrow: the content is shown, not the list. The view sets it when something is chosen. */
    open?: boolean;
    /** Both are as high as the page and scroll for themselves; else the page scrolls and the content is a text to read. */
    fill?: boolean;
  } = $props();

  let side: HTMLElement | undefined = $state();
  let back: HTMLButtonElement | undefined = $state();

  // Chosen in the list, which then goes: the focus goes along, to the way back above the content.
  let held = false;
  $effect.pre(() => {
    held = open && (side?.contains(document.activeElement) ?? false);
  });
  $effect(() => {
    if (open && held && side && getComputedStyle(side).display === 'none') back?.focus();
  });

  async function toList(): Promise<void> {
    open = false;
    await tick();
    const at = side?.querySelector<HTMLElement>('[aria-current="true"]') ?? side?.querySelector<HTMLElement>('button, input, a[href]');
    at?.focus();
    at?.scrollIntoView?.({ block: 'nearest' });
  }
</script>

<div class="both" class:open class:fill data-list-content>
  <div class="side" bind:this={side} data-list-side>
    {@render list()}
  </div>
  <div class="content">
    <button type="button" class="back" bind:this={back} data-list-back onclick={() => void toList()}
      ><span aria-hidden="true">‹</span> {translate(app.lang, 'list_content.back')}</button
    >
    {@render content()}
  </div>
</div>

<style>
  .both {
    display: grid;
    grid-template-columns: minmax(14rem, 22rem) minmax(0, 1fr);
    gap: 1rem;
    align-items: start;
  }
  .content {
    min-width: 0;
    max-inline-size: 64rem;
  }
  /* The list scrolls for itself: hundreds of entries would otherwise put the text far above the row clicked. The rim is
     the room of the focus ring, which the box would cut. */
  .side {
    position: sticky;
    top: 0;
    min-width: 0;
    max-height: calc(100dvh - 6rem);
    overflow-y: auto;
    padding: 3px;
    margin: -3px;
  }
  .fill {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
    height: 100%;
    min-height: 0;
  }
  .fill > .side,
  .fill > .content {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    position: static;
    min-height: 0;
    max-height: none;
    max-inline-size: none;
    overflow: visible;
    padding: 0;
    margin: 0;
  }
  .back {
    display: none;
  }
  @media (max-width: 52rem) {
    .both {
      grid-template-columns: minmax(0, 1fr);
    }
    .side {
      position: static;
      max-height: none;
      overflow: visible;
    }
    .fill {
      grid-template-rows: auto;
      height: auto;
      min-height: 100%;
    }
    .fill > .content {
      grid-template-rows: auto minmax(0, 1fr);
    }
    .both.open > .side,
    .both:not(.open) > .content {
      display: none;
    }
    .back {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      justify-self: start;
      min-block-size: 2.5rem;
      margin-block-end: 0.6rem;
      padding: 0.25rem 0.8rem;
      background: var(--surface-2);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      font: inherit;
      cursor: pointer;
    }
  }
</style>
