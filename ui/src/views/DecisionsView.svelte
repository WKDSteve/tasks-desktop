<script lang="ts">
  // The decisions AI sessions made by themselves (capability `decisions`), one at a time: what the session chose first,
  // then the other options with what each means. "Fits" and "Send answer" write through `decision_answer` with the
  // version read; "Later", Esc, another view and closing the page write nothing, so nothing is ever answered by putting
  // it away. A started answer is kept per decision while the page is open. Every text is foreign and drawn as text.
  // Keys: see `decisions.keys`.
  import { tick as settle, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { Decision, Decisions } from '../lib/contract';
  import type { Key } from '../lib/i18n';
  import Info from 'appkit-ui/Info.svelte';
  import { PERIODS, after, changeChoice, olderOpen, queueOf, split, type Choice, type Period } from '../lib/decisions';
  import { decisionTexts, type DecisionKey } from '../lib/decisionTexts';
  import { markHidden } from '../lib/text';

  let { app }: { app: App } = $props();
  const t = (key: DecisionKey | Key, params: Record<string, string | number> = {}) => decisionTexts.t(app.lang, key, params);

  let period = $state<Period>('');
  let area = $state('');
  let withAnswered = $state(false);
  let doc = $state.raw<Decisions | null>(null);
  let problem = $state(false);
  let asked = 0;

  async function read(): Promise<void> {
    const mine = ++asked;
    try {
      const answer = await app.decisions({ ...(area ? { area } : {}), ...(period ? { since: period } : {}) });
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
    void area;
    void period;
    if (!app.can('decisions')) return;
    untrack(() => void read());
  });

  /** The one looked at; an answered one stays reachable through "Change" while it is named here. */
  let currentId = $state<string | null>(null);
  const queue = $derived(queueOf(doc?.items ?? [], withAnswered));
  const current = $derived<Decision | undefined>((doc?.items ?? []).find((d) => d.id === currentId) ?? queue[0]);
  const position = $derived(current ? queue.findIndex((d) => d.id === current.id) + 1 : 0);
  const older = $derived(doc && period ? olderOpen(doc, area) : 0);
  const areas = $derived([...new Set([...Object.keys(doc?.open_by_area ?? {}), ...(area ? [area] : [])])].toSorted());
  const parts = $derived(current ? split(current) : null);

  type Draft = { option: number | null; text: string; follow: string };
  const EMPTY: Draft = { option: null, text: '', follow: '' };
  let drafts = $state.raw<Record<string, Draft>>({});
  let changing = $state(false);
  let conflict = $state<string | null>(null);
  let saved = $state.raw<{ id: string; title: string; follow?: string; notes: string[] } | null>(null);
  const draft = $derived(current ? (drafts[current.id] ?? EMPTY) : EMPTY);
  const choice = $derived(changeChoice(draft.option, draft.text));

  function keep(patch: Partial<Draft>): void {
    if (current) drafts = { ...drafts, [current.id]: { ...draft, ...patch } };
  }

  function go(step: number): void {
    if (!current) return;
    currentId = after(queue, current.id, step);
    changing = false;
  }

  async function openChange(): Promise<void> {
    changing = true;
    await settle();
    section?.querySelector<HTMLElement>('.change input')?.focus();
  }

  async function answer(picked: Choice, follow: string): Promise<void> {
    const decision = current;
    if (!decision || app.refusesKeyWrite()) return;
    // Where the page goes afterwards, taken before the list loses this one.
    const next = after(queue, decision.id);
    conflict = null;
    saved = null;
    const result = await app.write(
      [{ op: 'decision_answer', id: decision.id, choice: picked, ...(follow ? { follow } : {}), if_match: decision.etag }],
      { undoable: false },
    );
    const entry = result?.results[0] as { ok?: boolean; error?: { code?: string }; follow?: string; notes?: string[] } | undefined;
    if (!entry?.ok) {
      // Read again so the next try carries the version there is now; the words stay.
      if (entry?.error?.code === 'conflict') conflict = decision.id;
      currentId = decision.id;
      await read();
      return;
    }
    const { [decision.id]: _sent, ...rest } = drafts;
    drafts = rest;
    changing = false;
    saved = { id: decision.id, title: decision.title, ...(entry.follow ? { follow: entry.follow } : {}), notes: entry.notes ?? [] };
    currentId = next === decision.id ? null : next;
  }

  function send(): void {
    if (choice) void answer(choice, draft.follow.trim());
  }

  async function changeSaved(): Promise<void> {
    if (!saved) return;
    currentId = saved.id;
    saved = null;
    await openChange();
  }

  let section: HTMLElement | undefined = $state();

  function onKey(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === 'Escape') {
      if (!changing) return false;
      changing = false;
      return true;
    }
    if (event.target instanceof Element && event.target.closest('input, select, textarea')) return false;
    // CapsLock turns j into J: the case of the letter is not trusted (as in the inbox).
    const key = event.key.length === 1 && !event.shiftKey ? event.key.toLowerCase() : event.key;
    if (key === 'j' || key === 'ArrowRight') go(1);
    else if (key === 'k' || key === 'ArrowLeft') go(-1);
    else if (key === 's') go(1);
    else if (key === 'p') {
      if (!event.repeat) void answer({ ok: true }, '');
    } else if (key === 'a') void openChange();
    else if (changing && /^[1-6]$/.test(key)) {
      if (current?.options.some((o) => o.n === Number(key))) keep({ option: Number(key) });
    } else return false;
    return true;
  }

  $effect(() => {
    app.viewKeys = onKey;
    return () => {
      if (app.viewKeys === onKey) app.viewKeys = null;
    };
  });
</script>

{#snippet option(o: { n: number; text: string; effect?: string; chosen: boolean })}
  <p class="text">
    <span class="num">{o.n}</span>
    <bdi>{markHidden(o.text)}</bdi>
    {#if o.chosen}<span class="mark">{t('decisions.ticked')}</span>{/if}
  </p>
  {#if o.effect}<p class="effect"><bdi>{markHidden(o.effect)}</bdi></p>{/if}
{/snippet}

<section class="decisions" aria-label={t('nav.decisions')} bind:this={section}>
  <header class="intro">
    <div class="head">
      <h2>{t('nav.decisions')}</h2>
      <Info hint={t('hint.decisions')} label={t('hint.about', { what: t('nav.decisions') })} />
      {#if doc}<span data-open-count>{t('decisions.open', { n: doc.open_count })}</span>{/if}
    </div>
    <p class="never">{t('decisions.never')}</p>
    <p class="keys">{t('decisions.keys')}</p>
    <div class="filters">
      <label data-hint={t('decisions.hint.period')}
        >{t('decisions.period')}
        <select bind:value={period}>
          {#each PERIODS as p (p)}<option value={p}>{t(`decisions.period.${p || 'all'}`)}</option>{/each}
        </select></label
      >
      <label data-hint={t('decisions.hint.area')}
        >{t('decisions.area')}
        <select bind:value={area}>
          <option value="">{t('decisions.area.all')}</option>
          {#each areas as a (a)}<option value={a}>{a} ({doc?.open_by_area[a] ?? 0})</option>{/each}
        </select></label
      >
      <label class="check" data-hint={t('decisions.hint.answered')}><input type="checkbox" bind:checked={withAnswered} />{t('decisions.answered_too')}</label>
    </div>
    {#if older > 0}
      <p class="older" role="status">{t('decisions.older', { n: older })} <button type="button" onclick={() => (period = '')}>{t('decisions.show_all')}</button></p>
    {/if}
    {#if (doc?.incomplete.length ?? 0) > 0}
      <p class="older" role="alert">{t('decisions.incomplete', { files: markHidden(doc?.incomplete.join(', ') ?? '') })}</p>
    {/if}
    {#if saved}
      <div class="saved" role="status">
        <p>{t('decisions.saved', { title: markHidden(saved.title) })} <button type="button" data-change-saved onclick={() => void changeSaved()}>{t('decisions.change')}</button></p>
        {#if saved.follow}
          {@const follow = saved.follow}
          <p>{t('decisions.follow')}: <button type="button" class="link" onclick={() => app.reveal(follow)}>{follow}</button></p>
        {/if}
        {#each saved.notes as note, i (i)}<p><bdi>{markHidden(note)}</bdi></p>{/each}
      </div>
    {/if}
  </header>

  {#if problem}
    <p role="alert">{t('decisions.failed')}</p>
  {:else if !doc}
    <p>{t('decisions.loading')}</p>
  {:else if !current || !parts}
    <p class="empty">{t('decisions.none')}</p>
  {:else}
    <article data-decision={current.id}>
      {#if position > 0}<p class="meta">{t('decisions.position', { n: position, total: queue.length })}</p>{/if}
      <h3><bdi>{markHidden(current.title)}</bdi></h3>
      <p class="meta">
        <span translate="no">{current.area}</span> · <time datetime={current.decided}>{new Date(current.decided).toLocaleString(app.lang)}</time>
        · <bdi>{markHidden(current.by)}{current.host ? ` / ${markHidden(current.host)}` : ''}</bdi>
        {#if current.weight === 'important'}<span class="mark">{t('decisions.important')}</span>{/if}
        {#if !current.reversible}<span class="mark warn">{t('decisions.irreversible')}</span>{/if}
      </p>
      <p class="question"><bdi>{markHidden(current.question)}</bdi></p>

      {#if parts.taken}
        <div class="taken" data-taken>
          <h4>{t('decisions.taken')}</h4>
          {@render option(parts.taken)}
        </div>
      {/if}
      <h4>{t('decisions.others')}</h4>
      <ul>
        {#each parts.others as o (o.n)}<li>{@render option(o)}</li>{/each}
      </ul>
      <h4>{t('decisions.why')}</h4>
      <p class="text"><bdi>{markHidden(current.why)}</bdi></p>
      {#if current.task}
        {@const task = current.task}
        <p>{t('decisions.task')}: <button type="button" class="link" onclick={() => app.reveal(task)}>{task}</button></p>
      {/if}
      {#if current.refs.length > 0}
        <p>{t('decisions.refs')}: <bdi translate="no">{markHidden(current.refs.join(', '))}</bdi></p>
      {/if}
      {#if current.status !== 'open'}
        <p class="answered">
          {t('decisions.answer')}: <bdi>{current.status === 'ok' ? t('decisions.answer.ok') : markHidden(current.answer ?? '')}</bdi>
          {#if current.follow}
            {@const follow = current.follow}
            · {t('decisions.follow')}: <button type="button" class="link" onclick={() => app.reveal(follow)}>{follow}</button>
          {/if}
        </p>
      {/if}
      {#if conflict === current.id}<p role="alert">{t('decisions.conflict')}</p>{/if}

      {#if changing}
        <form
          class="change"
          onsubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <fieldset data-hint={t('decisions.hint.pick')}>
            <legend>{t('decisions.pick')}</legend>
            {#each current.options as o (o.n)}
              <label><input type="radio" name="pick" checked={draft.option === o.n} onchange={() => keep({ option: o.n })} /><span>{o.n} <bdi>{markHidden(o.text)}</bdi></span></label>
            {/each}
            <label><input type="radio" name="pick" checked={draft.option === null} onchange={() => keep({ option: null })} /><span>{t('decisions.pick.none')}</span></label>
          </fieldset>
          <label class="block" data-hint={t('decisions.hint.text')}>{t('decisions.text')}<textarea spellcheck="true" rows="3" value={draft.text} oninput={(event) => keep({ text: event.currentTarget.value })}></textarea></label>
          <label class="block" data-hint={t('decisions.hint.follow')}>{t('decisions.follow_title')}<input spellcheck="true" type="text" value={draft.follow} oninput={(event) => keep({ follow: event.currentTarget.value })} /></label>
          <div class="actions">
            <button type="submit" class="primary" data-send disabled={!choice || app.readOnly} aria-disabled={app.saving ? 'true' : undefined}>{t('decisions.send')}</button>
            <button type="button" onclick={() => (changing = false)}>{t('decisions.cancel')}</button>
          </div>
        </form>
      {/if}

      <div class="actions">
        <button type="button" class="primary" data-ok disabled={app.readOnly} aria-disabled={app.saving ? 'true' : undefined} onclick={() => void answer({ ok: true }, '')}>{t('decisions.ok')}</button>
        <button type="button" data-other aria-expanded={changing} disabled={app.readOnly} onclick={() => void openChange()}>{t('decisions.other')}</button>
        <button type="button" data-later onclick={() => go(1)}>{t('decisions.later')}</button>
      </div>
    </article>
  {/if}
</section>

<style>
  .decisions {
    max-width: 48rem;
    overflow-wrap: anywhere;
  }
  .head,
  .filters,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
    align-items: center;
  }
  .never,
  .keys,
  .meta,
  .effect {
    color: var(--muted);
  }
  article,
  .saved {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.75rem 1rem;
    margin-block-start: 0.75rem;
  }
  .taken {
    border-inline-start: 4px solid var(--accent);
    padding-inline-start: 0.75rem;
  }
  ul {
    padding-inline-start: 1rem;
  }
  .text,
  .question {
    white-space: pre-wrap;
  }
  .question {
    font-weight: 600;
  }
  .num {
    color: var(--muted);
    margin-inline-end: 0.4rem;
  }
  .mark {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 0.35rem;
    margin-inline-start: 0.4rem;
    font-size: 0.85em;
  }
  .warn {
    border-color: currentColor;
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    min-width: 0;
    display: grid;
    gap: 0.4rem;
  }
  fieldset label {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
  }
  .block {
    display: grid;
    gap: 0.25rem;
    margin-block: 0.5rem;
  }
  textarea,
  .block input {
    box-sizing: border-box;
    width: 100%;
  }
  .actions {
    margin-block-start: 0.75rem;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    text-decoration: underline;
  }
  @media (pointer: coarse) {
    .actions button,
    .filters select,
    fieldset label,
    .check {
      min-height: 2.75rem;
    }
  }
  @media (max-width: 30rem) {
    .actions button {
      flex: 1 1 6rem;
    }
  }
</style>
