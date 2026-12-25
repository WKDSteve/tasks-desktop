<script lang="ts">
  import { contextTarget } from 'appkit-ui/contextmenu';
  import { selectionTarget, taskTarget } from '../lib/context';
  // The plan, read only: what can be worked on at once (a stage), what holds
  // the rest up (the critical path) and what the plan warns about.
  import type { App } from '../lib/app.svelte';
  import { formatNumber, hintOf, labelOf, translate, type Key } from '../lib/i18n';
  import Info from 'appkit-ui/Info.svelte';
  import { TIP_ID } from 'appkit-ui/tooltip';
  import { stagesLegend } from '../lib/legend';
  import { chosenPlan, criticalIds, dropsChoice, firstTasks, phaseCounts, planEmptyKey, stagesOf, warningsOf } from '../lib/plan';
  import { markHidden } from '../lib/text';
  import { shownStatus } from '../lib/claims';
  import { statusTags } from '../lib/statusTags';
  import { narrows } from '../lib/filter';
  import ViewFilter from './ViewFilter.svelte';
  import MarkAll from './MarkAll.svelte';
  import MarksNote from './MarksNote.svelte';
  import { markGesture } from '../lib/markDom';
  import GraphPanel from './GraphPanel.svelte';
  import PlanFinished from './PlanFinished.svelte';
  import PlanPaths from './PlanPaths.svelte';
  import ReleaseTargets from './ReleaseTargets.svelte';
  import FoldButton from './FoldButton.svelte';
  import ExportMenu from './ExportMenu.svelte';
  import PlanGraph from './PlanGraph.svelte';
  import ProjectPage from './ProjectPage.svelte';
  import ClosePanel from './ClosePanel.svelte';
  import PlanCompare from './PlanCompare.svelte';
  import AddTasksDialog from './AddTasksDialog.svelte';
  import PlanFiles from './PlanFiles.svelte';
  import type { AddTarget } from '../lib/picker';
  import { projectOfPlan } from '../lib/projects';
  import { shownIcon } from '../lib/icons';
  import ItemCover from './ItemCover.svelte';
  import ItemIcon from './ItemIcon.svelte';
  import { allButtonFold, foldOf, withAll, withFold } from '../lib/fold';
  import { contributions } from '../lib/touches';

  let { app }: { app: App } = $props();
  /** What the choice of the plan is for the context menu: the plan, opened as a view. */
  function planTarget() {
    const plan = plans.find((p) => p.id === planId);
    return plan ? selectionTarget(plan.title, { plans: [plan.id] }) : undefined;
  }
  const t = (key: Key, params: Record<string, string | number> = {}) =>
    translate(app.lang, key, params);

  const snapshot = $derived(app.snapshot);
  const plans = $derived(snapshot?.plans ?? []);
  // A plan that is gone (a change of the vault) is not kept chosen.
  const planId = $derived(chosenPlan(plans, app.planChoice));
  // The project page stands where the stages are while a project and no plan is chosen; a project that is gone is none.
  const projects = $derived(app.projects);
  const projectId = $derived(planId === '' && projects.some((p) => p.id === app.projectChoice) ? app.projectChoice : '');
  // Over a plan of a project: the trail "project › plan".
  const planProject = $derived(projectOfPlan(projects, plans.find((p) => p.id === planId)));
  const currentPlan = $derived(plans.find((p) => p.id === planId));
  const stages = $derived(stagesOf(app.shown, planId === '' ? null : planId));
  // The first tasks are drawn at once and the rest in the frames after, like the list: a plan of two thousand tasks
  // is not one block of work between the click and the first stage (measured: 50 ms for 600, 150 ms for 2000).
  const FIRST = 200;
  const STEP = 400;
  // How far the drawing has grown, and for which plan: the limit is a function of the plan, so another plan starts
  // from the first tasks at once and never from the number the last one had grown to (an effect that reset it would
  // run after the first draw of the new plan, which would then be drawn with the old number).
  let grown = $state({ plan: '', n: FIRST });
  const limit = $derived(grown.plan === planId ? grown.n : FIRST);
  const total = $derived(stages.reduce((n, s) => n + s.tasks.length, 0));
  const drawn = $derived(firstTasks(stages, limit));
  // A stage is remembered by its number; the tasks of a cycle have none. The button for all of them takes every stage
  // of the plan, also the ones the next frames are still to draw.
  const stageKey = (n: number | null): string => (n === null ? 'cycle' : String(n));
  const stageKeys = $derived(stages.map((s) => stageKey(s.stage)));
  const allFold = $derived(allButtonFold(app.folds.plan, stageKeys));
  $effect(() => {
    if (limit >= total) return;
    const plan = planId;
    const frame = requestAnimationFrame(() => {
      grown = { plan, n: Math.min(total, limit + STEP) };
    });
    return () => cancelAnimationFrame(frame);
  });
  const critical = $derived(criticalIds(snapshot?.plan));
  const phases = $derived(
    phaseCounts(
      app.tasks,
      plans.find((p) => p.id === planId),
    ),
  );
  const summary = $derived(snapshot?.plan.summary);
  const path = $derived(snapshot?.plan.critical_path);
  const estimate = $derived(snapshot?.estimate);
  const titles = $derived(new Map(app.tasks.map((x) => [x.id, x.title] as const)));
  // The chosen plan finished by hand: a plan without tasks (or with only finished ones) never finishes by itself, and a
  // plan in no project has no project page to do it on.
  const chosen = $derived(plans.find((p) => p.id === planId));
  const canClose = $derived(chosen !== undefined && app.can('plan_close') && !app.readOnly);
  let closing = $state('');
  const closingShown = $derived(closing !== '' && closing === planId);
  const names = $derived(new Map([...titles, ...plans.map((p) => [p.id, p.title] as const)]));
  // Adding tasks to the chosen plan (or one of its phases): the choice of open tasks (`AddTasksDialog`).
  const canAdd = $derived(chosen !== undefined && !app.readOnly);
  let adding = $state<AddTarget | null>(null);
  function addTo(phase?: string): void {
    if (!chosen) return;
    adding = { kind: 'plan', id: chosen.id, areas: chosen.areas, ...(phase !== undefined ? { phase } : {}) };
  }

  // A chosen plan or project that is gone (a change of the vault) is dropped, so the select agrees: only once the vault
  // is read as it is now (`dropsChoice`), not before the first snapshot nor from an older one of the cache.
  const read = $derived(snapshot ? { fresh: app.cachedAt === null } : null);
  $effect(() => {
    if (dropsChoice(app.planChoice, plans.map((p) => p.id), read)) app.planChoice = '';
  });
  $effect(() => {
    if (dropsChoice(app.projectChoice, projects.map((p) => p.id), read)) app.projectChoice = '';
  });

  function open(id: string): void {
    app.peek(id);
  }

  // What the six counters mean, in one text for the button that can be reached with the keyboard.
  const STATES = ['ready', 'decision', 'waiting', 'stuck', 'freed', 'parked'] as const;
  const statesLegend = $derived(
    STATES.map((s) => `${labelOf(app.lang, 'state', s)}: ${hintOf(app.lang, 'hint.state', s)}`).join('\n'),
  );
  const daysText = (days: number): string =>
    t(days === 1 ? 'plan.day' : 'plan.days', { days: formatNumber(app.lang, days) });

  // What the chosen plan plays into and what plays into it (capability `touches`): never a membership, so neither is
  // in the stages or the progress. The contributions are the open tasks the engine's `touched_by` names.
  const touching = $derived(app.can('touches') && chosen !== undefined ? chosen : undefined);
  const contributed = $derived(contributions(touching, app.tasks));
  const planTitle = (id: string): string => plans.find((p) => p.id === id)?.title ?? id;
  /** Show another plan of the chips; one that is not open any more (not in the snapshot) is not offered. */
  function showPlan(id: string): void {
    app.planChoice = id;
    app.projectChoice = '';
  }
  let contributionsEl: HTMLElement | undefined = $state();

  const narrowed = $derived(warningsOf(snapshot?.plan, app.tasks, planId === '' ? null : planId));
  const warnings = $derived(narrowed.warnings);
  const cycles = $derived(narrowed.cycles);
  const sameFile = $derived(narrowed.conflict_groups);
</script>

<div class="plan">
  <ViewFilter {app} view="plan" />
  <MarksNote {app} />
  {#if planProject}
    <nav class="trail" aria-label={t('project.trail')}>
      <button type="button" class="link" onclick={() => app.openProject(planProject.id)}>{markHidden(planProject.title)}</button>
      <span aria-hidden="true">›</span>
      {#if currentPlan}<ItemIcon {app} shown={shownIcon({ kind: 'plan', id: currentPlan.id, icon: currentPlan.icon })} />{/if}
      <span aria-current="page">{markHidden(currentPlan?.title ?? planId)}</span>
    </nav>
  {/if}
  {#if currentPlan?.cover && currentPlan.folder}
    <ItemCover {app} kind="plan" id={currentPlan.id} file={currentPlan.cover} title={currentPlan.title} />
  {/if}
  {#if !snapshot}
    <p class="muted">{t('state.loading')}</p>
  {:else if projectId !== ''}
    <ProjectPage {app} {projectId} />
  {:else}
    <section class="card head" aria-label={t('plan.summary')}>
      <div class="chips">
        {#if summary}
          {#each [['ready', summary.ready], ['decision', summary.decision], ['waiting', summary.waiting], ['stuck', summary.stuck], ['freed', summary.freed], ['parked', summary.parked]] as [state, n] (state)}
            <span class="chip" data-hint={hintOf(app.lang, 'hint.state', String(state))}
              ><strong>{n}</strong> {labelOf(app.lang, 'state', String(state))}</span
            >
          {/each}
          <Info hint={statesLegend} label={t('hint.about', { what: t('plan.counters') })} />
        {/if}
      </div>
      <div class="toolbar">
        <!-- The same words as the search of the list (one filter for every view): the stages narrow to them. -->
        <input spellcheck="false"
          type="search"
          class="plan-search"
          data-hint={t('hint.ui.list.search')}
          placeholder={t('list.search')}
          aria-label={t('list.search')}
          value={app.filter.query}
          oninput={(e) => app.setQuery(e.currentTarget.value)}
          onkeydown={(e) => {
            // An open hint of the field takes this Escape alone (the kit closes it, on the document).
            const hintOpen = (e.currentTarget.getAttribute('aria-describedby') ?? '').split(' ').includes(TIP_ID);
            if (e.key === 'Escape' && !e.isComposing && !hintOpen && app.filter.query !== '') {
              e.preventDefault();
              app.setQuery('');
            }
          }}
        />
        {#if plans.length > 0}
          <label
            class="plan-select"
            data-hint={t('hint.ui.plan.select')}
            use:contextTarget={planTarget()}
          >
            <span>{t('plan.which')}</span>
            <select
              value={app.planChoice}
              onchange={(e) => {
                app.planChoice = e.currentTarget.value;
                app.projectChoice = '';
              }}
            >
              <option value="">{t('plan.all')}</option>
              {#each plans as p (p.id)}
                <option value={p.id}>{markHidden(p.title)}</option>
              {/each}
            </select>
          </label>
        {/if}
        {#if projects.length > 0}
          <label class="project-select" data-hint={t('hint.ui.project.select')}>
            <span>{t('project.which')}</span>
            <select value="" onchange={(e) => app.openProject(e.currentTarget.value)}>
              <option value="">{t('project.none')}</option>
              {#each projects as p (p.id)}
                <option value={p.id}>{markHidden(p.title)}</option>
              {/each}
            </select>
          </label>
        {/if}
        <div class="display" role="group" aria-label={t('plan.display')}>
          {#each ['stages', 'graph', 'compare'] as const as display (display)}
            <button type="button" aria-pressed={app.planDisplay === display} onclick={() => app.setPlanDisplay(display)}
              >{t(`plan.display.${display}`)}</button
            >
          {/each}
        </div>
        {#if canAdd}
          <button type="button" class="newplan" data-add="plan" data-hint={t('hint.ui.plan.add')} disabled={app.saving} onclick={() => addTo()}
            >{t('add.button')}</button
          >
        {/if}
        {#if app.aiFeatures && chosen && !app.readOnly}
          <button type="button" class="newplan" data-hint={t('hint.ui.plan.split')} onclick={() => app.openSplit(chosen.id)}
            >{t('plan.split')}</button
          >
        {/if}
        {#if canClose && chosen}
          <button type="button" class="newplan" data-hint={t('hint.ui.plan.close')} aria-expanded={closingShown} onclick={() => (closing = chosen.id)}
            >{t('plan.close')}</button
          >
        {/if}
        <button type="button" class="newplan" data-hint={t('hint.ui.plan.new')} disabled={!app.can('plan_new')} onclick={() => app.openPlanWizard()}>{t('plan.new.button')}</button>
        {#if app.can('project_new')}
          <button type="button" class="newplan" data-hint={t('hint.ui.project.new')} onclick={() => app.openPlanWizard('project')}>{t('project.new.button')}</button>
        {/if}
        <ExportMenu {app} />
      </div>
      {#if closingShown && chosen}
        <ClosePanel {app} kind="plan" id={chosen.id} title={chosen.title} {names} label={t('plan.close')} onclose={() => (closing = '')} />
      {/if}
      {#if phases.length > 0}
        <p class="phases">
          <span class="label">{t('plan.phases')}</span>
          {#each phases as ph (ph.phase)}<span class="chip soft" data-phase={ph.phase}
              >{markHidden(ph.phase)}: {ph.n}{#if canAdd}<button
                  type="button"
                  class="add-phase"
                  data-hint={t('hint.ui.plan.add_phase')}
                  aria-label={t('add.phase', { phase: ph.phase })}
                  disabled={app.saving}
                  onclick={() => addTo(ph.phase)}>+</button
                >{/if}</span
            >{/each}
          <Info hint={t('hint.phases')} label={t('hint.about', { what: t('plan.phases') })} />
        </p>
      {/if}
      {#if touching && (touching.touches || touching.touched_by)}
        <div class="touches" data-touches>
          {#if touching.touches}
            <p class="phases" data-touches-out>
              <span class="label">{t('plan.touches')}</span>
              {#each touching.touches as id (id)}
                <button type="button" class="chip link-chip" data-plan={id} disabled={!plans.some((p) => p.id === id)}
                  aria-label={t('plan.touches.open', { plan: planTitle(id) })} onclick={() => showPlan(id)}>{markHidden(planTitle(id))}</button>
              {/each}
            </p>
          {/if}
          {#if touching.touched_by}
            <p class="phases" data-touches-in>
              <span class="label">{t('plan.touched_by')}</span>
              {#each touching.touched_by.plans as id (id)}
                <button type="button" class="chip link-chip" data-plan={id} disabled={!plans.some((p) => p.id === id)}
                  aria-label={t('plan.touches.open', { plan: planTitle(id) })} onclick={() => showPlan(id)}>{markHidden(planTitle(id))}</button>
              {/each}
              <button type="button" class="chip link-chip" data-touched-open={touching.touched_by.open} disabled={contributed.length === 0}
                onclick={() => {
                  contributionsEl?.scrollIntoView({ block: 'nearest' });
                  contributionsEl?.focus();
                }}>{t('plan.touched_open', { n: touching.touched_by.open })}</button>
            </p>
          {/if}
          <Info hint={t('hint.plan.touches')} label={t('hint.about', { what: t('plan.touched_by') })} />
        </div>
      {/if}
      {#if chosen?.learning_paths}<PlanPaths {app} paths={chosen.learning_paths} />{/if}
      {#if planId !== ''}
        <PlanFiles {app} kind="plan" id={planId} />
        <p class="muted">{t('plan.whole_vault')}</p>
      {/if}
      {#if estimate}
        <p class="muted">
          {t('plan.estimate', {
            n: estimate.n_with_effort,
            total: estimate.tasks,
            days: formatNumber(app.lang, estimate.days),
          })}
          <Info hint={t('hint.estimate')} label={t('hint.about', { what: t('plan.estimate_what') })} />
        </p>
      {/if}
    </section>

    <ReleaseTargets {app} id={planId} />

    {#if path && path.path.length > 0}
      <section class="card" aria-label={t('plan.critical')}>
        <div class="headline">
          <h2 class="eyebrow" data-hint={t('hint.critical')}>{t('plan.critical')}: {daysText(path.days)}</h2>
          <Info hint={t('hint.critical')} label={t('hint.about', { what: t('plan.critical') })} />
        </div>
        <ol class="path">
          {#each path.path as id (id)}
            <li>
              <button type="button" class="link" onclick={() => open(id)}
                >{markHidden(titles.get(id) ?? id)}</button
              >
            </li>
          {/each}
        </ol>
        {#if path.unknown_effort > 0}
          <p class="muted">{t('plan.unknown_effort', { n: path.unknown_effort })}</p>
        {/if}
      </section>
    {/if}

    {#if warnings.length > 0 || cycles.length > 0 || sameFile.length > 0}
      <!-- Folded when the page opens: the warnings are there to look at, not to stand over the plan. -->
      <div class="card warn-tile">
      <details class="warn" aria-label={t('plan.warnings')}>
        <summary class="headline">
          <h2 class="eyebrow">
            {t('plan.warnings')} ({warnings.length + cycles.length + sameFile.length})
          </h2>
        </summary>
        <ul class="plain">
          {#each cycles as cycle, i (i)}
            <li>{t('plan.cycle')}: <code translate="no">{markHidden(cycle.join(' → '))}</code></li>
          {/each}
          {#each sameFile as group, i (i)}
            <li>
              <code translate="no">{markHidden(group.file)}</code>
              {t('plan.same_file_named', { stage: group.stage })}
              {markHidden(group.ids.join(', '))}
              <Info hint={t('hint.same_file')} label={t('hint.about', { what: t('plan.same_file_what') })} />
            </li>
          {/each}
          {#each warnings as w, i (i)}
            <li><code translate="no">{markHidden(w.code)}</code> {markHidden(w.msg)}</li>
          {/each}
        </ul>
      </details>
      <!-- Beside the folding part, not in its head (a button in a summary is a nested control): drawn at the head, so
           that it shows folded too. -->
      <span class="about"><Info hint={t('hint.warnings')} label={t('hint.about', { what: t('plan.warnings') })} /></span>
      </div>
    {/if}

    <GraphPanel {app} />

    <PlanFinished {app} {planId} />

    <AddTasksDialog {app} target={adding} name={chosen?.title ?? ''} onclose={() => (adding = null)} />

    {#if app.planDisplay === 'compare'}
      <PlanCompare {app} />
    {:else if app.planDisplay === 'graph'}
      {#if stages.length > 0}
        <PlanGraph {app} {stages} {critical} path={path?.path ?? []} {cycles} phaseOrder={plans.find((p) => p.id === planId)?.phase_order ?? []} planKey={planId} onopen={open} />
      {:else}
        <p class="muted">{t(planEmptyKey(narrows(app.filter), stagesOf(app.tasks, planId === '' ? null : planId).length))}</p>
      {/if}
    {:else}
    <section class="stages" tabindex="-1" aria-label={t('plan.stages')}>
      <p class="legend">
        <Info hint={stagesLegend(app.lang)} label={t('hint.about', { what: t('plan.legend.what') })} />
        {#if stages.length > 1}
          <FoldButton
            lang={app.lang}
            fold={allFold}
            what={t('fold.all_stages')}
            onfold={(next) => app.setFolds('plan', withAll(app.folds.plan, stageKeys, next))}
          />
        {/if}
      </p>
      {#each drawn as stage (stage.stage ?? 'cycle')}
        {@const key = stageKey(stage.stage)}
        {@const fold = foldOf(app.folds.plan, key)}
        {@const name = stage.stage === null ? t('plan.no_stage') : t('plan.stage', { n: stage.stage })}
        <div class="stage card" class:folded={fold !== 'open'} class:narrow={fold === 'narrow'} data-stage={key}>
          <div class="stage-head">
            <FoldButton
              lang={app.lang}
              {fold}
              what={name}
              onfold={(next) => app.setFolds('plan', withFold(app.folds.plan, key, next))}
            />
            <h2 class="eyebrow">{name} ({stage.total})</h2>
            {#if fold === 'open'}<MarkAll {app} ids={stage.tasks.map((task) => task.id)} what={name} />{/if}
          </div>
          {#if fold === 'open'}
          <ul class="plain stage-list">
            {#each stage.tasks as task (task.id)}
              {@const shownState = task.readiness?.state === 'ready' || task.readiness?.state === 'unknown' ? undefined : task.readiness?.state}
              {@const tags = statusTags(app.lang, shownStatus(task), shownState)}
              <li class:critical={critical.has(task.id)} class:marked={app.markSet.has(task.id)} data-id={task.id}>
                <button
                  type="button"
                  class="link"
                  data-mark-id={task.id}
                  use:contextTarget={taskTarget(task)}
                  aria-current={task.id === app.selectedId ? 'true' : undefined}
                  use:markGesture={app}
                  onclick={() => open(task.id)}>{#if app.markSet.has(task.id)}<span class="sr-only">{t('mark.marked')} </span>{/if}{markHidden(task.title)}</button
                >
                <span class="meta">
                  {#if critical.has(task.id)}<span class="tag crit">{t('plan.on_path')}</span>{/if}
                  {#if app.crossAreas(task.id).length >= 2}
                    <span class="tag soft" data-hint={t('cross.mark', { n: app.crossAreas(task.id).length, areas: app.crossAreas(task.id).join(', ') })}><span aria-hidden="true">↔ {app.crossAreas(task.id).length}</span><span class="sr-only">{t('mark.cross', { n: app.crossAreas(task.id).length })}</span></span>
                  {/if}
                  <!-- The same marks as a row of the list, explained the same way. -->
                  <span class="tag" data-hint={tags.status.hint}>{tags.status.label}</span>
                  {#if tags.state}<span class="tag soft" data-hint={tags.state.hint}>{tags.state.label}</span>{/if}
                  <span class="tag soft" data-hint={hintOf(app.lang, 'hint', 'prio')}>{#if task.prio !== undefined}P{task.prio}{:else}<span aria-hidden="true">?</span><span class="sr-only">{t('mark.no_prio')}</span>{/if}</span>
                  {#if task.effort}<span class="tag soft" data-hint={hintOf(app.lang, 'hint', 'effort')}>{markHidden(task.effort)}</span>{/if}
                </span>
              </li>
            {/each}
          </ul>
          {/if}
        </div>
      {:else}
        <p class="muted">{t(planEmptyKey(narrows(app.filter), stagesOf(app.tasks, planId === '' ? null : planId).length))}</p>
      {/each}
    </section>
    {/if}
    {#if contributed.length > 0}
      <!-- Under the stages, never in them: what plays into the plan from outside (`touched_by`). -->
      <section class="card" data-contributions tabindex="-1" bind:this={contributionsEl} aria-labelledby="plan-contributions">
        <div class="headline">
          <h2 class="eyebrow" id="plan-contributions">{t('plan.contributions')} ({contributed.length})</h2>
          <Info hint={t('hint.plan.contributions')} label={t('hint.about', { what: t('plan.contributions') })} />
        </div>
        <ul class="plain stage-list">
          {#each contributed as task (task.id)}
            <li data-id={task.id}>
              <button type="button" class="link" use:contextTarget={taskTarget(task)} onclick={() => open(task.id)}>{markHidden(task.title)}</button>
              {#if task.plan}<span class="tag soft">{markHidden(planTitle(task.plan))}</span>{/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {/if}
</div>

<style>
  .trail {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.9rem;
  }
  .trail [aria-current] {
    font-weight: 600;
  }
  .plan {
    display: grid;
    gap: 1rem;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.9rem 1rem;
  }
  .card.warn-tile {
    position: relative;
    border-color: var(--warn);
  }
  /* A summary laid out as flex loses the browser's triangle: the page draws its own. */
  details.warn > summary {
    cursor: pointer;
    margin-bottom: 0;
    list-style: none;
  }
  details.warn > summary::-webkit-details-marker {
    display: none;
  }
  details.warn > summary::before {
    content: '▸';
    color: var(--muted);
  }
  details.warn[open] > summary::before {
    content: '▾';
  }
  details.warn[open] > summary {
    margin-bottom: 0.5em;
  }
  .about {
    position: absolute;
    top: 0.9rem;
    right: 1rem;
    display: inline-flex;
    align-items: center;
  }
  /* The plan and its button are one row: the label belongs to the choice, the button comes after it. */
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin: 0.5rem 0;
  }
  .plan-search {
    min-width: 12rem;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
  }
  .newplan {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    cursor: pointer;
  }
  /* Stages or graph: two buttons of one choice, the chosen one pressed (as the directions of the graph panel). */
  .display {
    display: inline-flex;
    gap: 0.4rem;
  }
  .display button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    cursor: pointer;
  }
  .display button[aria-pressed='true'] {
    border-color: var(--accent);
    font-weight: 600;
  }
  .headline {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.5em;
  }
  .headline .eyebrow {
    margin: 0;
  }
  .label {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .chips,
  .add-phase {
    margin-left: 0.3rem;
    padding: 0 0.45rem;
    min-width: 1.6rem;
    min-height: 1.6rem;
    line-height: 1;
  }
  .phases {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin: 0.2rem 0;
  }
  .chip {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0.1rem 0.6rem;
    font-size: 0.85rem;
  }
  .chip.soft {
    color: var(--muted);
  }
  .touches {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 1rem;
  }
  .link-chip {
    color: var(--text);
    min-height: 1.6rem;
    cursor: pointer;
  }
  .link-chip:disabled {
    cursor: default;
  }
  .plan-select,
  .project-select {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    max-width: 100%;
    font-size: 1rem;
    color: var(--muted);
  }
  .plan-select select,
  .project-select select {
    min-width: 0;
    max-width: 100%;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.5rem;
  }
  .eyebrow {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    margin: 0 0 0.5em;
  }
  .muted {
    color: var(--muted);
  }
  .path {
    margin: 0;
    padding-left: 1.4rem;
  }
  /* The stages wrap like words: an open one is about 21rem wide, a narrow one only as wide as its head on its side, so
     folded stages make room for the ones beside them. */
  .stages {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
    align-items: flex-start;
  }
  .legend {
    flex: 1 0 100%;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
  }
  .stage {
    flex: 1 1 21rem;
    max-width: 32rem;
    min-width: 0;
  }
  .stage.folded {
    flex-grow: 0;
  }
  .stage.narrow {
    flex: 0 0 auto;
    padding: 0.6rem 0.3rem;
  }
  .stage-head {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  .stage-head .eyebrow {
    margin: 0;
  }
  .stage.narrow .stage-head {
    flex-direction: column;
  }
  .stage.narrow .stage-head .eyebrow {
    writing-mode: vertical-rl;
    white-space: nowrap;
  }
  /* A stage with many tasks scrolls in itself: the stages of the next row stay in reach. Positioned, so the hidden
     labels of its rows (.sr-only, absolute) are clipped by it: else they hang on the page and make the window scroll. */
  .stage-list {
    position: relative;
    margin-top: 0.5em;
    max-height: min(50vh, 28rem);
    overflow: auto;
  }
  .plain {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .plain li {
    display: grid;
    gap: 0.15rem;
    padding: 0.3rem 0;
    border-bottom: 1px solid var(--border);
  }
  .plain li:last-child {
    border-bottom: 0;
  }
  .plain li.critical {
    border-left: 3px solid var(--accent);
    padding-left: 0.5rem;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    text-align: left;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }
  .tag {
    font-size: 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 0.35rem;
  }
  .tag.soft {
    color: var(--muted);
  }
  .tag.crit {
    border-color: var(--accent);
    color: var(--accent);
  }
  /* A marked task of a stage (x, Shift+click): its ground in the accent colour. */
  li.marked {
    background: color-mix(in srgb, var(--accent) 12%, var(--surface));
  }
</style>
