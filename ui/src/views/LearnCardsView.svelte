<script module lang="ts">
  import type { App as Page } from '../lib/app.svelte';
  import type { Run as KeptRun } from '../lib/learnCards';

  // The run left open when the view went (the person looked something up in the path): it goes on where it was, on the
  // same day. Per page state, never written anywhere.
  const kept = new WeakMap<Page, { day: string; run: KeptRun }>();
</script>

<script lang="ts">
  // The question cards of the tab Lernpläne: the questions of the self checks answered one after the other. A card shows
  // the question alone; the answer to compare with is put into the page only when the person asks for it, and only then
  // can they say whether they knew it. Which questions are due and when one comes again is the engine's
  // (`tasks.learn_questions`, `question_answer`; WEB-13). Question and answer are untrusted Markdown (reader of the kit).
  // A run keeps its questions as they were at its start; the list is read again when it ends.
  import { onDestroy, tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { Key } from '../lib/i18n';
  import type { LearnQuestions } from '../lib/contract';
  import Info from 'appkit-ui/Info.svelte';
  import Blocks from 'appkit-ui/Blocks.svelte';
  import { parseMarkdown } from 'appkit-ui/markdown';
  import LearnScopeNote from './LearnScopeNote.svelte';
  import { scopeOf } from '../lib/learnScope';
  import { markHidden } from '../lib/text';
  import { labelText } from '../lib/paths';
  import { learnCardsTexts, type LearnCardsKey } from '../lib/learnCardsTexts';
  import { answeredOn, changeRun, countRun, dueQuestions, givenOf, newQuestions, newRun, nextDay, type Question, type Run, type RunCount } from '../lib/learnCards';

  let { app }: { app: App } = $props();
  const t = (key: LearnCardsKey | Key, params: Record<string, string | number> = {}) => learnCardsTexts.t(app.lang, key, params);

  const usable = $derived(app.can('learn_questions'));
  let doc = $state<LearnQuestions | null>(null);
  let problem = $state(false);
  let summary = $state<RunCount | null>(null);
  const left = untrack(() => kept.get(app));
  let run = $state<Run | null>(left && left.day === untrack(() => app.today) ? left.run : null);
  onDestroy(() => {
    if (run) kept.set(app, { day: app.today, run: $state.snapshot(run) });
    else kept.delete(app);
  });

  const scope = $derived(scopeOf(app));
  const asking = $derived(JSON.stringify(scope.query));
  const running = $derived(run !== null);
  // Each question has a number: an answer that comes after another was asked is dropped.
  let asked = 0;
  async function read(): Promise<void> {
    const mine = ++asked;
    try {
      const answer = await app.learnQuestions({ all: true, ...scope.query });
      if (mine !== asked) return;
      doc = answer;
      problem = false;
    } catch {
      if (mine === asked) problem = true;
    }
  }
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void asking;
    if (!usable || running) return;
    untrack(() => void read());
  });

  const items = $derived(scope.keep(doc?.items ?? []));
  const paths = $derived(scope.keep(doc?.paths ?? []));
  const due = $derived(dueQuestions(items));
  const fresh = $derived(paths.filter((p) => p.new > 0));
  const today = $derived(doc ? answeredOn(items, doc.today) : []);
  const next = $derived(nextDay(paths));

  const card = $derived(run?.cards[run.at] ?? null);
  const last = $derived(run !== null && run.at === run.cards.length - 1);

  let root: HTMLElement | undefined = $state();
  async function focusOn(selector: string): Promise<void> {
    await tick();
    root?.querySelector<HTMLElement>(selector)?.focus();
  }

  function start(chosen: Run): void {
    if (chosen.cards.length === 0) return;
    summary = null;
    run = chosen;
    void focusOn('[data-card]');
  }
  async function begin(path: string): Promise<void> {
    let from: readonly Question[] = items;
    // The list was cut: the questions of this path are asked for apart.
    if (doc?.truncated) {
      try {
        from = (await app.learnQuestions({ path, all: true })).items;
      } catch {
        problem = true;
        return;
      }
    }
    start(newRun(newQuestions(from, path)));
  }

  function reveal(): void {
    if (!card || card.revealed) return;
    card.revealed = true;
    void focusOn('[data-compare]');
  }

  function answer(known: boolean): void {
    if (!run || !card) return;
    if (app.saving) {
      app.tell('error', 'write.busy');
      return;
    }
    const mine = card;
    const { path, key } = card.question;
    void app.write([{ op: 'question_answer', id: path, key, known }], {
      undoable: false,
      onAnswer: (result) => {
        const given = givenOf(result.results[0], key);
        if (!given) return false;
        mine.given = given;
        // The card says what came of it; the next step gets the focus, unless the person went on already.
        if (mine === card) void focusOn('[data-next]');
        return true;
      },
    });
  }

  function go(step: 1 | -1): void {
    if (!run) return;
    const to = run.at + step;
    if (to < 0) return;
    if (to >= run.cards.length) {
      end();
      return;
    }
    run.at = to;
    void focusOn('[data-card]');
  }
  function end(): void {
    if (!run) return;
    summary = countRun(run);
    run = null;
    // What was read before the run is out of date: nothing of it shows until it is read again.
    doc = null;
    void focusOn('h2');
  }
</script>

<section class="learncards" aria-labelledby="learncards-title" bind:this={root}>
  <header class="head">
    <h2 id="learncards-title" tabindex="-1">{t('nav.learncards')}</h2>
    <Info hint={t('learncards.intro')} label={t('hint.about', { what: t('nav.learncards') })} />
  </header>

  <!-- Outside the branches: a reader tells a change of a status that was there, not one that comes with its text. -->
  <p role="status" data-summary>{summary ? t('learncards.summary', { ...summary }) : ''}</p>

  {#if !usable}
    <p class="muted" role="note">{t('learncards.no_engine')}</p>
  {:else if run && card}
    <!-- Named by its place and its question: a reader says both when the card gets the focus. -->
    <article class="card" data-card tabindex="-1" aria-labelledby="learncards-at learncards-question">
      <p class="muted" id="learncards-at">{t('learncards.at', { n: run.at + 1, total: run.cards.length })}</p>
      <p class="muted">
        {markHidden(card.question.title)}{#if card.question.path_done}{' '}({t('learncards.path_done')}){/if}
      </p>
      <div class="question" id="learncards-question"><Blocks blocks={parseMarkdown(card.question.text)} headingBase={3} /></div>

      <label class="own" data-hint={t('learncards.hint.own')}
        >{t('learncards.own')}
        <textarea
          rows="4"
          spellcheck="true"
          bind:value={card.draft}
          onkeydown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
              e.preventDefault();
              reveal();
            }
          }}></textarea></label
      >
      {#if !card.revealed}
        <div class="row">
          <button type="button" class="primary" data-reveal onclick={reveal}>{t('learncards.compare')}</button>
          <span class="muted">{t('learncards.compare_key')}</span>
        </div>
      {:else}
        <div class="compare" data-compare role="group" tabindex="-1" aria-labelledby="learncards-answer">
          <h3 id="learncards-answer">{t('learncards.answer')}</h3>
          {#if card.question.answer}
            <div class="prose"><Blocks blocks={parseMarkdown(card.question.answer)} headingBase={4} /></div>
          {:else}
            <p>{t('learncards.no_answer')}</p>
          {/if}
          <button type="button" class="link" onclick={() => card && app.openPath(card.question.path)}
            >{t('learncards.open_path', { path: markHidden(card.question.title) })}</button
          >
        </div>
        {#if app.readOnly}
          <p class="muted" role="note">{t('learncards.read_only')}</p>
        {:else}
          <div class="row" role="group" aria-labelledby="learncards-how">
            <span id="learncards-how">{t('learncards.how')}</span>
            <button type="button" data-known aria-pressed={card.given?.known === true} onclick={() => answer(true)}
              ><span aria-hidden="true">✓</span> {t('learncards.known')}</button
            >
            <button type="button" data-missed aria-pressed={card.given?.known === false} onclick={() => answer(false)}
              ><span aria-hidden="true">✕</span> {t('learncards.missed')}</button
            >
          </div>
        {/if}
      {/if}
      <p class="again" role="status" data-again>{card.given ? t('learncards.again', { day: app.showDate(card.given.due) }) : ''}</p>
      <footer class="row">
        {#if run.at > 0}<button type="button" data-back onclick={() => go(-1)}>{t('learncards.back')}</button>{/if}
        <button type="button" class:primary={card.given !== null} data-next onclick={() => go(1)}
          >{t(last ? 'learncards.finish' : card.given || (app.readOnly && card.revealed) ? 'learncards.next' : 'learncards.skip')}</button
        >
        {#if !last}<button type="button" class="link" data-stop onclick={end}>{t('learncards.stop')}</button>{/if}
      </footer>
    </article>
  {:else}
    {#if problem}
      <p role="alert">{t('learncards.failed')} <button type="button" onclick={() => void read()}>{t('learncards.retry')}</button></p>
    {/if}
    {#if !doc}
      {#if !problem}<p class="muted" role="status">{t('learncards.reading')}</p>{/if}
    {:else}
      {#if doc.incomplete.length > 0}
        <p class="muted" role="note">{t('learncards.incomplete', { list: doc.incomplete.map(markHidden).join(', ') })}</p>
      {/if}
      {#if paths.length === 0}
        {#if scope.active}
          <LearnScopeNote {app} {scope} />
        {:else}
          <div class="box" data-none>
            <p><strong>{t('learncards.none')}</strong></p>
            <p>{t('learncards.none_how')}</p>
            <button type="button" onclick={() => app.setView('paths')}>{t('learncards.to_paths')}</button>
          </div>
        {/if}
      {:else}
        <div class="box" data-due={due.length}>
          <p>
            <strong>{due.length === 0 ? t('learncards.due_none') : due.length === 1 ? t('learncards.due_one') : t('learncards.due', { n: due.length })}</strong>
            {#if due.length === 0 && next}{t('learncards.next_day', { day: app.showDate(next) })}{/if}
          </p>
          {#if due.length > 0}
            <button type="button" class="primary" data-start onclick={() => start(newRun(due))}>{t('learncards.start')}</button>
          {/if}
        </div>
        {#if fresh.length > 0}
          <h3 id="learncards-new">{t('learncards.new')}</h3>
          <p class="muted">{t('learncards.new_how')}</p>
          <ul aria-labelledby="learncards-new">
            {#each fresh as p (p.path)}
              <li data-new={p.path}>
                <span class="grow">{markHidden(p.title)}{#if p.path_done}{' '}<span class="muted">({t('learncards.path_done')})</span>{/if}</span>
                <span class="muted">{p.new === 1 ? t('learncards.new_count_one') : t('learncards.new_count', { n: p.new })}</span>
                <button type="button" aria-label={t('learncards.begin_of', { path: markHidden(p.title) })} onclick={() => void begin(p.path)}>{t('learncards.begin')}</button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if today.length > 0}
          <h3 id="learncards-today">{t('learncards.today')}</h3>
          <ul aria-labelledby="learncards-today">
            {#each today as q (`${q.path}#${q.index}`)}
              <li data-today={q.key}>
                <div class="grow"><Blocks blocks={parseMarkdown(q.text)} headingBase={3} /></div>
                <span class="muted">{t(q.known ? 'learncards.known' : 'learncards.missed')}</span>
                {#if !app.readOnly}
                  <button type="button" aria-label={t('learncards.change_of', { question: markHidden(labelText({ label: q.text })) })} onclick={() => start(changeRun(q))}>{t('learncards.change')}</button>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
    {/if}
  {/if}
</section>

<style>
  .learncards {
    max-inline-size: var(--reading-width);
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0.5rem 0;
  }
  .head,
  .row,
  li {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  h2,
  h3,
  p {
    margin: 0;
  }
  h3 {
    font-size: 1rem;
  }
  .muted {
    color: var(--muted);
  }
  .card,
  .box {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.75rem;
    padding: 1rem;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .box {
    align-items: flex-start;
  }
  .question {
    font-size: 1.15rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .own {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  textarea {
    font: inherit;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.4rem;
    inline-size: 100%;
    max-inline-size: 100%;
    box-sizing: border-box;
  }
  .compare {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    padding-inline-start: 0.75rem;
    border-inline-start: 3px solid var(--accent);
    overflow-wrap: anywhere;
  }
  [tabindex='-1']:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .grow {
    flex: 1 1 14rem;
    overflow-wrap: anywhere;
  }
  button:not(.link) {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    min-height: 2rem;
    font: inherit;
    cursor: pointer;
  }
  button.primary,
  button[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
    text-decoration: underline;
    text-align: start;
  }
  @media (forced-colors: active) {
    button[aria-pressed='true'] {
      outline: 2px solid Highlight;
    }
  }
</style>
