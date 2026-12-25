<script lang="ts">
  // One milestone (`tasks.milestone`): its state and day, its members in the order of its file with what each counts,
  // the members that are in it twice, and the lines of its history. Only shown; a member that can be opened leads to its
  // own page. A member the engine calls a fault (another milestone, an id of nothing) is said as one, not left out.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { MilestoneDocument } from '../lib/contract';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { percentOf, STATE_MARK, stateOf } from '../lib/milestones';
  import { markHidden } from '../lib/text';

  let { app, id, onclose }: { app: App; id: string | null; onclose: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  type Member = MilestoneDocument['members'][number];

  let dialog: HTMLDialogElement | undefined = $state();
  // kept while the dialog closes, so that it does not empty before it is gone
  let doc = $state.raw<MilestoneDocument | null>(null);
  let failed = $state(false);
  $effect(() => {
    const box = dialog;
    if (!box) return;
    if (id === null) {
      if (box.open) box.close();
      return;
    }
    const asked = id;
    const abort = new AbortController();
    failed = false;
    // read outside the effect's dependencies: the answer below must not ask again
    if (untrack(() => doc)?.milestone.id !== asked) doc = null;
    void tick().then(() => {
      if (!abort.signal.aborted && !box.open) box.showModal();
    });
    void app.milestone(asked, abort.signal).then(
      (answer) => {
        if (!abort.signal.aborted) doc = answer;
      },
      () => {
        if (!abort.signal.aborted) failed = true;
      },
    );
    return () => abort.abort();
  });

  const standing = $derived(doc === null ? null : stateOf(doc.milestone));
  const percent = $derived(doc === null ? 0 : percentOf(doc.milestone.progress));
  const twice = $derived(new Map((doc?.overlaps ?? []).map((o) => [o.id, o.via])));

  /** Whether a member has a page of its own to go to. */
  const opens = (m: Member): boolean =>
    m.kind === 'plan' || m.kind === 'project' || m.kind === 'path' || m.kind === 'meeting' || (m.kind === 'task' && m.state === 'open' && app.tasks.some((task) => task.id === m.id));

  function go(m: Member): void {
    dialog?.close();
    if (m.kind === 'plan') app.openPlan(m.id);
    else if (m.kind === 'project') app.openProject(m.id);
    else if (m.kind === 'path') app.openPath(m.id);
    else if (m.kind === 'meeting') app.openMeeting(m.id);
    else app.select(m.id);
  }

  const isFault = (m: Member): boolean => m.state === undefined;
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'milestone', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="milestone-title"
  {onclose}
  data-milestone-dialog
>
  {#if doc !== null && standing !== null}
    {@const m = doc.milestone}
    <h2 id="milestone-title">{markHidden(m.title)}</h2>
    {#if m.summary}<p class="summary">{markHidden(m.summary)}</p>{/if}
    <dl>
      <dt>{t('stats.ms.d.state')}</dt>
      <dd data-milestone-state={standing}><span aria-hidden="true">{STATE_MARK[standing]}</span> {t(`stats.ms.state.${standing}` as Key)}</dd>
      {#if m.due}
        <dt>{t('stats.ms.d.due')}</dt>
        <dd>{app.showDate(m.due)}</dd>
      {/if}
      {#if m.reached}
        <dt>{t('stats.ms.d.reached')}</dt>
        <dd>{app.showDate(m.reached)}</dd>
      {/if}
      <dt>{t('stats.ms.d.close')}</dt>
      <dd>{t(`stats.ms.close.${m.close}` as Key)}</dd>
      <dt>{t('stats.ms.d.progress')}</dt>
      <dd class="barline">
        <progress max="100" value={percent} aria-label={t('stats.ms.progress.label', { title: m.title, percent })}></progress>
        <span>{t('stats.ms.progress', { done: m.progress.done, total: m.progress.total })}</span>
      </dd>
    </dl>

    <h3 id="milestone-members">{t('stats.ms.members', { done: m.progress.members_done, n: m.progress.members })}</h3>
    {#if doc.members.length === 0}
      <p class="muted">{t('stats.ms.members.none')}</p>
    {:else}
      <ul class="members" aria-labelledby="milestone-members">
        <!-- by place, not by id: a file written by hand may name a member twice -->
        {#each doc.members as member, at (at)}
          {@const via = twice.get(member.id)}
          <li data-member={member.id} data-member-state={member.state ?? 'fault'}>
            <span class="mark" aria-hidden="true">{isFault(member) ? '⚠' : member.state === 'done' ? '✓' : '○'}</span>
            <span class="what">
              <span class="kind">{t(`stats.ms.kind.${member.kind}` as Key)}</span>
              {#if opens(member)}
                <button type="button" class="link" onclick={() => go(member)}>{markHidden(member.title ?? member.id)}</button>
              {:else}
                <span class="title">{markHidden(member.title ?? member.id)}</span>
              {/if}
            </span>
            <span class="muted">
              {#if isFault(member)}
                {t('stats.ms.member.fault')}
              {:else}
                {t(member.state === 'done' ? 'stats.ms.member.done' : 'stats.ms.member.open')}{#if Number(member.total) > 1}, {t('stats.ms.progress', { done: Number(member.done), total: Number(member.total) })}{/if}
              {/if}
              {#if via !== undefined}<span data-member-twice> · {t('stats.ms.member.twice', { via })}</span>{/if}
            </span>
          </li>
        {/each}
      </ul>
    {/if}

    {#if doc.history.length > 0}
      <h3 id="milestone-history">{t('stats.ms.history')}</h3>
      <!-- the lines are the engine's, as the file has them -->
      <ul class="history" aria-labelledby="milestone-history">
        {#each doc.history as line, i (i)}
          <li>{markHidden(line)}</li>
        {/each}
      </ul>
    {/if}
    {#if !m.valid}
      <p class="muted" data-milestone-problems>{t('stats.ms.invalid', { problem: m.problems.join('; ') })}</p>
    {/if}
  {:else if failed}
    <h2 id="milestone-title">{t('stats.ms.title')}</h2>
    <p role="alert">{t('stats.ms.one_failed')}</p>
  {:else}
    <h2 id="milestone-title">{t('stats.ms.title')}</h2>
    <p class="muted" role="status">{t('stats.ms.reading')}</p>
  {/if}
  <div class="actions">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" autofocus onclick={() => dialog?.close()} data-milestone-close>{t('stats.ms.close')}</button>
  </div>
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(36rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
    overflow-wrap: anywhere;
  }
  h3 {
    margin: 0.9rem 0 0.3rem;
    font-size: 0.95rem;
  }
  .summary {
    margin: 0 0 0.6rem;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.2rem 0.8rem;
    margin: 0;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .barline {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  progress {
    flex: 1;
    min-inline-size: 0;
    block-size: 0.6rem;
    @supports (accent-color: red) {
      accent-color: var(--accent);
    }
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.3rem;
  }
  .members li {
    display: grid;
    grid-template-columns: 1.4em 1fr;
    column-gap: 0.4rem;
    align-items: baseline;
  }
  .members .muted {
    grid-column: 2;
  }
  .what {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .kind {
    color: var(--muted);
    font-size: 0.85rem;
    margin-inline-end: 0.3rem;
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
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
  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 0.9rem;
  }
  .actions button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
</style>
