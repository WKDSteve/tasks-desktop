<script lang="ts">
  // Questions for the self check of a learning path, proposed by ai-desktop. First the exact text that would go out is
  // shown; only the button below it sends it. The proposals come unticked; the ticked ones are written by the engine
  // (`path_questions`). Loaded only when the person opens it (PathsView). A proposal is foreign text, drawn as text.
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { ApiError, type Op } from '../lib/api';
  import type { PathDocument } from '../lib/contract';
  import { runQuestions, type Proposal, type QuestionsText } from '../lib/pathQuestions';
  import { markHidden } from '../lib/text';
  import { questionsWord, type QuestionsWord } from './pathQuestionsWords';

  let {
    app,
    doc,
    busy,
    send,
    onclose,
  }: {
    app: App;
    doc: PathDocument;
    busy: boolean;
    /** Sends the operation; resolves to whether the engine wrote it. */
    send: (op: Op) => Promise<boolean>;
    onclose: () => void;
  } = $props();
  const w = (key: QuestionsWord, params: Record<string, string | number> = {}) => questionsWord(app.lang, key, params);

  type Stage = 'loading' | 'text' | 'asking' | 'confirm' | 'choose' | 'failed';
  let stage = $state<Stage>('loading');
  let shown = $state<QuestionsText | null>(null);
  let why = $state('');
  let questions = $state<Proposal[]>([]);
  let ticked = $state<number[]>([]);
  let root: HTMLElement | undefined = $state();
  const pathId = untrack(() => doc.path.id);
  // The labels of the points as they were when the text went out: a proposal names a point by its number then.
  let labels = $state.raw(new Map<number, string>());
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

  async function load(): Promise<void> {
    void go('loading');
    try {
      const got = await app.env.hub.questionsText(pathId);
      if (!open) return;
      shown = got;
      void go('text');
    } catch (error) {
      if (open) fail(reason(error));
    }
  }

  async function ask(): Promise<void> {
    if (shown === null) return;
    void go('asking');
    labels = new Map(doc.nodes.map((n) => [n.index, n.label]));
    try {
      const outcome = await runQuestions(app.env.hub, pathId, shown.digest, {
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
      if (outcome.kind === 'questions') {
        questions = outcome.questions;
        ticked = [];
        void go('choose');
      } else {
        fail(outcome.kind === 'declined' ? w('declined') : w('failed', { why: markHidden(outcome.why) }));
      }
    } catch (error) {
      if (open) fail(reason(error));
    }
  }

  async function take(): Promise<void> {
    if (busy) {
      app.tell('error', 'write.busy');
      return;
    }
    const add = questions.filter((_, i) => ticked.includes(i)).map((q) => q.question);
    if (add.length === 0) return;
    // The version read last: the engine only adds below the questions there are, and leaves out one it has.
    if (await send({ op: 'path_questions', id: pathId, add, if_match: doc.path.etag })) onclose();
  }

  onMount(() => void load());
  onDestroy(() => {
    open = false;
    answer?.(false);
  });
</script>

<div class="questions" tabindex="-1" bind:this={root} data-path-questions>
  {#if stage === 'loading'}
    <p role="status">{w('loading')}</p>
  {:else if stage === 'text' && shown !== null}
    <p id="questions-intro">{w('intro', { have: shown.have })}</p>
    <!-- Focusable: a long text scrolls in its box, also by keyboard. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <pre translate="yes" tabindex="0" role="region" aria-label={w('text')} data-questions-text>{shown.text}</pre>
    {#if shown.private}<p class="note" data-questions-private>{w('private')}</p>{/if}
  {:else if stage === 'asking'}
    <p role="status">{w('asking')}</p>
  {:else if stage === 'confirm'}
    <p role="alert">{w('confirm')}</p>
    <span class="buttons">
      <button type="button" onclick={() => answer?.(false)}>{w('no')}</button>
      <button type="button" class="primary" onclick={() => answer?.(true)}>{w('yes')}</button>
    </span>
  {:else if stage === 'choose'}
    <fieldset data-hint={w('hint.choose')}>
      <legend>{w('choose')}</legend>
      <ul>
        {#each questions as q, i (i)}
          {@const label = q.point === undefined ? undefined : labels.get(q.point)}
          <li>
            <label>
              <input type="checkbox" value={i} bind:group={ticked} />
              <span>
                <bdi>{markHidden(q.question)}</bdi>
                {#if label !== undefined}<small><bdi>{w('point', { label: markHidden(label) })}</bdi></small>{/if}
              </span>
            </label>
          </li>
        {/each}
      </ul>
    </fieldset>
  {:else}
    <p role="alert">{why}</p>
  {/if}
  <span class="buttons">
    {#if stage === 'text' && shown !== null}
      <button type="button" class="primary" data-questions-send onclick={() => void ask()}>{w('send', { n: shown.count })}</button>
    {:else if stage === 'choose'}
      <button type="button" class="primary" data-questions-take disabled={ticked.length === 0} aria-disabled={busy ? 'true' : undefined} onclick={() => void take()}
        >{w('add', { n: ticked.length })}</button
      >
    {:else if stage === 'failed'}
      <button type="button" data-questions-again onclick={() => void load()}>{w('again')}</button>
    {/if}
    <button type="button" onclick={onclose}>{w('cancel')}</button>
  </span>
</div>

<style>
  .questions {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    max-width: 48rem;
  }
  /* Takes the focus only from code, when a button went: no ring around the whole form. */
  .questions:focus {
    outline: none;
  }
  p,
  pre,
  ul {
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
  .note,
  small {
    color: var(--muted);
  }
  small {
    display: block;
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 0;
    min-width: 0;
  }
  ul {
    list-style: none;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  label {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    overflow-wrap: anywhere;
  }
  /* The box keeps its size beside a long question. */
  label input {
    flex: none;
    margin-block: 0.1rem;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    min-height: 2rem;
    cursor: pointer;
  }
  button:disabled,
  button[aria-disabled='true'] {
    cursor: default;
    opacity: 0.6;
  }
  button.primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  @media (pointer: coarse) {
    button,
    label {
      min-height: 2.75rem;
    }
  }
</style>
