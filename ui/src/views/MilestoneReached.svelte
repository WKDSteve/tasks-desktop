<script lang="ts">
  // The congratulation on a milestone that was reached (lib/milestoneReached.svelte.ts): a small card at the lower edge
  // that stays until it is closed. Not a toast: that one is short, and it holds the way back of the very write that
  // reached the milestone. While a dialog is open nothing outside of it can be read or reached, so the look waits.
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { MilestoneEntry } from '../lib/contract';
  import { cheerOn, lookForReached } from '../lib/milestoneReached.svelte';
  import { cheerTexts, type CheerKey } from '../lib/milestoneReachedTexts';
  import { STATE_MARK } from '../lib/milestones';
  import { markHidden } from '../lib/text';
  import Lazy from './Lazy.svelte';

  /** `delay`: how long after a change the hub is asked (several changes make one look). */
  let { app, delay = 1500 }: { app: App; delay?: number } = $props();
  const t = (key: CheerKey, params: Record<string, string | number> = {}) => cheerTexts.text(app.lang, key, params);

  let news = $state.raw<MilestoneEntry[]>([]);
  let openId = $state<string | null>(null);
  let card: HTMLElement | undefined = $state();
  let shown = $state(document.visibilityState !== 'hidden');

  $effect(() => {
    // what may have reached one: the list that was read, or a write of this page (a milestone reached by hand is in no
    // figure of the tasks)
    void app.snapshot?.rev;
    void app.writes;
    if (!shown || !cheerOn(app)) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const look = async (): Promise<void> => {
      if (document.querySelector('dialog[open]') !== null) {
        timer = setTimeout(() => void look(), delay);
        return;
      }
      const found = await lookForReached(app, abort.signal);
      // known from here on, so shown whatever changed meanwhile
      if (found.length > 0) news = [...news.filter((m) => !found.some((f) => f.id === m.id)), ...found];
    };
    timer = setTimeout(() => void look(), delay);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  });

  async function close(): Promise<void> {
    const held = card?.contains(document.activeElement) === true;
    news = [];
    await tick();
    // the button that was pressed is gone: on to the page itself
    if (held) document.querySelector<HTMLElement>('main')?.focus();
  }
</script>

<svelte:document onvisibilitychange={() => (shown = document.visibilityState !== 'hidden')} />

<!-- a region of the page only while there is something in it -->
<div class="place" role={news.length > 0 ? 'region' : undefined} aria-label={news.length > 0 ? t('cheer.region') : undefined} data-milestone-reached>
  <div bind:this={card} class:card={news.length > 0}>
    <!-- always there, so that a screen reader is told when the words appear -->
    <div role="status">
      {#if news.length > 0}
        <p>
          <span class="sign" aria-hidden="true">{STATE_MARK.reached}</span>
          {t(news.length === 1 ? 'cheer.one' : 'cheer.many', { n: news.length, title: news.map((m) => markHidden(m.title)).join(', ') })}
        </p>
      {/if}
    </div>
    {#if news.length > 0}
      <div class="actions">
        {#each news as m (m.id)}
          <button type="button" onclick={() => (openId = m.id)}>{t('cheer.open', { title: markHidden(m.title) })}</button>
        {/each}
        <button type="button" onclick={() => void close()} data-milestone-reached-close>{t('cheer.close')}</button>
      </div>
    {/if}
  </div>
</div>
{#if openId !== null}
  <!-- comes with the words of the views, which are not there before a view was opened -->
  <Lazy {app} load={() => import('./MilestoneDialog.svelte')} extra={{ id: openId, onclose: () => (openId = null) }} />
{/if}

<style>
  /* Above the place of the toasts, in the middle; under them where they meet (the kit draws them at 30). */
  .place {
    position: fixed;
    inset-inline: 1rem;
    inset-block-end: 4.5rem;
    z-index: 20;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }
  .card {
    pointer-events: auto;
    max-width: min(30rem, 100%);
    max-height: 60vh;
    overflow: auto;
    box-sizing: border-box;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--accent);
    border-radius: var(--radius);
    padding: 0.7rem 1rem;
    box-shadow: var(--shadow);
  }
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .sign {
    color: var(--accent);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-block-start: 0.5rem;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font: inherit;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  @media (prefers-reduced-motion: no-preference) {
    .card {
      animation: arrive 0.3s ease-out;
    }
  }
  @keyframes arrive {
    from {
      opacity: 0;
      transform: translateY(0.75rem);
    }
  }
  @media print {
    .place {
      display: none;
    }
  }
</style>
