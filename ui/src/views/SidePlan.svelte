<script lang="ts">
  // The sections of the side bar of the area Plan: the open plans and the projects, of which one is shown in the plan
  // view, and what the engine's plan warns about (of the chosen plan, or of every task).
  import Info from 'appkit-ui/Info.svelte';
  import type { App } from '../lib/app.svelte';
  import { selectionTarget } from '../lib/context';
  import { translate, type Key } from '../lib/i18n';
  import { chosenPlan, warningsOf } from '../lib/plan';
  import type { SideId } from '../lib/sideBar';
  import { markHidden } from '../lib/text';
  import SideRows from './SideRows.svelte';

  // `onopened`: a plan was opened from here (a side bar that lies over the page goes away then).
  let { app, section, onopened }: { app: App; section: SideId; onopened?: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const plans = $derived(app.snapshot?.plans ?? []);
  const planId = $derived(chosenPlan(plans, app.planChoice));
  const projectId = $derived(planId === '' && app.projects.some((p) => p.id === app.projectChoice) ? app.projectChoice : '');
  // Marked is what the plan view shows; beside another view of the area nothing is open.
  const planShown = $derived(app.view === 'plan' && projectId === '' ? planId : undefined);
  const projectShown = $derived(app.view === 'plan' && projectId !== '' ? projectId : undefined);
  const found = $derived(warningsOf(app.snapshot?.plan, app.tasks, planId === '' ? null : planId));

  /** The plan view with this plan ('': every task). In the plan view itself only the choice changes, not the place. */
  function pickPlan(id: string): void {
    app.projectChoice = '';
    app.planChoice = id;
    if (app.view !== 'plan') app.setView('plan');
    onopened?.();
  }
  function pickProject(id: string): void {
    app.openProject(id);
    onopened?.();
  }
</script>

{#if section === 'plans'}
  <SideRows
    {app}
    label={t('views.sel.plans')}
    rows={[{ id: '', title: t('plan.all') }, ...plans.map((p) => ({ id: p.id, title: markHidden(p.title), target: selectionTarget(p.title, { plans: [p.id] }) }))]}
    current={planShown}
    onpick={pickPlan}
  />
{:else if section === 'projects'}
  <SideRows
    {app}
    label={t('views.sel.projects')}
    rows={app.projects.map((p) => ({ id: p.id, title: markHidden(p.title) }))}
    current={projectShown}
    onpick={pickProject}
  />
{:else}
  <div class="warnings">
    <Info hint={t('hint.warnings')} label={t('hint.about', { what: t('plan.warnings') })} />
    <ul aria-label={t('plan.warnings')}>
      {#each found.cycles as cycle, i (i)}
        <li>{t('plan.cycle')}: <code translate="no">{markHidden(cycle.join(' → '))}</code></li>
      {/each}
      {#each found.conflict_groups as group, i (i)}
        <li>
          <code translate="no">{markHidden(group.file)}</code>
          {t('plan.same_file_named', { stage: group.stage })}
          {markHidden(group.ids.join(', '))}
          <Info hint={t('hint.same_file')} label={t('hint.about', { what: t('plan.same_file_what') })} />
        </li>
      {/each}
      {#each found.warnings as w, i (i)}
        <li><code translate="no">{markHidden(w.code)}</code> {markHidden(w.msg)}</li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .warnings {
    padding: 0 0.6rem 0.5rem;
    font-size: 0.85rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    padding: 0.35rem 0;
    border-block-end: 1px solid var(--line);
    overflow-wrap: anywhere;
  }
  li:last-child {
    border-block-end: 0;
  }
</style>
