<script lang="ts">
  // The bar above the text of a document (ReportsView): the contents (its headings, each a jump) and the search in the
  // open text, with the number of hits and the way to the next and the one before. It stays at the top while the text
  // scrolls. The hits are ranges over the drawn text (lib/textFind.ts), marked with the highlights of CSS: the text of
  // the document is not touched. Where a browser has no such highlights the element of the hit it stands at gets a
  // frame instead (a selection would take the typing away from the field).
  import { onDestroy, tick } from 'svelte';
  import type { Lang } from '../lib/i18n';
  import { reportsText, type ReportsKey } from '../lib/reportsTexts';
  import { findRanges } from '../lib/textFind';

  // `text` is the element the document is drawn in; `drawn` changes whenever it is drawn anew.
  let { lang, text, drawn }: { lang: Lang; text: HTMLElement | undefined; drawn: unknown } = $props();
  const t = (key: ReportsKey, params: Record<string, string | number> = {}) => reportsText(lang, key, params);

  /** More hits than this are not counted. */
  const MOST = 1000;
  const ALL = 'report-find';
  const NOW = 'report-find-now';

  let bar = $state<HTMLElement>();
  let contents = $state<HTMLDetailsElement>();
  let headings = $state.raw<{ el: HTMLElement; label: string; depth: number }[]>([]);
  let query = $state('');
  let hits = $state.raw<Range[]>([]);
  let at = $state(-1);

  // The headings of the document itself (none in a quote or an item), without its title.
  $effect(() => {
    void drawn;
    const found = text ? [...text.querySelectorAll<HTMLElement>(':scope > .md-h')].filter((el, i) => i > 0 || el.tagName !== 'H3') : [];
    const top = Math.min(...found.map((el) => Number(el.tagName.slice(1))));
    headings = found.map((el) => ({ el, label: el.textContent.trim(), depth: Number(el.tagName.slice(1)) - top }));
  });

  $effect(() => {
    void drawn;
    const found = text ? findRanges(text, query, MOST) : [];
    // the first one from where the person reads; none below: from the start
    const line = found.length > 0 ? top() : 0;
    const first = Math.max(0, found.findIndex((range) => range.getBoundingClientRect().bottom > line));
    hits = found;
    at = found.length > 0 ? first : -1;
    if (found[first]) reveal(found[first]);
  });

  $effect(() => {
    const now = hits[at];
    if (typeof Highlight === 'undefined' || !CSS.highlights) {
      const el = now?.startContainer.parentElement;
      el?.classList.add(NOW);
      return () => el?.classList.remove(NOW);
    }
    CSS.highlights.set(ALL, new Highlight(...hits));
    const one = now ? new Highlight(now) : new Highlight();
    one.priority = 1;
    CSS.highlights.set(NOW, one);
  });

  onDestroy(() => {
    if (typeof Highlight === 'undefined') return;
    CSS.highlights?.delete(ALL);
    CSS.highlights?.delete(NOW);
  });

  /** What scrolls the text: the page, or the float the document is read in (ListContent). */
  const scroller = (): HTMLElement => bar?.closest<HTMLElement>('[data-document-room], main') ?? document.documentElement;
  /** Where the text begins to be seen: below this bar once it stands at the top. */
  const top = (): number => scroller().getBoundingClientRect().top + (bar?.offsetHeight ?? 0);

  /** Brings a place of the text into view, below this bar; one that is in view stays where it is. */
  function reveal(place: Range | HTMLElement, atTop = false): void {
    // sideways first: a wide table and a code block scroll in a box of their own
    const el = place instanceof Range ? place.startContainer.parentElement : place;
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // the element of a hit may be wider than its box (a long line of code): the hit itself has to be in it
    for (let box = el; box && box !== text; box = box.parentElement) {
      if (box.scrollWidth <= box.clientWidth) continue;
      const seen = box.getBoundingClientRect();
      const now = place.getBoundingClientRect();
      if (now.left < seen.left || now.right > seen.right) box.scrollBy({ left: now.left - seen.left - Math.max(8, (seen.width - now.width) / 2) });
    }
    const main = scroller();
    const rect = place.getBoundingClientRect();
    const view = main.getBoundingClientRect();
    if (atTop) main.scrollBy({ top: rect.top - top() - 8 });
    else if (rect.top < top() || rect.bottom > view.bottom) main.scrollBy({ top: rect.top - (top() + view.bottom) / 2 });
  }

  function step(by: 1 | -1): void {
    if (hits.length === 0) return;
    at = (at + by + hits.length) % hits.length;
    reveal(hits[at]!);
  }

  function onkey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape' && query !== '') {
      event.preventDefault();
      event.stopPropagation();
      query = '';
    }
  }

  /** The contents close with Escape, with the choice, and when the focus goes elsewhere. */
  function onContentsKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || !contents?.open) return;
    event.preventDefault();
    event.stopPropagation();
    contents.open = false;
    contents.querySelector('summary')?.focus();
  }

  function onLeave(event: FocusEvent): void {
    if (contents?.open && event.relatedTarget instanceof Node && !contents.contains(event.relatedTarget)) contents.open = false;
  }

  async function go(el: HTMLElement): Promise<void> {
    if (contents) contents.open = false;
    await tick();
    // the reading goes on at the heading, also with the keyboard and a screen reader
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    reveal(el, true);
  }

  const told = $derived(
    query.trim() === ''
      ? ''
      : hits.length === 0
        ? t('reports.find.none')
        : t(hits.length >= MOST ? 'reports.find.count_most' : 'reports.find.count', { at: at + 1, n: hits.length }),
  );
</script>

<!-- wherever the focus is (a click beside the list leaves it on the page): Escape closes the open contents first -->
<svelte:window onkeydowncapture={onContentsKey} />

<div class="tools" bind:this={bar} data-report-tools>
  {#if headings.length > 1}
    <details bind:this={contents} onfocusout={onLeave} data-report-contents>
      <summary>{t('reports.contents')}</summary>
      <nav aria-label={t('reports.contents')}>
        <ul>
          {#each headings as h, i (i)}
            <li style:padding-inline-start={`${h.depth}rem`}><button type="button" onclick={() => go(h.el)}>{h.label}</button></li>
          {/each}
        </ul>
      </nav>
    </details>
  {/if}
  <div class="find" role="search">
    <input
      type="search"
      aria-label={t('reports.find')}
      placeholder={t('reports.find')}
      data-hint={t('reports.find.hint')}
      data-report-find
      autocomplete="off"
      spellcheck="false"
      bind:value={query}
      onkeydown={onkey}
    />
    <button type="button" aria-label={t('reports.find.previous')} data-hint={t('reports.find.previous')} disabled={hits.length === 0} onclick={() => step(-1)}
      >↑</button
    >
    <button type="button" aria-label={t('reports.find.next')} data-hint={t('reports.find.next')} disabled={hits.length === 0} onclick={() => step(1)}>↓</button>
    <span class="told" role="status" data-report-found>{told}</span>
  </div>
</div>

<style>
  .tools {
    position: sticky;
    /* over the padding of the page's scroller, so that no line of the text shows above the bar */
    top: -1rem;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.8rem;
    margin-bottom: 0.6rem;
    padding: 0.4rem 0;
    background: var(--bg);
    border-bottom: 1px solid var(--line);
  }
  summary,
  .find button,
  input {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
  }
  summary,
  .find button {
    cursor: pointer;
  }
  .find button:disabled {
    cursor: default;
    opacity: 0.5;
  }
  .find {
    display: flex;
    flex: 1 1 16rem;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
  }
  input {
    flex: 0 1 18rem;
    min-width: 6rem;
  }
  .told {
    color: var(--muted);
    font-size: 0.85rem;
    white-space: nowrap;
  }
  nav {
    position: absolute;
    inset-inline: 0;
    top: 100%;
    max-width: 40rem;
    max-height: min(60vh, 30rem);
    overflow-y: auto;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow-sm);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0.3rem;
  }
  li button {
    width: 100%;
    min-height: 1.8rem;
    padding: 0.2rem 0.5rem;
    background: transparent;
    color: var(--text);
    border: 0;
    border-radius: var(--radius);
    text-align: start;
    cursor: pointer;
  }
  li button:hover {
    background: var(--surface-2);
  }
  :global(::highlight(report-find)) {
    background-color: var(--mark);
    color: var(--text);
  }
  :global(.report-find-now) {
    outline: 2px solid var(--accent);
  }
  :global(::highlight(report-find-now)) {
    background-color: var(--accent);
    color: var(--accent-text);
    text-decoration: underline;
  }
</style>
