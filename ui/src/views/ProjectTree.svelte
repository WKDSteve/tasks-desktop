<script lang="ts">
  // The tree of the projects (capability `projects`): project > stage > plan > open task, each project and plan opened
  // and closed in place. A click on a name goes to its page (project, plan, task); the arrow beside it opens or closes.
  // Nothing is reckoned here: the rows are `treeRows`, the figures the engine's rollup. A learning project is not here but
  // in the tab "Learning plans", above its paths (PathsView.svelte).
  import Info from 'appkit-ui/Info.svelte';
  import type { App } from '../lib/app.svelte';
  import { formatNumber, labelOf, translate, type Key } from '../lib/i18n';
  import { allKeys, treePlaces, treeRows, type TreeRow } from '../lib/projectTree';
  import { subtaskCount, workProjects } from '../lib/projects';
  import { markHidden } from '../lib/text';
  import { isTyped, treeMove, typeAhead, TYPE_AHEAD_MS } from '../lib/treeKeys';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const plans = $derived(app.snapshot?.plans ?? []);
  let opened = $state<ReadonlySet<string>>(new Set());
  const projects = $derived(workProjects(app.projects));
  const rows = $derived(treeRows(projects, plans, app.tasks, opened));
  // The rows are a flat list: only these figures tell a screen reader how deep an item is and which of how many.
  const places = $derived(treePlaces(rows));

  function flip(key: string, on: boolean): void {
    const next = new Set(opened);
    if (on) next.add(key);
    else next.delete(key);
    opened = next;
  }
  function openAll(): void {
    opened = allKeys(projects, plans, app.tasks);
  }
  // The rows that take the focus (a stage is a heading between them), and the one of them that is the stop for Tab:
  // the row the person was on last, the first one before that.
  type NodeRow = Exclude<TreeRow, { kind: 'stage' }>;
  const nodes = $derived(rows.filter((row): row is NodeRow => row.kind !== 'stage'));
  let current = $state<string | null>(null);
  const stop = $derived(nodes.some((n) => n.key === current) ? current : (nodes[0]?.key ?? null));
  let typed = '';
  let typedAt = 0;

  // Down and Up move between the rows, Right opens a row or goes to its first child, Left closes it or goes to its
  // parent, Home and End go to the ends, a letter to the next row that starts with it (lib/treeKeys.ts).
  function onKey(event: KeyboardEvent, row: NodeRow): void {
    const target = event.currentTarget as HTMLElement;
    const items = [...(target.closest('[role="tree"]')?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
    const at = nodes.findIndex((n) => n.key === row.key);
    const shape = nodes.map((n) => ({ level: n.level, expandable: n.expandable, expanded: n.expanded, label: n.title }));
    // A letter is a key of the app while its single-key shortcuts are on (g then p, n, /): the tree takes it only when
    // they are off, so a shortcut keeps working with the focus in the tree and never runs together with a search.
    if (!app.shortcuts && isTyped(event)) {
      const now = Date.now();
      typed = now - typedAt > TYPE_AHEAD_MS ? event.key : typed + event.key;
      typedAt = now;
      const to = typeAhead(shape, at, typed);
      if (to !== null) items[to]?.focus();
      event.preventDefault();
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    const move = treeMove(shape, at, event.key);
    if (!move) return;
    event.preventDefault();
    if ('open' in move) flip(row.key, true);
    else if ('close' in move) flip(row.key, false);
    else items[move.focus]?.focus();
  }
  function go(row: TreeRow): void {
    if (row.kind === 'project') app.openProject(row.id);
    else if (row.kind === 'plan') app.openPlan(row.id);
    else if (row.kind === 'task') app.peek(row.id);
  }
</script>

<section class="card tree" aria-label={t('nav.tree')}>
  <header>
    <h2 class="eyebrow">{t('nav.tree')}</h2>
    <Info hint={t('hint.tree')} label={t('hint.about', { what: t('nav.tree') })} />
    <span class="all">
      <button type="button" data-tree="open-all" onclick={openAll}>{t('tree.open_all')}</button>
      <button type="button" data-tree="close-all" onclick={() => (opened = new Set())}>{t('tree.close_all')}</button>
    </span>
  </header>
  {#if projects.length === 0}
    <p class="muted">{t('tree.none')}</p>
  {:else}
    <ul role="tree" aria-label={t('nav.tree')}>
      {#each rows as row, index (row.key)}
        <li
          data-row={row.kind}
          role="none"
          style:padding-inline-start="{(row.level - 1) * 1.2}rem"
        >
          {#if row.kind === 'stage'}
            <span class="stage muted">{row.phase === null ? t('project.no_stage') : t('project.stage', { phase: row.phase })}</span>
          {:else}
            {#if row.expandable}
              <button
                type="button"
                class="arrow"
                tabindex="-1"
                aria-label={row.expanded ? t('tree.close') : t('tree.open')}
                data-arrow
                onclick={() => flip(row.key, !row.expanded)}>{row.expanded ? '▾' : '▸'}</button
              >
            {:else}
              <span class="arrow none" aria-hidden="true">·</span>
            {/if}
            <!-- The name is the tree item: it is what takes the focus, and what a screen reader stands on. The figures
                 beside it are read after the name. Nothing in this tree is selected (a name goes to its page), so
                 no item says that it is or is not. -->
            <!-- svelte-ignore a11y_role_has_required_aria_props -->
            <button
              type="button"
              class="link name"
              role="treeitem"
              aria-level={places.get(row.key)?.level ?? row.level}
              aria-posinset={places.get(row.key)?.pos}
              aria-setsize={places.get(row.key)?.size}
              aria-expanded={row.expandable ? row.expanded : undefined}
              aria-describedby="tree-meta-{index}"
              tabindex={stop === row.key ? 0 : -1}
              onfocus={() => (current = row.key)}
              onclick={() => go(row)}
              onkeydown={(e) => onKey(e, row)}>{markHidden(row.title)}</button
            >
            {#if row.kind === 'project'}
              <span class="meta muted" id="tree-meta-{index}">
                {t('project.rollup', {
                  done: row.project.rollup.plans_done,
                  plans: row.project.rollup.plans_total,
                  tdone: row.project.rollup.tasks_done,
                  tasks: row.project.rollup.tasks_done + row.project.rollup.tasks_open,
                  days: formatNumber(app.lang, row.project.rollup.days_open),
                })}
              </span>
            {:else if row.kind === 'plan'}
              <span class="meta muted" id="tree-meta-{index}">{row.plan.status ? t(`plan.status.${row.plan.status}` as Key) : ''} · {t('tree.open_tasks', { n: row.open })}</span>
            {:else}
              <span class="meta" id="tree-meta-{index}">
                <span class="tag">{labelOf(app.lang, 'status', row.task.status ?? 'open')}</span>
                {#if subtaskCount(row.task)}<span class="tag soft">{subtaskCount(row.task)}</span>{/if}
              </span>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .all {
    margin-inline-start: auto;
    display: flex;
    gap: 0.4rem;
  }
  .all button {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    color: var(--text);
    cursor: pointer;
    padding: 0.25rem 0.7rem;
  }
  ul {
    list-style: none;
    margin: 0.4rem 0 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
    padding-block: 0.15rem;
  }
  .arrow {
    background: none;
    border: 0;
    color: var(--muted);
    cursor: pointer;
    padding: 0 0.2rem;
    width: 1.2rem;
  }
  .arrow.none {
    text-align: center;
    cursor: default;
  }
  .link {
    background: none;
    border: 0;
    color: var(--text);
    cursor: pointer;
    padding: 0;
    font: inherit;
    text-align: start;
  }
  .link:hover {
    text-decoration: underline;
  }
  [data-row='project'] .name {
    font-weight: 600;
  }
  .stage {
    font-size: 0.85em;
    padding-inline-start: 1.6rem;
  }
  .meta {
    font-size: 0.85em;
  }
</style>
