<script lang="ts">
  // The tile "Plans" of Today (capability `plan_compare`): the plans still open, those closest to their end first, each
  // with its bar, its figures and its next ready tasks; from 90 % on a plan is marked "almost done". A plan opens in the
  // plan view, a task in its detail.
  import type { App } from '../lib/app.svelte';
  import type { PlanCompare } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import { percentText } from '../lib/numbers';
  import { openPlans, tileRows } from '../lib/planTile';
  import { markHidden } from '../lib/text';

  let { app, open }: { app: App; open: (id: string) => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const ASK_AFTER_MS = 400;
  // asked again for each state of the vault; the answer of the last one stays drawn meanwhile
  let doc = $state.raw<PlanCompare | null>(null);
  let failed = $state(false);
  const rev = $derived(app.snapshot?.rev ?? '');
  $effect(() => {
    if (rev === '') return;
    const abort = new AbortController();
    // Shortly after the list, not beside it: the web variant computes in the page, and the list and what is kept of it
    // go first (a change of the folder is read twice in quick succession there).
    const wait = setTimeout(() => {
      app
        .planCompare(abort.signal)
        .then((answer) => {
          if (abort.signal.aborted) return;
          doc = answer;
          failed = false;
        })
        .catch(() => {
          if (!abort.signal.aborted) failed = true;
        });
    }, ASK_AFTER_MS);
    return () => {
      clearTimeout(wait);
      abort.abort();
    };
  });

  const areas = $derived(app.filter.areas.length > 0 ? new Set(app.matchAreas) : null);
  const all = $derived(openPlans(doc?.plans ?? [], areas));
  const rows = $derived(tileRows(all, app.snapshot?.tasks ?? []));
  const openPlan = (id: string) => {
    app.openPlan(id);
    app.setView('plan');
  };
</script>

{#if failed}
  <p class="bad">{t('plantile.failed')}</p>
{:else if doc === null}
  <p class="muted">{t('plantile.loading')}</p>
{:else if rows.length === 0}
  <p class="muted">{t('plantile.none')}</p>
{:else}
  <ul class="plain">
    {#each rows as p (p.row.id)}
      {@const total = p.row.tasks.open + p.row.tasks.done}
      <li data-plan={p.row.id} class:almost={p.almost}>
        <button type="button" class="link" onclick={() => openPlan(p.row.id)}>{markHidden(p.row.title)}</button>
        {#if p.almost}<span class="mark">{t('plantile.almost')}</span>{/if}
        <span class="line">
          <span
            class="bar"
            role="meter"
            aria-valuemin="0"
            aria-valuemax={total}
            aria-valuenow={p.row.tasks.done}
            aria-label={t('compare.progress', { done: p.row.tasks.done, total })}
            ><span class="fill" style:width={`${Math.round(p.row.progress * 100)}%`}></span></span
          >
          <span class="muted">{percentText(app.lang, p.row.progress)} · {p.row.tasks.done}/{total}</span>
        </span>
        {#if p.next.length > 0}
          <ul class="steps" aria-label={t('plantile.next')}>
            {#each p.next as task (task.id)}
              <li><button type="button" class="link" onclick={() => open(task.id)}>{markHidden(task.title)}</button></li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ul>
  {#if all.length > rows.length}
    <p class="muted">{t('plantile.more', { n: all.length - rows.length })}</p>
  {/if}
{/if}

<style>
  .plain {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .plain > li {
    padding-block: 0.3rem;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    text-align: start;
  }
  .plain > li.almost {
    border-inline-start: 3px solid var(--ok);
    padding-inline-start: 0.5rem;
  }
  .mark {
    font-size: 0.75rem;
    font-weight: 600;
    margin-inline-start: 0.4rem;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .bar {
    display: inline-block;
    flex: 1;
    max-width: 14rem;
    height: 0.45rem;
    border-radius: 999px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--ok);
  }
  .steps {
    margin: 0.1rem 0 0;
    padding-inline-start: 1rem;
  }
</style>
