<script lang="ts">
  // The tile "Milestones" of the statistics: every milestone of the areas the filter keeps, with what the engine says of
  // it (`tasks.milestones`): how much of it is done, whether it is reached, overdue or parked, and its day. The page
  // counts nothing; it picks a word and a mark for the state (`lib/milestones.ts`). A milestone opens its members and its
  // history (MilestoneDialog). Without the capability there is no tile.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { MilestoneEntry } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import { inReadingOrder, openCount, percentOf, STATE_MARK, stateOf } from '../lib/milestones';
  import { emptyMilestone, type MilestoneForm as Form } from '../lib/milestoneForm';
  import { markHidden } from '../lib/text';
  import MilestoneDialog from './MilestoneDialog.svelte';
  import MilestoneForm from './MilestoneForm.svelte';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const offered = $derived(app.capabilities !== null && app.can('milestones'));
  // One area or one group is asked of the engine; several names are a choice the page makes among all of them.
  const area = $derived(app.filter.areas.length > 0 ? app.finishedArea : undefined);
  const kept = $derived(app.filter.areas.length > 0 && area === undefined ? new Set(app.matchAreas) : null);

  let items = $state.raw<MilestoneEntry[] | null>(null);
  let failed = $state(false);
  let retries = $state(0);
  // the state of the vault is a reason to ask again: a member finished elsewhere moves the progress
  const askKey = $derived(`${area ?? ''}|${app.snapshot?.rev ?? ''}|${app.writes}`);
  $effect(() => {
    void askKey;
    void retries;
    if (!offered || app.phase !== 'ready') return;
    const abort = new AbortController();
    const name = untrack(() => area);
    void app.milestones(name, abort.signal).then(
      (doc) => {
        if (abort.signal.aborted) return;
        items = doc.items;
        failed = false;
      },
      () => {
        // what was read before stays where it is, under the message
        if (!abort.signal.aborted) failed = true;
      },
    );
    return () => abort.abort();
  });

  const shown = $derived(inReadingOrder((items ?? []).filter((m) => kept === null || kept.has(m.area))));
  const open = $derived(openCount(shown));

  /** The line under the title: the state in a word, and its day when it has one. */
  function when(m: MilestoneEntry): string {
    const state = stateOf(m);
    if (state === 'reached') return m.reached ? t('stats.ms.when.reached', { day: app.showDate(m.reached) }) : t('stats.ms.state.reached');
    const word = t(`stats.ms.state.${state}` as Key);
    return m.due ? t('stats.ms.when.due', { state: word, day: app.showDate(m.due) }) : t('stats.ms.when.none', { state: word });
  }

  let openId = $state<string | null>(null);
  let draft = $state.raw<Form | null>(null);
  const canMake = $derived(app.can('milestone_new') && !app.readOnly);
</script>

{#if offered && (items !== null || failed)}
  <section class="milestones" aria-labelledby="stats-milestones-title" data-milestones>
    <div class="head">
      <h3 id="stats-milestones-title">
        {t('stats.ms.title')}
        {#if shown.length > 0}<span class="sub">{t('stats.ms.count', { open, reached: shown.length - open })}</span>{/if}
      </h3>
      {#if canMake}<button type="button" class="new" onclick={() => (draft = emptyMilestone(app.writeArea ?? app.allAreaNames[0] ?? ''))} data-milestone-new>{t('stats.ms.new')}</button>{/if}
    </div>
    {#if failed}
      <p class="sub" role="alert">
        {t('stats.ms.failed')}
        <button type="button" class="link" onclick={() => (retries += 1)}>{t('stats.ms.retry')}</button>
      </p>
    {/if}
    {#if items !== null && shown.length === 0}
      <p class="sub" data-milestones-empty>{t('stats.ms.empty')}</p>
    {:else}
      <ul>
        {#each shown as m (m.id)}
          {@const state = stateOf(m)}
          {@const percent = percentOf(m.progress)}
          <li class="state-{state}" data-milestone={m.id} data-state={state}>
            <span class="mark" aria-hidden="true">{STATE_MARK[state]}</span>
            <button type="button" class="link name" data-hint={t('hint.stats.ms.open')} onclick={() => (openId = m.id)}>{markHidden(m.title)}</button>
            <span class="when" data-milestone-when>{when(m)}</span>
            <span class="barline">
              <progress max="100" value={percent} aria-label={t('stats.ms.progress.label', { title: m.title, percent })}></progress>
              <span class="sub" data-milestone-progress>{t('stats.ms.progress', { done: m.progress.done, total: m.progress.total })}</span>
            </span>
            {#if !m.valid}<span class="sub problem">{t('stats.ms.invalid', { problem: m.problems[0] ?? '' })}</span>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
  <MilestoneDialog {app} id={openId} onclose={() => (openId = null)} />
  <!-- the new one is shown at once: a slip of the pen is mended there, with Edit -->
  <MilestoneForm {app} {draft} onclose={() => (draft = null)} onsaved={(id) => (openId = id || null)} />
{/if}

<style>
  .milestones {
    margin-block-start: 0.8rem;
  }
  h3 {
    margin: 0 0 0.4rem;
    font-size: 1rem;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr));
    gap: 0.5rem;
  }
  li {
    display: grid;
    grid-template-columns: auto 1fr;
    column-gap: 0.5rem;
    row-gap: 0.15rem;
    align-items: baseline;
    min-width: 0;
    padding: 0.6rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .mark {
    grid-row: 1 / span 2;
    min-inline-size: 1.6em;
    font-size: 1.1em;
    color: var(--muted);
  }
  /* the colour repeats what the mark and the word of the state say */
  .state-reached .mark {
    color: var(--accent);
  }
  .state-overdue .mark,
  .state-overdue .when {
    color: var(--warn);
  }
  .name {
    justify-self: start;
    text-align: start;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .when {
    grid-column: 2;
    font-size: 0.85em;
    color: var(--muted);
  }
  .barline {
    grid-column: 1 / -1;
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
  .sub {
    color: var(--muted);
    font-size: 0.85em;
    font-weight: 400;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.3rem 0.5rem;
    margin-block-end: 0.4rem;
  }
  .head h3 {
    margin: 0;
  }
  .new {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.15rem 0.6rem;
    font: inherit;
    cursor: pointer;
    font-size: 0.85rem;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
    text-decoration: underline;
  }
  .problem {
    grid-column: 1 / -1;
  }
</style>
