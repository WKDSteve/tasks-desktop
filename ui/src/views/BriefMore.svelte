<script lang="ts">
  // What the short report measures beside the commits: the machines (`tasks.machines`, as the page Machines), the
  // version tags (from the hub's answer) and the decisions of the sessions (`tasks.decisions`).
  import type { App } from '../lib/app.svelte';
  import { briefDecisions, briefMachines, localInput, sinceDays, type Brief } from '../lib/brief';
  import { briefText, type BriefKey } from '../lib/briefTexts';
  import { markHidden } from '../lib/text';

  type Props = { app: App; from: number; to: number; releases: Brief['releases']; onDecisions: (measured: boolean) => void };
  let { app, from, to, releases, onDecisions }: Props = $props();
  const t = (key: BriefKey, params: Record<string, string | number> = {}) => briefText(app.lang, key, params);
  const when = (at: number) => new Intl.DateTimeFormat(app.lang, { dateStyle: 'medium', timeStyle: 'short' }).format(at);
  const day = (at: number) => localInput(at).slice(0, 10);
  const shown = (name: string | null) => (name === null ? t('unknown_machine') : markHidden(name));

  // undefined: not answered yet; null: could not be read.
  let machines = $state.raw<ReturnType<typeof briefMachines> | undefined>(undefined);
  let decisions = $state.raw<ReturnType<typeof briefDecisions> | undefined>(undefined);

  $effect(() => {
    if (!app.can('machines')) return;
    const query = { since: day(from), until: day(to) };
    let gone = false;
    app.machines(query).then(
      (doc) => !gone && (machines = briefMachines(doc)),
      () => !gone && (machines = null),
    );
    return () => (gone = true);
  });

  $effect(() => {
    if (!app.can('decisions')) return;
    const [a, b] = [from, to];
    const stop = new AbortController();
    app.decisions({ since: sinceDays(a, Date.now()) }, stop.signal).then(
      (doc) => {
        if (stop.signal.aborted) return;
        decisions = briefDecisions(doc, a, b);
        onDecisions(decisions !== null);
      },
      () => {
        if (stop.signal.aborted) return;
        decisions = null;
        onDecisions(false);
      },
    );
    return () => stop.abort();
  });
</script>

{#if app.can('machines')}
  <h3>{t('machines')}</h3>
  <p class="note">{t('machines_source', { from: day(from), to: day(to) })}</p>
  {#if machines === null}
    <p class="note" role="alert">{t('machines_failed')}</p>
  {:else if machines}
    <ul class="machines">
      {#each machines.machines as machine, i (i)}
        <li>
          <strong>{shown(machine.name)}</strong>: {t('finished_n', { n: machine.finished })}, {t('claims_n', { n: machine.claims.length })}
          {#if machine.claims.length}
            <ul>
              {#each machine.claims as claim (claim.id)}<li>{markHidden(claim.title)} <span class="note">({markHidden(claim.by)})</span></li>{/each}
            </ul>
          {/if}
        </li>
      {:else}
        <li class="note">{t('no_machines')}</li>
      {/each}
    </ul>
  {/if}
{/if}

<h3>{t('releases')} ({releases.length})</h3>
<p class="note">{t('releases_source')}</p>
<ul>
  {#each releases as release (`${release.id} ${release.tag}`)}
    <li>{release.repo} <strong>{release.tag}</strong> <span class="note">{when(release.at)}</span></li>
  {:else}
    <li class="note">{t('no_releases')}</li>
  {/each}
</ul>

{#if app.can('decisions')}
  <h3>{t('decisions')}{decisions ? ` (${decisions.length})` : ''}</h3>
  <p class="note">{t('decisions_source')}</p>
  {#if decisions === null}
    <p class="note" role="alert">{t('decisions_failed')}</p>
  {:else if decisions}
    <ul>
      {#each decisions as decision (decision.id)}
        <li>{markHidden(decision.title)} <span class="note">({markHidden(decision.by)}, {when(decision.at)})</span></li>
      {:else}
        <li class="note">{t('no_decisions')}</li>
      {/each}
    </ul>
    <p><button type="button" data-brief-decisions onclick={() => app.setView('decisions')}>{t('open_decisions')}</button></p>
  {/if}
{/if}

<style>
  h3,
  p,
  ul {
    margin: 0;
  }
  .note {
    color: var(--muted);
    font-size: 0.85rem;
  }
</style>
