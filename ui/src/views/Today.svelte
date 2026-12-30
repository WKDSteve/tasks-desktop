<script lang="ts">
  import TaskIcon from './TaskIcon.svelte';
  import { tick, untrack } from 'svelte';
  import { metricOfTile } from '../lib/statsHistory';
  import { TILES, type App, type OrderedTile, type Tile } from '../lib/app.svelte';
  import type { TaskBrief, TaskEntry } from '../lib/contract';
  import { narrows, waitingForMe } from '../lib/filter';
  import { dueItems } from '../lib/remind';
  import { shownCounts, shownStatus } from '../lib/claims';
  import { hintOf, labelOf, translate, type Key } from '../lib/i18n';
  import { effortWords, laterWords } from '../lib/next';
  import { markHidden } from '../lib/text';
  import { LEARNING } from '../lib/learning';
  import { tasksOf, type CountKey } from '../lib/counts';
  import { contextTarget } from 'appkit-ui/contextmenu';
  import { countTarget } from '../lib/context';
  import CountPanel from './CountPanel.svelte';
  import DailyTile from './DailyTile.svelte';
  import Lazy from './Lazy.svelte';
  import FilterNote from './FilterNote.svelte';
  import SizeToggle from './SizeToggle.svelte';
  import ViewOptions from './ViewOptions.svelte';
  import { sizeable } from '../lib/sizeable';

  let { app }: { app: App } = $props();

  const t = (key: Key, params: Record<string, string | number> = {}) =>
    translate(app.lang, key, params);

  /** The size a block was given, whether its grip is shown, and where a dragged size goes. */
  const sizeParams = (key: string) => ({
    size: app.tileSizes[key] ?? null,
    active: app.sizing === key,
    onsize: (size: { w: number; h: number }) => app.setTileSize(key, size),
  });

  const next = $derived(app.next);
  const snapshot = $derived(app.snapshot);
  // The filter of the list narrows the blocks of tasks; the next task is the engine's answer and stays.
  const filtered = $derived(narrows(app.filter));
  const shownIds = $derived(new Set(app.shown.map((x) => x.id)));
  // Learning tasks are left out of these lists when they are hidden (Options). An engine that can leave them out was asked
  // without them (`App.nextWithout`) and says how many it left out; with an older one the next task itself is the
  // engine's answer and stays, and a note says when it is one of them.
  const learning = $derived(app.hiddenLearning);
  const askedWithout = $derived(app.learningHidden && app.nextLeftOut.includes(LEARNING));
  const leftOut = $derived(askedWithout ? (next?.left_out ?? 0) : 0);
  const cdx = $derived((next?.cdx ?? []).filter((b) => (!filtered || shownIds.has(b.id)) && !learning.has(b.id)));
  const alternatives = $derived((next?.alternatives ?? []).filter((b) => (!filtered || shownIds.has(b.id)) && !learning.has(b.id)));
  const waiting = $derived(waitingForMe(app.shown).slice(0, 8));
  const empty = $derived(next?.empty);
  // A finished task is not in the list, so no filter can match it.
  const reminders = $derived(dueItems(app.shown, filtered ? [] : snapshot?.reminders, app.today));
  const shown = (tile: Tile) => !app.hiddenTiles.includes(tile);
  const tileName = (tile: Tile): string =>
    t(tile === 'remind' ? 'remind.title' : tile === 'counts' ? 'today.overview' : tile === 'daily' ? 'daily.title' : (`today.${tile}` as Key));
  // How many finished tasks wait for their CI or have a red one (the engine counts): read when the vault or the finished
  // tasks changed or after a write of the page, while the overview is shown.
  $effect(() => {
    void app.snapshot?.rev;
    void app.finishedTick;
    void app.machine;
    void app.writes;
    if (!showOverview) return;
    untrack(() => void app.readCiOpen());
  });
  // The meetings to follow up: read when the vault changed or after a write of the page, while the tile is shown.
  $effect(() => {
    void app.snapshot?.rev;
    void app.writes;
    if (!shown('review') || !app.canMeetings) return;
    const abort = new AbortController();
    void app.loadReview(abort.signal);
    return () => abort.abort();
  });
  // What the parked tasks wait for is the engine's count of the vault, like the next task: the filter does not narrow it.
  const waits = $derived(app.waits);
  /** The reason whose Bring all back asks for its confirmation now. */
  let releasing: string | null = $state(null);
  const releaseOf = (key: string) => {
    const tasks = app.parkedFor(key);
    return { n: tasks.length, areas: [...new Set(tasks.map((x) => x.area))].sort().join(', ') };
  };

  // The kept list is shown while the hub reads the vault: the numbers are the engine's and come with its list. Their
  // blocks stand already, so nothing below them moves when they arrive; a hub that is away sends none, and has none.
  const awaited = $derived(snapshot === null && app.cachedAt !== null && app.readingVault);
  const showOverview = $derived(shown('counts') && (snapshot !== null || awaited));

  const tiles = $derived.by(() => {
    if (!snapshot) {
      const names = ['ready', 'doing', 'blocked', 'estimated'] as const;
      return awaited ? names.map((count) => ({ count: count as CountKey, key: `today.tiles.${count}` as Key, value: '–' })) : [];
    }
    // A claimed task counts as doing (shownStatus), as everywhere the page shows a status.
    const by = shownCounts(snapshot.counts.by_status, snapshot.tasks);
    return [
      { count: 'ready' as CountKey, key: 'today.tiles.ready' as Key, value: snapshot.plan.summary.ready },
      { count: 'doing' as CountKey, key: 'today.tiles.doing' as Key, value: by['doing'] ?? 0 },
      { count: 'blocked' as CountKey, key: 'today.tiles.blocked' as Key, value: by['blocked'] ?? 0 },
      {
        count: 'estimated' as CountKey,
        key: 'today.tiles.estimated' as Key,
        value: `${snapshot.estimate.n_with_value}/${snapshot.estimate.tasks}`,
        // What the engine counts as estimated is the first number.
        total: snapshot.estimate.n_with_value,
      },
    ];
  });

  /** The tasks of the open number, and how many the engine says there are. */
  const opened = $derived.by(() => {
    const key = app.countOpen;
    const tile = tiles.find((x) => x.count === key);
    if (!key || !tile || !snapshot) return null;
    const total = 'total' in tile && tile.total !== undefined ? tile.total : Number(tile.value);
    return { key, label: tile.key, tasks: tasksOf(key, app.shown), unfiltered: tasksOf(key, app.tasks).length, total };
  });

  /** `v` on a number walks its views; Escape closes (handled by the panel). */
  function onTileKey(event: KeyboardEvent, key: CountKey): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'v') {
      event.preventDefault();
      event.stopPropagation();
      app.cycleCountView(key);
    } else if (event.key === 'h' && app.can('history') && metricOfTile(key)) {
      event.preventDefault();
      event.stopPropagation();
      openHistory(key);
    }
  }

  /** The history of a number: the statistics, with its figure chosen; the way back knows how far this page was scrolled. */
  function openHistory(key: CountKey): void {
    const metric = metricOfTile(key);
    if (metric) app.openHistory(metric, document.querySelector('main')?.scrollTop ?? 0);
  }

  // back from the history: scrolled as the page was when it was left
  $effect(() => {
    const top = app.todayScroll;
    if (top === null) return;
    app.todayScroll = null;
    void tick().then(() => {
      const main = document.querySelector('main');
      if (main) main.scrollTop = top;
    });
  });

  const hasPlans = $derived(app.can('plan_compare') && (app.snapshot?.plans?.length ?? 0) > 0);

  const visible = $derived(
    app.tileOrder.filter(
      (tile) =>
        shown(tile) &&
        (tile !== 'remind' || reminders.length > 0) &&
        (tile !== 'cdx' || cdx.length > 0) &&
        (tile !== 'parked' || (waits?.parked ?? 0) > 0) &&
        (tile !== 'review' || app.review.length > 0) &&
        (tile !== 'plans' || hasPlans),
    ),
  );
  const rank = (tile: OrderedTile) => app.tileOrder.indexOf(tile) + 1;
  let dragging: OrderedTile | null = $state(null);
  let over: OrderedTile | null = $state(null);

  function dragOver(event: DragEvent, tile: OrderedTile): void {
    if (!dragging || dragging === tile) return;
    event.preventDefault();
    over = tile;
  }

  function drop(event: DragEvent, tile: OrderedTile): void {
    event.preventDefault();
    const from = dragging;
    dragging = null;
    over = null;
    if (!from || from === tile) return;
    app.moveTile(from, tile, app.tileOrder.indexOf(from) < app.tileOrder.indexOf(tile), visible);
  }

  /** One place up or down among the blocks on the page; at either end nothing changes. */
  function step(tile: OrderedTile, up: boolean): void {
    const target = visible[visible.indexOf(tile) + (up ? -1 : 1)];
    if (target) app.moveTile(tile, target, !up, visible);
  }

  function handleKey(event: KeyboardEvent, tile: OrderedTile): void {
    // The blocks stand side by side on a wide window: left is one place before, as up is.
    const back = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
    if (!back && event.key !== 'ArrowDown' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    step(tile, back);
  }

  function open(id: string): void {
    app.peek(id);
  }

  function why(brief: TaskBrief): string {
    return brief.reason ? t(`today.why.${brief.reason}` as Key) : '';
  }

  // The engine's answer to next names a task briefly (id, title, status, area): its icon comes from the task of the
  // list, which a few lines here may look up.
  const fullTask = <T extends { id: string }>(brief: T): T | TaskEntry => app.tasks.find((x) => x.id === brief.id) ?? brief;
</script>

{#snippet handle(tile: OrderedTile)}
  {@const name = t(tile === 'remind' ? 'remind.title' : (`today.${tile}` as Key))}
  <!-- Native dragging does not work on a touch screen: the two buttons do the same with a tap. -->
  <button
    type="button"
    class="nudge"
    data-nudge="up"
    aria-label={`${t('today.move_up')}: ${name}`}
    title={t('today.move_up')}
    onclick={() => step(tile, true)}>▲</button
  >
  <button
    type="button"
    class="nudge"
    data-nudge="down"
    aria-label={`${t('today.move_down')}: ${name}`}
    title={t('today.move_down')}
    onclick={() => step(tile, false)}>▼</button
  >
  <button
    type="button"
    class="grip"
    draggable="true"
    aria-label={`${t('today.move')}: ${t(tile === 'remind' ? 'remind.title' : (`today.${tile}` as Key))}`}
    title={t('today.move')}
    ondragstart={(e) => {
      dragging = tile;
      e.dataTransfer?.setData('text/plain', tile);
    }}
    ondragend={() => {
      dragging = null;
      over = null;
    }}
    onkeydown={(e) => handleKey(e, tile)}>⠿</button
  >
  {@render sizer(tile, name)}
{/snippet}

{#snippet sizer(key: string, name: string)}
  <SizeToggle
    lang={app.lang}
    what={name}
    active={app.sizing === key}
    sized={app.tileSizes[key] !== undefined}
    ontoggle={() => app.toggleSizing(key)}
    onreset={() => app.setTileSize(key, null)}
  />
{/snippet}

<ViewOptions {app}>
  <fieldset class="tiles" data-tile-choice>
    <legend>{t('today.tiles')}</legend>
    {#each TILES as tile (tile)}
      <label data-hint={t('today.tiles.hint')}>
        <input type="checkbox" checked={shown(tile)} onchange={(e) => (e.currentTarget.checked ? app.showTile(tile) : app.hideTile(tile))} data-tile-shown={tile} />
        {tileName(tile)}
      </label>
    {/each}
  </fieldset>
  <button type="button" class="reset" aria-disabled={app.tileOrderChanged ? undefined : 'true'} onclick={() => app.resetTileOrder()}>{t('today.reset_order')}</button>
</ViewOptions>

<div class="today" class:solo={!showOverview}>
  {#if showOverview}
    <!-- The overview and right under it the choice of a machine, which narrows the finished tasks of this page. -->
    <div class="side">
    <aside use:sizeable={sizeParams('counts')} class="card overview" aria-label={t('today.overview')}>
      <header>
        <h2 class="eyebrow" data-hint={t('hint.ui.today.overview')}>{t('today.overview')}</h2>
        <span class="tools">{@render sizer('counts', t('today.overview'))}</span>
        <button
          type="button"
          class="hide"
          aria-label={t('today.hide')}
          title={t('today.hide')}
          onclick={() => app.hideTile('counts')}>×</button
        >
      </header>
      <div class="tiles">
        {#each tiles as tile (tile.key)}
          <div class="tile-box">
          <button
            type="button"
            class="tile"
            disabled={snapshot === null}
            data-count={tile.count}
            aria-expanded={app.countOpen === tile.count}
            aria-controls="count-panel"
            data-hint={`${hintOf(app.lang, 'hint.tile', tile.count)}\n${t('count.hint')}`}
            onclick={() => app.toggleCount(tile.count)}
            onkeydown={(e) => onTileKey(e, tile.count)}
            use:contextTarget={countTarget(tile.count, t(tile.key))}
          >
            <span class="num">{tile.value}</span>
            <span class="muted">{t(tile.key)}</span>
          </button>
          {#if app.can('history') && metricOfTile(tile.count)}
            <button
              type="button"
              class="trend"
              data-history={tile.count}
              aria-label={t('today.tiles.history', { what: t(tile.key) })}
              data-hint={t('hint.tile.history', { what: t(tile.key) })}
              onclick={() => openHistory(tile.count)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 12.5 6 8l3 3 5.5-6.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button>
          {/if}
          </div>
        {/each}
      </div>
      {#if app.ciOpen !== null && app.ciOpen > 0}
        <!-- Finished, but the CI of the commits has no verdict yet or a red one: the list of them in Done. -->
        <button
          type="button"
          class="link ci-open"
          data-ci-open={app.ciOpen}
          data-hint={t('hint.ui.today.ci_open')}
          onclick={() => app.showCiOpen()}>{t('today.ci_open', { n: app.ciOpen })}</button
        >
      {/if}
    </aside>
    {#if app.can('machines') && (shown('daily') || (app.ciOpen !== null && (app.ciOpen > 0 || app.machine !== '')))}
      <Lazy {app} words={false} load={() => import('./MachineFilter.svelte')} extra={{ note: 'machines.daily' as const }} />
    {/if}
    </div>
  {/if}

  <div class="main">
    {#if opened}
      <CountPanel {app} key={opened.key} label={t(opened.label)} tasks={opened.tasks} unfiltered={opened.unfiltered} total={opened.total} />
    {/if}
    {#if shown('daily') && snapshot !== null}
      <DailyTile {app} machineChoice={!showOverview} />
    {:else if shown('daily') && awaited}
      <p class="muted daily-room" data-daily-awaited>{t('state.loading')}</p>
    {/if}
    <FilterNote {app} />
    <p class="sr-only" aria-live="polite">{app.tileNote}</p>
    {#if app.tileOrderChanged}
      <p class="restore">
        <button type="button" class="link" onclick={() => app.resetTileOrder()}>{t('today.reset_order')}</button>
      </p>
    {/if}
    {#if app.hiddenTiles.length > 0}
      <p class="restore">
        <button
          type="button"
          class="link hidden-tiles"
          aria-label={t('today.hidden', { n: app.hiddenTiles.length })}
          data-hint={t('today.hidden', { n: app.hiddenTiles.length })}
          onclick={() => app.showTiles()}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
            <path
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M1.5 8s2.3-4.5 6.5-4.5S14.5 8 14.5 8s-2.3 4.5-6.5 4.5S1.5 8 1.5 8Zm6.5 1.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6ZM2.5 2.5l11 11"
            />
          </svg>
          <span class="count">{app.hiddenTiles.length}</span>
        </button>
      </p>
    {/if}
    {#if shown('next')}
      <section use:sizeable={sizeParams('next')} data-tile="next" style:order={rank('next')} class:drop={over === 'next'} ondragover={(e) => dragOver(e, 'next')} ondragleave={() => (over = null)} ondrop={(e) => drop(e, 'next')} class="card next" aria-label={t('today.next')}>
        <header>
          <h2 class="eyebrow" data-hint={t('hint.ui.today.next')}>{t('today.next')}</h2>
          {@render handle('next')}
          <button
            type="button"
            class="hide"
            aria-label={t('today.hide')}
            title={t('today.hide')}
            onclick={() => app.hideTile('next')}>×</button
          >
        </header>
        {#if next?.task}
          <button type="button" class="big" onclick={() => open(next.task!.id)}>
            <TaskIcon {app} task={fullTask(next.task)} size={18} /><span class="title">{markHidden(next.task.title)}</span>
          </button>
          <p class="id" translate="no"><code translate="no">{next.task.id}</code></p>
          <p class="muted">
            <span data-hint={hintOf(app.lang, 'hint.status', shownStatus(fullTask(next.task)))}>{labelOf(app.lang, 'status', shownStatus(fullTask(next.task)))}</span> ·
            <span data-hint={hintOf(app.lang, 'hint', 'prio')}>{next.task.prio !== undefined ? t('today.next.prio', { n: next.task.prio }) : t('mark.no_prio')}</span> ·
            <span data-hint={hintOf(app.lang, 'hint', 'effort')}>{effortWords(app.lang, next.task.effort)}</span>
            {#if why(next.task)} · {why(next.task)}{/if}
          </p>
          {#if !askedWithout && learning.has(next.task.id)}<p class="muted" data-learning-note role="note">{t('today.next.learning')}</p>{/if}
          {#if alternatives.length > 0}
            <h2 class="eyebrow" data-hint={t('hint.ui.today.alternatives')}>{t('today.alternatives')}</h2>
            <ul class="plain">
              {#each alternatives as alt, i (`${alt.id}:${i}`)}
                <li>
                  <TaskIcon {app} task={fullTask(alt)} /><button type="button" class="link" onclick={() => open(alt.id)}
                    >{markHidden(alt.title)}</button
                  >
                  <span class="muted"><code translate="no">{alt.id}</code></span>
                </li>
              {/each}
            </ul>
          {/if}
        {:else if empty}
          <p>
            {#if empty.kind === 'all_done'}
              {t('today.empty.all_done')}
            {:else if empty.kind === 'only_cdx'}
              {t('today.empty.only_cdx')}
            {:else}
              {t('today.empty.nothing_startable', {
                for_me: empty.for_me,
                waiting: empty.waiting,
                blocked_status: empty.blocked_status,
                parked: empty.parked,
              })}
            {/if}
          </p>
        {:else}
          <p class="muted">{t('state.loading')}</p>
        {/if}
        <!-- The engine's count of the learning tasks it was asked to leave out (`not_category`). -->
        {#if leftOut > 0}
          <p class="muted" data-left-out>{t('today.next.left_out', { n: leftOut })}</p>
        {/if}
        <!-- The engine's count of what it left out for now (a start day ahead, the next round of a routine). -->
        {#if laterWords(app.lang, next?.later)}
          <p class="muted later">{laterWords(app.lang, next?.later)}</p>
        {/if}
      </section>
    {/if}

    {#if shown('waiting')}
      <section use:sizeable={sizeParams('waiting')} data-tile="waiting" style:order={rank('waiting')} class:drop={over === 'waiting'} ondragover={(e) => dragOver(e, 'waiting')} ondragleave={() => (over = null)} ondrop={(e) => drop(e, 'waiting')} class="card" aria-label={t('today.waiting')}>
        <header>
          <h2 class="eyebrow" data-hint={t('hint.ui.today.waiting')}>{t('today.waiting')} ({waiting.length})</h2>
          {@render handle('waiting')}
          <button
            type="button"
            class="hide"
            aria-label={t('today.hide')}
            title={t('today.hide')}
            onclick={() => app.hideTile('waiting')}>×</button
          >
        </header>
        <ul class="plain">
          {#each waiting as task, i (`${task.id}:${i}`)}
            <li>
              <TaskIcon {app} {task} /><button type="button" class="link" onclick={() => open(task.id)}
                >{markHidden(task.title)}</button
              >
              <span class="muted"><code translate="no">{task.id}</code></span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if shown('parked') && waits && waits.parked > 0}
      <section use:sizeable={sizeParams('parked')} data-tile="parked" style:order={rank('parked')} class:drop={over === 'parked'} ondragover={(e) => dragOver(e, 'parked')} ondragleave={() => (over = null)} ondrop={(e) => drop(e, 'parked')} class="card" aria-label={t('today.parked')}>
        <header>
          <h2 class="eyebrow" data-hint={t('hint.ui.today.parked')}>{t('today.parked')} ({waits.parked})</h2>
          {@render handle('parked')}
          <button
            type="button"
            class="hide"
            aria-label={t('today.hide')}
            title={t('today.hide')}
            onclick={() => app.hideTile('parked')}>×</button
          >
        </header>
        <ul class="plain waits">
          {#each waits.keys as entry (entry.key)}
            <li data-waits={entry.key}>
              <button type="button" class="link" onclick={() => app.openParkedInList(entry.key)}>{entry.key}</button>
              <span class="num">{entry.count}</span>
              <span class="muted">{entry.areas.join(', ')}</span>
              {#if app.can('ops')}
                <button type="button" class="link release" disabled={app.locked} onclick={() => (releasing = releasing === entry.key ? null : entry.key)}
                  >{t('parked.release')}</button
                >
              {/if}
              {#if releasing === entry.key}
                {@const plan = releaseOf(entry.key)}
                <div class="confirm" role="group" aria-label={t('parked.release')}>
                  <p>{t('parked.release_preview', { n: plan.n, key: entry.key, areas: plan.areas })}</p>
                  <button
                    type="button"
                    disabled={app.locked || plan.n === 0}
                    onclick={() => {
                      releasing = null;
                      void app.releaseWaits(entry.key);
                    }}>{t('parked.release_confirm')}</button
                  >
                  <button type="button" onclick={() => (releasing = null)}>{t('parked.release_cancel')}</button>
                </div>
              {/if}
            </li>
          {/each}
          {#if waits.without_reason > 0}
            <li data-waits="">
              <button type="button" class="link" onclick={() => app.openParkedInList(null)}>{t('parked.none')}</button>
              <span class="num">{waits.without_reason}</span>
            </li>
          {/if}
          {#if waits.invalid > 0}
            <li class="muted">{t('parked.invalid', { n: waits.invalid })}</li>
          {/if}
        </ul>
      </section>
    {/if}

    {#if shown('remind') && reminders.length > 0}
      <section use:sizeable={sizeParams('remind')} data-tile="remind" style:order={rank('remind')} class:drop={over === 'remind'} ondragover={(e) => dragOver(e, 'remind')} ondragleave={() => (over = null)} ondrop={(e) => drop(e, 'remind')} class="card" aria-label={t('remind.title')}>
        <header>
          <h2 class="eyebrow" data-hint={t('hint.ui.today.remind')}>{t('remind.title')} ({reminders.length})</h2>
          {@render handle('remind')}
          <button
            type="button"
            class="hide"
            aria-label={t('today.hide')}
            title={t('today.hide')}
            onclick={() => app.hideTile('remind')}>×</button
          >
        </header>
        <ul class="plain">
          {#each reminders.slice(0, 8) as item, i (`${item.id}:${i}`)}
            <li>
              {#if item.finished}
                <span>{markHidden(item.title)}</span>
                <button
                  type="button"
                  class="clear"
                  disabled={app.locked || !app.can('reopen')}
                  aria-label={`${t('reopen.button')}: ${item.id}`}
                  onclick={() => void app.reopen(item.id)}>{t('reopen.button')}</button
                >
              {:else}
                <button type="button" class="link" onclick={() => open(item.id)}
                  >{markHidden(item.title)}</button
                >
              {/if}
              <span class="muted"
                ><code translate="no">{item.id}</code> · {item.remind}{item.finished
                  ? ` · ${t('remind.finished')}`
                  : ''}</span
              >
              <button
                type="button"
                class="clear"
                disabled={app.locked}
                aria-label={`${t('remind.clear')}: ${item.id}`}
                title={t('remind.clear')}
                onclick={() => void app.clearReminder(item.id, item.etag)}>×</button
              >
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if shown('cdx') && cdx.length > 0}
      <section use:sizeable={sizeParams('cdx')} data-tile="cdx" style:order={rank('cdx')} class:drop={over === 'cdx'} ondragover={(e) => dragOver(e, 'cdx')} ondragleave={() => (over = null)} ondrop={(e) => drop(e, 'cdx')} class="card" aria-label={t('today.cdx')}>
        <header>
          <h2 class="eyebrow" data-hint={t('hint.ui.today.cdx')}>{t('today.cdx')} ({cdx.length})</h2>
          {@render handle('cdx')}
          <button
            type="button"
            class="hide"
            aria-label={t('today.hide')}
            title={t('today.hide')}
            onclick={() => app.hideTile('cdx')}>×</button
          >
        </header>
        <ul class="plain">
          {#each cdx.slice(0, 8) as brief, i (`${brief.id}:${i}`)}
            <li>
              <button type="button" class="link" onclick={() => open(brief.id)}
                >{markHidden(brief.title)}</button
              >
              <span class="muted"><code translate="no">{brief.id}</code></span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if shown('review') && app.review.length > 0}
      <section use:sizeable={sizeParams('review')} data-tile="review" style:order={rank('review')} class:drop={over === 'review'} ondragover={(e) => dragOver(e, 'review')} ondragleave={() => (over = null)} ondrop={(e) => drop(e, 'review')} class="card" aria-label={t('today.review')}>
        <header>
          <h2 class="eyebrow" data-hint={t('hint.ui.today.review')}>{t('today.review')} ({app.review.length})</h2>
          {@render handle('review')}
          <button type="button" class="hide" aria-label={t('today.hide')} title={t('today.hide')} onclick={() => app.hideTile('review')}>×</button>
        </header>
        <Lazy {app} load={() => import('./MeetingReview.svelte')} />
      </section>
    {/if}

    {#if shown('plans') && hasPlans}
      <section use:sizeable={sizeParams('plans')} data-tile="plans" style:order={rank('plans')} class:drop={over === 'plans'} ondragover={(e) => dragOver(e, 'plans')} ondragleave={() => (over = null)} ondrop={(e) => drop(e, 'plans')} class="card" aria-label={t('today.plans')}>
        <header>
          <h2 class="eyebrow" data-hint={t('hint.ui.today.plans')}>{t('today.plans')}</h2>
          {@render handle('plans')}
          <button type="button" class="hide" aria-label={t('today.hide')} title={t('today.hide')} onclick={() => app.hideTile('plans')}>×</button>
        </header>
        <Lazy {app} load={() => import('./PlanTile.svelte')} extra={{ open }} />
      </section>
    {/if}
  </div>
</div>

<style>
  .tiles {
    display: grid;
    gap: 0.4rem;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .tiles legend {
    padding: 0 0 0.3rem;
    font-weight: 600;
  }
  .tiles label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-block-size: 24px;
  }
  .reset {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    cursor: pointer;
  }
  .reset[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }
  /* The overview sits at the top right, in view when the page opens; the
     blocks of the work stand to its left. */
  .today {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 18rem;
    grid-template-areas: 'main overview';
    gap: 1rem;
    align-items: start;
  }
  /* Without the overview the blocks take the whole width. */
  .today.solo {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'main';
  }
  .restore {
    margin: 0;
  }
  .hidden-tiles {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .hidden-tiles .count {
    font-size: 0.75rem;
    color: var(--muted);
  }
  .tools {
    margin-left: auto;
    display: inline-flex;
  }
  .side {
    grid-area: overview;
    position: sticky;
    top: 0;
    display: grid;
    gap: 0.5rem;
    min-width: 0;
  }
  /* The blocks stand side by side as far as the window has room, none of them wider than two columns of the narrowest;
     an empty column stays empty rather than stretching the others. What is no block (the figures of the day, notes)
     takes the row. */
  .main {
    grid-area: main;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(26rem, 100%), 1fr));
    align-items: start;
    gap: 1rem;
    min-width: 0;
  }
  .main > :global(:not([data-tile])),
  .main > :global([data-tile='daily']),
  .main > :global(.sized) {
    grid-column: 1 / -1;
  }
  @media (max-width: 52rem) {
    .today {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas:
        'overview'
        'main';
    }
    .side {
      position: static;
    }
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem;
  }
  .card header {
    display: flex;
    justify-content: space-between;
    align-items: start;
    gap: 0.5rem;
  }
  .hide {
    background: none;
    border: 0;
    color: var(--muted);
    cursor: pointer;
    font-size: 1.2rem;
    line-height: 1;
    padding: 0 0.25rem;
    border-radius: var(--radius);
  }
  .grip {
    background: none;
    border: 0;
    color: var(--muted);
    cursor: grab;
    padding: 0 0.3rem;
    border-radius: var(--radius);
  }
  header :global(.nudge[data-nudge='up']) {
    margin-left: auto;
  }
  .nudge {
    background: none;
    border: 0;
    color: var(--muted);
    cursor: pointer;
    font-size: 0.8rem;
    min-width: 1.6rem;
    min-height: 1.6rem;
    padding: 0 0.3rem;
    border-radius: var(--radius);
  }
  .nudge:hover,
  .grip:hover {
    color: var(--text);
    background: var(--surface-2);
  }
  section.drop {
    outline: 2px dashed var(--accent);
  }
  .hide:hover {
    color: var(--text);
    background: var(--surface-2);
  }
  .big {
    font-size: 1.25rem;
    font-weight: 600;
    background: none;
    border: 0;
    padding: 0;
    text-align: left;
    cursor: pointer;
    color: var(--accent);
  }
  .eyebrow {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    margin: 0 0 0.5em;
  }
  .id {
    margin: 0.2rem 0;
  }
  .muted {
    color: var(--muted);
  }
  .plain {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .waits li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.5rem;
  }
  .waits .release {
    margin-left: auto;
  }
  .waits .confirm {
    flex-basis: 100%;
  }
  .plain li {
    padding: 0.2rem 0;
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .clear {
    background: none;
    border: 0;
    color: var(--muted);
    cursor: pointer;
    padding: 0 0.3rem;
    border-radius: var(--radius);
  }
  .clear:hover {
    color: var(--text);
    background: var(--surface-2);
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    text-align: left;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
  }
  .ci-open {
    display: block;
    margin-top: 0.75rem;
    text-align: start;
  }
  .tile {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.5rem 0.75rem;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .tile-box {
    position: relative;
    display: grid;
  }
  .trend {
    position: absolute;
    top: 0.3rem;
    right: 0.3rem;
    display: grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius);
    background: none;
    color: var(--muted);
    cursor: pointer;
  }
  .trend:hover,
  .trend:focus-visible {
    color: var(--accent);
    border-color: var(--accent);
  }
  /* The room of the day (a head, a row of figures, a link) until it comes. */
  .daily-room {
    margin: 0;
    min-block-size: 6.5rem;
  }
  .tile:disabled {
    cursor: default;
  }
  .tile:enabled:hover,
  .tile[aria-expanded='true'] {
    border-color: var(--accent);
  }
  .num {
    font-size: 1.5rem;
    font-weight: 600;
  }
</style>
