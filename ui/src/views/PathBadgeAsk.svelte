<script lang="ts">
  // A badge for one level, drawn by ai-desktop from a few words (part of the form of the levels, PathLevels). The person
  // types what it should show; the proposal is shown as a picture and taken, rejected or drawn again. Nothing is written
  // here: a taken picture goes to the form, which stores it when the levels are saved. The picture is foreign content: it
  // is only ever the source of an `<img>` (a `blob:` address that is given back), never a link and never markup.
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { ApiError } from '../lib/api';
  import { BADGE_PROMPT_MAX, drawBadge } from '../lib/pathBadge';
  import { markHidden } from '../lib/text';
  import { levelWord, type LevelWord } from './pathLevelsWords';

  let {
    app,
    path,
    level,
    onaccept,
    onclose,
  }: {
    app: App;
    /** The id of the path. */
    path: string;
    /** The number of the level, as the form counts it. */
    level: number;
    /** The person took the picture: it is the form's from here on. */
    onaccept: (file: File) => void;
    onclose: () => void;
  } = $props();
  const w = (key: LevelWord, params: Record<string, string | number> = {}) => levelWord(app.lang, key, params);
  const uid = $props.id();
  const hub = untrack(() => app.env.hub);
  const pathId = untrack(() => path);

  type Stage = 'prompt' | 'asking' | 'confirm' | 'preview' | 'answered' | 'failed';
  let stage = $state<Stage>('prompt');
  let prompt = $state('');
  let missing = $state(false);
  let why = $state('');
  let proposal = $state.raw<{ file: File; url: string } | null>(null);
  // The address of the proposal, held apart from what is drawn: state read while the component goes shows what it was
  // before the change that made it go, and the address would be given back twice.
  let held: string | null = null;
  let root: HTMLElement | undefined = $state();
  let answer: ((yes: boolean) => void) | null = null;
  let open = true;
  // Each drawing has a number: an answer that comes after the person asked again or closed belongs to nobody.
  let round = 0;

  function reason(error: unknown): string {
    const code = error instanceof ApiError ? error.code : '';
    if (code === 'ai_desktop_not_running') return w('badge.not_running');
    if (code === 'ai_desktop_too_old') return w('badge.too_old');
    return w('badge.failed', { why: markHidden(error instanceof Error ? error.message : String(error)) });
  }
  /** Let the proposal go: its address is given back, the picture is held by nobody. */
  function drop(): void {
    if (held !== null) URL.revokeObjectURL(held);
    held = null;
    proposal = null;
  }
  /** The next stage; the focus follows into it when it was in this part of the form. */
  async function go(next: Stage, focus: string): Promise<void> {
    const at = document.activeElement;
    const here = at === null || at === document.body || !!root?.contains(at);
    stage = next;
    await tick();
    if (here) (root?.querySelector<HTMLElement>(focus) ?? root)?.focus();
  }
  function fail(text: string): void {
    why = text;
    void go('failed', '[data-badge-again]');
  }

  async function draw(): Promise<void> {
    const text = prompt.trim();
    if (!text) {
      missing = true;
      document.getElementById(`${uid}-prompt`)?.focus();
      return;
    }
    missing = false;
    drop();
    const mine = ++round;
    const wanted = () => open && mine === round;
    void go('asking', '[data-badge-status]');
    try {
      const outcome = await drawBadge(
        {
          ask: (p, t) => hub.askBadge(p, t),
          job: (id) => hub.badgeJob(id),
          confirm: (id) => hub.confirmBadge(id),
          drop: (id) => hub.dropBadge(id),
          picture: (id) => hub.badgePicture(id),
        },
        pathId,
        text,
        {
          confirm: () =>
            new Promise<boolean>((resolve) => {
              void go('confirm', '[data-badge-no]');
              answer = (yes) => {
                answer = null;
                void go('asking', '[data-badge-status]');
                resolve(yes);
              };
            }),
          wanted,
        },
      );
      if (!wanted()) return;
      if (outcome.kind === 'picture') {
        held = URL.createObjectURL(outcome.file);
        proposal = { file: outcome.file, url: held };
        void go('preview', '[data-badge-accept]');
      } else if (outcome.kind === 'declined') fail(w('badge.declined'));
      else if (outcome.kind === 'no_picture') fail(w('badge.no_picture'));
      else fail(w('badge.failed', { why: markHidden(outcome.why) }));
    } catch (error) {
      if (!wanted()) return;
      // The picture was accepted or rejected in ai-desktop itself (or its file is no longer the one drawn): that is an
      // answer already given, not a failure.
      if (error instanceof ApiError && error.code === 'no_picture') void go('answered', '[data-badge-again]');
      else fail(reason(error));
    }
  }
  function accept(): void {
    if (!proposal) return;
    const { file } = proposal;
    // The form makes its own address for the picture it keeps.
    drop();
    onaccept(file);
  }
  function reject(): void {
    drop();
    onclose();
  }
  function keydown(e: KeyboardEvent): void {
    // Enter in the field draws; it never saves the levels around it.
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (stage === 'prompt' || stage === 'failed' || stage === 'answered' || stage === 'preview') void draw();
  }

  onMount(() => document.getElementById(`${uid}-prompt`)?.focus());
  onDestroy(() => {
    open = false;
    round += 1;
    answer?.(false);
    drop();
  });
</script>

<div class="badge-ask" role="group" aria-labelledby="{uid}-title" tabindex="-1" bind:this={root} data-badge-ask>
  <p class="title" id="{uid}-title">{w('badge.title', { n: level })}</p>
  <span class="field" data-hint={w('hint.badge_prompt')}>
    <label for="{uid}-prompt">{w('badge.prompt')}</label>
    <input
      id="{uid}-prompt"
      type="text"
      spellcheck="true"
      maxlength={BADGE_PROMPT_MAX}
      readonly={stage === 'asking' || stage === 'confirm'}
      aria-invalid={missing ? 'true' : undefined}
      aria-describedby="{uid}-hint{missing ? ` ${uid}-missing` : ''}"
      bind:value={prompt}
      oninput={() => (missing = false)}
      onkeydown={keydown}
      data-badge-prompt
    />
    {#if missing}<span class="missing" id="{uid}-missing">{w('badge.prompt_missing')}</span>{/if}
    <span class="hint" id="{uid}-hint">{w('badge.prompt_hint')}</span>
  </span>
  {#if stage === 'prompt'}
    <span class="buttons">
      <button type="button" class="primary" onclick={() => void draw()} data-badge-draw>{w('badge.draw')}</button>
      <button type="button" onclick={onclose} data-badge-close>{w('badge.close')}</button>
    </span>
  {:else if stage === 'asking'}
    <p role="status" tabindex="-1" data-badge-status>{w('badge.asking')}</p>
    <span class="buttons">
      <button type="button" onclick={onclose} data-badge-close>{w('badge.close')}</button>
    </span>
  {:else if stage === 'confirm'}
    <p role="alert">{w('badge.confirm')}</p>
    <span class="buttons">
      <button type="button" onclick={() => answer?.(false)} data-badge-no>{w('badge.no')}</button>
      <button type="button" onclick={() => answer?.(true)} data-badge-yes>{w('badge.yes')}</button>
    </span>
  {:else if stage === 'preview' && proposal !== null}
    <p class="visually-hidden" role="status">{w('badge.ready')}</p>
    <img class="proposal" src={proposal.url} alt={w('badge.preview', { n: level })} width="128" height="128" data-badge-preview />
    <p class="hint">{w('badge.accept_hint')}</p>
    <span class="buttons">
      <button type="button" class="primary" onclick={accept} data-badge-accept>{w('badge.accept')}</button>
      <button type="button" onclick={reject} data-badge-reject>{w('badge.reject')}</button>
      <button type="button" onclick={() => void draw()} data-badge-again>{w('badge.again')}</button>
    </span>
  {:else if stage === 'answered'}
    <p class="hint" role="status" data-badge-answered>{w('badge.answered')}</p>
    <span class="buttons">
      <button type="button" onclick={() => void draw()} data-badge-again>{w('badge.again')}</button>
      <button type="button" onclick={onclose} data-badge-close>{w('badge.close')}</button>
    </span>
  {:else}
    <p class="missing" role="alert" data-badge-failed>{why}</p>
    <span class="buttons">
      <button type="button" onclick={() => void draw()} data-badge-again>{w('badge.again')}</button>
      <button type="button" onclick={onclose} data-badge-close>{w('badge.close')}</button>
    </span>
  {/if}
</div>

<style>
  .badge-ask {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-top: 0.4rem;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
  }
  .title {
    margin: 0;
    font-weight: 600;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .hint,
  p {
    margin: 0;
  }
  .hint {
    color: var(--muted);
    font-size: 0.9em;
  }
  input[type='text'] {
    font: inherit;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.4rem;
    min-height: 2rem;
  }
  .proposal {
    width: 8rem;
    height: 8rem;
    object-fit: contain;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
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
  button.primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .missing {
    color: var(--bad);
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (pointer: coarse) {
    button,
    input[type='text'] {
      min-height: 2.75rem;
    }
  }
</style>
