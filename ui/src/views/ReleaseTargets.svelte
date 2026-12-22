<script lang="ts">
  // The release targets (`release:` of a plan or project) with their state as the engine found it in the tags of the
  // local checkouts (`tasks.release_state`, capability `release_state`; rule WEB-13): of the plan or project `id`, or of
  // the whole vault (`id` empty) those not tagged yet, what is due first. The second list is where a finished plan whose
  // tag is missing shows: it is in no list of open plans any more. Nothing is drawn without a target, nor by an engine
  // without the capability. Read only: a tag is made by hand.
  import type { App } from '../lib/app.svelte';
  import type { ReleaseState } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import Info from 'appkit-ui/Info.svelte';
  import { dueCount, pendingTargets, targetsOf, type ReleaseRow } from '../lib/releases';
  import { markHidden } from '../lib/text';

  let { app, id = '' }: { app: App; id?: string } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  // Asked once per state of the vault; the answer of the last state stays drawn until the one of the new state is in.
  let doc = $state.raw<ReleaseState | null>(null);
  let failed = $state(false);
  const rev = $derived(app.snapshot?.rev ?? '');
  const can = $derived(app.can('release_state'));
  $effect(() => {
    if (!can || rev === '') return;
    const abort = new AbortController();
    app
      .releaseState(abort.signal)
      .then((answer) => {
        if (abort.signal.aborted) return;
        doc = answer;
        failed = false;
      })
      .catch(() => {
        if (!abort.signal.aborted) failed = true;
      });
    return () => abort.abort();
  });

  const all = $derived(can ? (doc?.items ?? []) : []);
  const rows = $derived(id === '' ? pendingTargets(all) : targetsOf(all, id));
  const due = $derived(dueCount(rows));

  const STATES: readonly string[] = ['tagged', 'due', 'open', 'unchecked'] satisfies ReleaseRow['state'][];
  /** A state this page does not know (a newer engine) is shown as the engine names it. */
  const stateText = (state: string) => (STATES.includes(state) ? t(`release.state.${state}` as Key) : markHidden(state));
</script>

{#if can && failed && doc === null}
  <p class="muted" role="status" data-releases-failed>{t('release.failed')}</p>
{:else if rows.length > 0}
  <section class="card" aria-labelledby="releases-title-{id}" data-releases={id}>
    <div class="headline">
      <h2 class="eyebrow" id="releases-title-{id}">{t('release.title')}</h2>
      {#if due > 0}<span class="tag due" data-releases-due={due}>{t('release.due', { n: due })}</span>{/if}
      <Info hint={t('hint.plan.release')} label={t('hint.about', { what: t('release.title') })} />
    </div>
    <ul>
      {#each rows as r, i (i)}
        <li data-release="{r.repo}@{r.want}" data-state={r.state}>
          <span class="tag" class:due={r.state === 'due'}>{stateText(r.state)}</span>
          <code translate="no">{markHidden(`${r.repo}@${r.want}`)}</code>
          {#if r.state === 'tagged' && r.tag}
            <span>{t('release.tagged_as')} <code translate="no">{markHidden(r.tag)}</code></span>
          {:else if r.suggest}
            <span>{t('release.suggest')} <code translate="no">{markHidden(r.suggest)}</code></span>
          {/if}
          {#if id === ''}
            {#if r.finished}
              <span class="muted">{markHidden(r.title)}{#if r.since}{` · ${t('release.finished', { day: r.since })}`}{/if}</span>
            {:else}
              <button type="button" class="link" onclick={() => (r.kind === 'plan' ? app.openPlan(r.id) : app.openProject(r.id))}
                >{markHidden(r.title)}</button
              >
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.9rem 1rem;
  }
  .headline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin: 0 0 0.5rem;
  }
  .eyebrow {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    margin: 0;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
    padding: 0.25rem 0;
    overflow-wrap: anywhere;
  }
  .tag {
    font-size: 0.8rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 0.4rem;
  }
  .tag.due {
    border-color: var(--bad);
    color: var(--bad);
  }
  .link {
    border: 0;
    padding: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  .muted {
    color: var(--muted);
  }
</style>
