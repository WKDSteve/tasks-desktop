<script lang="ts" generics="Text extends PathText, Answer">
  // The frame of a form that asks ai-desktop about a learning path (PathQuestions, PathXp): first the exact text that
  // would go out is shown; only the button below it sends it. The answer is drawn by the form around it (`choose`), which
  // also writes what the person takes. Everything from ai-desktop is foreign text, drawn as text.
  import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { ApiError } from '../lib/api';
  import { runPathJob, type PathJobSteps, type PathText } from '../lib/pathJob';
  import { markHidden } from '../lib/text';
  import { askWord, type AskWord } from './pathAskWords';

  let {
    app,
    path,
    etag,
    name,
    load,
    steps,
    read,
    intro,
    send,
    asking,
    onask,
    onanswer,
    choose,
    take,
    onclose,
  }: {
    app: App;
    /** The id of the path. */
    path: string;
    /** The version of the path the page shows. */
    etag: string | undefined;
    /** Names the form in the page: `data-path-<name>`, `data-<name>-send` ... */
    name: string;
    load: (path: string) => Promise<Text>;
    steps: PathJobSteps;
    read: (draft: unknown) => Answer | null;
    /** The words above the text, on the button that sends it, and while ai-desktop thinks. */
    intro: (text: Text) => string;
    send: (text: Text) => string;
    asking: string;
    /** The text goes out now: the numbers of the answer are those of the path as it is at this moment. */
    onask: () => void;
    onanswer: (answer: Answer) => void;
    choose: Snippet;
    /** The button that takes what is chosen. */
    take: Snippet;
    onclose: () => void;
  } = $props();
  const w = (key: AskWord, params: Record<string, string | number> = {}) => askWord(app.lang, key, params);
  const mark = (part: string) => ({ [`data-${name}-${part}`]: '' });

  type Stage = 'loading' | 'text' | 'asking' | 'confirm' | 'choose' | 'failed';
  let stage = $state<Stage>('loading');
  let shown = $state.raw<Text | null>(null);
  let why = $state('');
  let root: HTMLElement | undefined = $state();
  const pathId = untrack(() => path);
  let answer: ((yes: boolean) => void) | null = null;
  let open = true;

  function reason(error: unknown): string {
    const code = error instanceof ApiError ? error.code : '';
    if (code === 'ai_desktop_not_running') return w('not_running');
    if (code === 'ai_desktop_too_old') return w('too_old');
    if (code === 'text_changed') return w('changed');
    return w('failed', { why: markHidden(error instanceof Error ? error.message : String(error)) });
  }
  /**
   * The next stage. The button that led here goes with the old one: the focus moves into the new one instead of falling
   * to the page. A person who went on elsewhere while ai-desktop was thinking keeps the focus there.
   */
  async function go(next: Stage): Promise<void> {
    const at = document.activeElement;
    const here = at === null || at === document.body || !!root?.contains(at);
    stage = next;
    await tick();
    if (here) (root?.querySelector<HTMLElement>('input[type="checkbox"]') ?? root)?.focus();
  }
  function fail(text: string): void {
    why = text;
    void go('failed');
  }

  async function fetchText(): Promise<void> {
    void go('loading');
    try {
      const got = await load(pathId);
      if (!open) return;
      shown = got;
      void go('text');
    } catch (error) {
      if (open) fail(reason(error));
    }
  }

  async function ask(): Promise<void> {
    if (shown === null) return;
    // The page shows another version than the text is of (one of them is late): the numbers of the answer would name other
    // points here.
    if (shown.etag && etag && shown.etag !== etag) {
      fail(w('changed'));
      return;
    }
    void go('asking');
    onask();
    try {
      const outcome = await runPathJob(steps, pathId, shown.digest, read, {
        confirm: () =>
          new Promise<boolean>((resolve) => {
            void go('confirm');
            answer = (yes) => {
              answer = null;
              void go('asking');
              resolve(yes);
            };
          }),
        wanted: () => open,
      });
      if (!open) return;
      if (outcome.kind === 'answer') {
        onanswer(outcome.answer);
        void go('choose');
      } else {
        fail(outcome.kind === 'declined' ? w('declined') : w('failed', { why: markHidden(outcome.why) }));
      }
    } catch (error) {
      if (open) fail(reason(error));
    }
  }

  onMount(() => void fetchText());
  onDestroy(() => {
    open = false;
    answer?.(false);
  });
</script>

<div class="ask" tabindex="-1" bind:this={root} {...{ [`data-path-${name}`]: '' }}>
  {#if stage === 'loading'}
    <p role="status">{w('loading')}</p>
  {:else if stage === 'text' && shown !== null}
    <p>{intro(shown)}</p>
    <!-- Focusable: a long text scrolls in its box, also by keyboard. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <pre translate="yes" tabindex="0" role="region" aria-label={w('text')} {...mark('text')}>{shown.text}</pre>
    {#if shown.private}<p class="note" {...mark('private')}>{w('private')}</p>{/if}
  {:else if stage === 'asking'}
    <p role="status">{asking}</p>
  {:else if stage === 'confirm'}
    <p role="alert">{w('confirm')}</p>
    <span class="buttons">
      <button type="button" onclick={() => answer?.(false)}>{w('no')}</button>
      <button type="button" class="primary" onclick={() => answer?.(true)}>{w('yes')}</button>
    </span>
  {:else if stage === 'choose'}
    {@render choose()}
  {:else}
    <p role="alert">{why}</p>
  {/if}
  <span class="buttons">
    {#if stage === 'text' && shown !== null}
      <button type="button" class="primary" {...mark('send')} onclick={() => void ask()}>{send(shown)}</button>
    {:else if stage === 'choose'}
      {@render take()}
    {:else if stage === 'failed'}
      <button type="button" {...mark('again')} onclick={() => void fetchText()}>{w('again')}</button>
    {/if}
    <button type="button" onclick={onclose}>{w('cancel')}</button>
  </span>
</div>

<style>
  .ask {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    max-width: 48rem;
  }
  /* Takes the focus only from code, when a button went: no ring around the whole form. */
  .ask:focus {
    outline: none;
  }
  p,
  pre {
    margin: 0;
  }
  pre {
    max-height: 18rem;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.5rem;
    background: var(--surface);
  }
  .note {
    color: var(--muted);
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }
  /* Also the buttons of the form around it (`take`, in `choose`): one look for all of them. */
  .ask :global(button) {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    min-height: 2rem;
    cursor: pointer;
  }
  .ask :global(button:disabled),
  .ask :global(button[aria-disabled='true']) {
    cursor: default;
    opacity: 0.6;
  }
  .ask :global(button.primary) {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  @media (pointer: coarse) {
    .ask :global(button) {
      min-height: 2.75rem;
    }
  }
</style>
