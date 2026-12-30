<script lang="ts">
  // A list with the content of what is chosen in it beside it: Inbox, Paths, Reports with Reference works, Look up. The
  // one place that says how the two share the page and where they stop standing side by side. In a narrow window there is
  // one at a time: the list, and one level deeper the content with a button back to the list. The part that is not shown
  // is out of reach of the keyboard too (it is not drawn, but keeps what was entered in it). Side by side, the handle
  // between the two folds the list away: the content takes the whole width. Kept per view, in this browser.
  //
  // A document (`title`) can also be read without the rest: in a large float over the page, into which the content
  // itself moves (nothing typed or unfolded in it is lost) and from which it comes back, and in a window of its own
  // (`route`), which draws the content of the view alone (`app.docAlone`).
  import { tick, type Snippet } from 'svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import Toast from './Toast.svelte';

  let {
    app,
    list,
    content,
    open = $bindable(false),
    fill = false,
    title = '',
    route = null,
  }: {
    app: App;
    list: Snippet;
    content: Snippet;
    /** Narrow: the content is shown, not the list. The view sets it when something is chosen. */
    open?: boolean;
    /** Both are as high as the page and scroll for themselves; else the page scrolls and the content is a text to read. */
    fill?: boolean;
    /** The name of the document shown; '' for a content that is none (the task of the inbox), or nothing chosen. */
    title?: string;
    /** The address of the document alone; null: it has none (an entry of a folder only this page has read). */
    route?: string | null;
  } = $props();
  const t = (key: Key) => translate(app.lang, key);

  let side: HTMLElement | undefined = $state();
  let back: HTMLButtonElement | undefined = $state();
  const uid = $props.id();
  const folded = $derived(app.listsFolded.includes(app.view));

  // Chosen in the list, which then goes: the focus goes along, to the way back above the content.
  let held = false;
  $effect.pre(() => {
    held = open && (side?.contains(document.activeElement) ?? false);
  });
  $effect(() => {
    if (open && held && side && getComputedStyle(side).display === 'none') back?.focus();
  });

  let both: HTMLElement | undefined = $state();
  let box: HTMLElement | undefined = $state();
  let dialog: HTMLDialogElement | undefined = $state();
  let room: HTMLElement | undefined = $state();
  let opener: HTMLButtonElement | undefined = $state();
  let floats = $state(false);

  function float(): void {
    if (!dialog || !room || !box) return;
    room.append(box);
    floats = true;
    app.docFloats = true;
    dialog.showModal();
  }
  /** The content goes back to its place beside the list, also when the browser closed the float (Escape). */
  function dock(): void {
    if (!floats || !both || !box || !dialog) return;
    both.insertBefore(box, dialog);
    floats = false;
    app.docFloats = false;
    void tick().then(() => opener?.focus());
  }
  // The view is left with its float open (a reference to a task was followed).
  $effect(() => () => {
    app.docFloats = false;
  });

  async function toList(): Promise<void> {
    open = false;
    await tick();
    const at = side?.querySelector<HTMLElement>('[aria-current="true"]') ?? side?.querySelector<HTMLElement>('button, input, a[href]');
    at?.focus();
    at?.scrollIntoView?.({ block: 'nearest' });
  }
</script>

<div class="both" class:open class:fill class:folded class:alone={app.docAlone} data-list-content bind:this={both}>
  <div class="side" id="{uid}-list" bind:this={side} data-list-side>
    {@render list()}
  </div>
  <!-- One button that says its state and stays where it is: the focus is never lost to a part that went. -->
  <button
    type="button"
    class="handle"
    aria-expanded={!folded}
    aria-controls="{uid}-list"
    aria-label={translate(app.lang, 'list_content.list')}
    title={translate(app.lang, folded ? 'list_content.show' : 'list_content.hide')}
    data-list-handle
    onclick={() => app.foldList(app.view, !folded)}
    ><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg></button
  >
  <div class="content" bind:this={box}>
    {#if title !== '' && !floats}
      <div class="apart" data-document-apart>
        {#if app.docAlone}
          <button type="button" data-document-whole onclick={() => (app.docAlone = false)}>{t('list_content.whole')}</button>
        {:else}
          <button type="button" class="to-float" bind:this={opener} data-document-float aria-haspopup="dialog" onclick={float}>{t('list_content.float')}</button>
          {#if route !== null && app.canDetach}
            <button type="button" data-document-window onclick={() => app.openDocumentApart(route)}>{t('list_content.window')}</button>
          {/if}
        {/if}
      </div>
    {/if}
    <button type="button" class="back" bind:this={back} data-list-back onclick={() => void toList()}
      ><span aria-hidden="true">‹</span> {translate(app.lang, 'list_content.back')}</button
    >
    {@render content()}
  </div>
  <dialog
    bind:this={dialog}
    use:floating={{ kind: 'document', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
    use:closeOnBackdrop
    aria-labelledby="{uid}-float"
    data-document-dialog
    onclose={dock}
  >
    <div class="float-head">
      <h2 id="{uid}-float">{title}</h2>
      <button type="button" data-document-close onclick={() => dialog?.close()}>{t('list_content.close')}</button>
    </div>
    <div class="room" data-document-room bind:this={room}></div>
    {#if floats}<Toast {app} side="left" />{/if}
  </dialog>
</div>

<style>
  .both {
    display: grid;
    grid-template-columns: minmax(14rem, 22rem) auto minmax(0, 1fr);
    gap: 0.4rem;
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
    grid-template-columns: minmax(0, 3fr) auto minmax(0, 2fr);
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
  .handle {
    position: sticky;
    top: 0;
    display: grid;
    place-content: center;
    align-self: start;
    inline-size: 1.5rem;
    block-size: 4rem;
    padding: 0;
    background: none;
    color: var(--muted);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    cursor: pointer;
  }
  .handle:hover {
    background: var(--surface-2);
    color: var(--text);
    border-color: var(--accent);
  }
  .handle svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .handle[aria-expanded='false'] svg {
    transform: scaleX(-1);
  }
  @media (width > 52rem) {
    .folded {
      grid-template-columns: auto minmax(0, 1fr);
    }
    .folded > .side {
      display: none;
    }
  }
  .alone {
    grid-template-columns: minmax(0, 1fr);
  }
  .alone > .side,
  .alone > .handle {
    display: none;
  }
  .alone > .content {
    display: block;
    margin-inline: auto;
    inline-size: 100%;
  }
  .apart {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.4rem;
    margin-block-end: 0.4rem;
  }
  .apart button,
  .float-head button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    font: inherit;
    font-size: 0.85rem;
    cursor: pointer;
  }
  .apart button:hover,
  .float-head button:hover {
    border-color: var(--accent);
  }
  dialog {
    inline-size: min(70rem, calc(100vw - 2rem));
    block-size: calc(100dvh - 3rem);
    max-block-size: none;
    padding: 0.75rem 1.25rem;
    /* the ground of the page: what sticks in a document (the search of a report) is painted with it */
    background: var(--bg);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  .float-head {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-block-end: 0.5rem;
  }
  .float-head h2 {
    flex: 1;
    margin: 0;
    font-size: 1.1rem;
    overflow-wrap: anywhere;
  }
  .room {
    flex: 1;
    min-block-size: 0;
    overflow: auto;
    overscroll-behavior: contain;
    /* the rim is the room of the focus ring, which the box would cut */
    padding: 3px;
  }
  .room > :global(.content) {
    margin-inline: auto;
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
    .handle,
    .both.open > .side,
    .both:not(.open, .alone) > .content {
      display: none;
    }
    /* The content has the whole window already. */
    .to-float {
      display: none;
    }
    .both:not(.alone) > .content > .back {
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
