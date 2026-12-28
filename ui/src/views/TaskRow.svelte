<script lang="ts">
  import ClaimTag from './ClaimTag.svelte';
  import { contextTarget, type ContextTarget } from 'appkit-ui/contextmenu';
  import type { TaskEntry } from '../lib/contract';
  import { hintOf, translate, type Lang } from '../lib/i18n';
  import { markHidden } from '../lib/text';
  import { shownStatus } from '../lib/claims';
  import { statusTags } from '../lib/statusTags';
  import { isDue, isOverdue } from '../lib/remind';
  import type { StampKind } from '../lib/sort';
  import { markGesture, type Marker } from '../lib/markDom';
  import { isLearning } from '../lib/learning';
  import type { Snippet } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { shownIcon } from '../lib/icons';
  import ItemIcon from './ItemIcon.svelte';

  let {
    task,
    lang,
    today,
    selected = false,
    marked = false,
    onselect,
    onmark,
    markLabel,
    flagged = 0,
    flagTitle = '',
    crossAreas = [],
    crossTitle = '',
    drafted = 0,
    target,
    stamp,
    claimant = '',
    area,
    marker,
    actions,
    app,
  }: {
    task: TaskEntry;
    /** With the app the row shows the task's icon (its own, its path's, its category's; lib/icons.ts). */
    app?: App;
    lang: Lang;
    today: string;
    selected?: boolean;
    marked?: boolean;
    onselect: (id: string) => void;
    /** The box of the row was used, with Shift (a range) or without; says whether the task is marked now. */
    onmark: (id: string, shift: boolean) => boolean;
    markLabel: string;
    /** How many findings of the check are about this task. */
    flagged?: number;
    flagTitle?: string;
    /** The areas the task touches when that is more than its own (from the links). */
    crossAreas?: readonly string[];
    crossTitle?: string;
    /** How many fields of the task are changed and not saved yet (the option to save fields with a button). */
    drafted?: number;
    /** What the row is for the context menu (a right click, the menu key, Shift+F10). */
    target?: ContextTarget;
    /** The date the list is in the order of (lib/sort.ts `sortStamp`), shown so the order can be seen. */
    stamp?: { kind: StampKind; date: string };
    /** The name this browser reserves under (lib/claims.ts): tells an own claim from one of somebody else. */
    claimant?: string;
    /**
     * The area of the task, shown on the row where a list mixes the areas (lib/areaBands.ts): a band in the area's
     * colour and its name before the title. The colour never stands alone.
     */
    area?: { label: string; name: string; colour: number };
    /** Marks the row on a click with Shift (`App.markClick`). */
    marker: Marker;
    /** The actions at the end of the row (`RowActions.svelte`): beside the row, never inside its button. */
    actions?: Snippet;
  } = $props();
  /** Whether the click on the box came with Shift: the change that follows it does not say. */
  let shift = false;
  const icon = $derived(
    app ? shownIcon({ kind: 'task', id: task.id, icon: task.icon, point: task.point, category: task.category }, app.pathIcons, app.categoryIcons) : null,
  );
  $effect(() => {
    if (app && task.point && !task.icon) app.wantPathIcons();
  });

  // A word this version does not know is shown as it is.
  // When the status and the state say the same word there is one mark (statusTags).
  const tags = $derived(
    statusTags(lang, shownStatus(task), task.readiness?.state === 'unknown' ? undefined : task.readiness?.state),
  );
  const due = $derived(isDue(task.remind, today));
  /** A date as the person chose to see dates (Options > Appearance); without the app as the vault writes it. The hints
   * and the words for a screen reader keep the date as written. */
  const shown = (date: string): string => (app ? app.showDate(date) : date);
  // A task that waits on purpose (parked) is not late.
  const overdue = $derived(task.status !== 'parked' && isOverdue(task.due, today));

  /**
   * A cell whose text is cut shows all of it in the hint popup. The kit reads `data-hint` when the pointer comes over
   * the element (on the document); this runs first, on the element, so the hint is there only while the text is cut.
   */
  function hintWhenCut(event: MouseEvent): void {
    const el = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('.id, .title') : null;
    if (el === null) return;
    if (el.scrollWidth > el.clientWidth) el.setAttribute('data-hint', el.textContent ?? '');
    else el.removeAttribute('data-hint');
  }
</script>

<div class="line row-host" class:marked class:banded={area !== undefined} style:--band={area ? `var(--area-${area.colour})` : undefined}>
<input
  type="checkbox"
  class="mark"
  checked={marked}
  aria-label={markLabel}
  data-hint={translate(lang, 'hint.form.mark')}
  data-box-id={task.id}
  onclick={(e) => (shift = e.shiftKey)}
  onchange={(e) => {
    e.currentTarget.checked = onmark(task.id, shift);
    shift = false;
  }}
/>
<!-- The mouseover only puts the whole text of a cut cell into its hint; the keyboard reaches the row as before. -->
<!-- svelte-ignore a11y_mouse_events_have_key_events -->
<button
  type="button"
  class="row"
  class:selected
  aria-current={selected ? 'true' : undefined}
  data-mark-id={task.id}
  use:markGesture={marker}
  onclick={() => onselect(task.id)}
  use:contextTarget={target}
  onmouseover={hintWhenCut}
>
  <span class="id" translate="no">{task.id}</span>
  <!-- The area stands beside the title, not in it: the title's cell holds the title alone (its hint when cut, the tests). -->
  <span class="what">{#if area}<span class="area" data-area={area.name}><span class="sr-only">{translate(lang, 'areas.row', { area: area.name })} </span><span aria-hidden="true">{area.label}</span></span>{/if}{#if app && icon}<ItemIcon {app} shown={icon} />{/if}<span class="title">{markHidden(task.title)}</span></span>
  <span class="meta">
    <!-- A sign carries its meaning only for the eye: a screen reader gets the word (the hint is the long form). -->
    {#if !task.valid}<span class="tag bad" data-hint={hintOf(lang, 'hint', 'invalid')}><span aria-hidden="true">!</span><span class="sr-only">{translate(lang, 'mark.invalid')}</span></span>{/if}
    {#if flagged > 0}<span class="tag bad" data-hint={flagTitle}><span aria-hidden="true">⚑ {flagged}</span><span class="sr-only">{translate(lang, 'mark.flagged', { n: flagged })}</span></span>{/if}
    {#if crossAreas.length >= 2}<span class="tag soft" data-hint={crossTitle}><span aria-hidden="true">↔ {crossAreas.length}</span><span class="sr-only">{translate(lang, 'mark.cross', { n: crossAreas.length })}</span></span>{/if}
    {#if drafted > 0}<span class="tag draft" data-hint={translate(lang, 'mark.draft', { n: drafted })}><span aria-hidden="true">✎ {drafted}</span><span class="sr-only">{translate(lang, 'mark.draft', { n: drafted })}</span></span>{/if}
    <ClaimTag {task} {lang} me={claimant} />
    {#if isLearning(task)}<span class="tag soft" data-learning data-hint={translate(lang, 'hint.learning')}>{translate(lang, 'mark.learning')}</span>{/if}
    {#if overdue}<span class="tag overdue" data-hint={translate(lang, 'overdue.hint', { date: task.due ?? '' })}><span aria-hidden="true">⚑ {shown(task.due ?? '')}</span><span class="sr-only">{translate(lang, 'mark.overdue', { date: task.due ?? '' })}</span></span>{/if}
    {#if due}<span class="tag due" data-hint={translate(lang, 'remind.due', { date: task.remind ?? '' })}><span aria-hidden="true">⏰ {shown(task.remind ?? '')}</span><span class="sr-only">{translate(lang, 'mark.due', { date: task.remind ?? '' })}</span></span>{/if}
    <!-- The due date and the reminder are there already when they are late or due. -->
    {#if stamp && !(stamp.kind === 'due' && overdue) && !(stamp.kind === 'remind' && due)}<span class="tag soft" data-stamp={stamp.kind} data-hint={shown(stamp.date) === stamp.date ? undefined : stamp.date}>{translate(lang, `sort.stamp.${stamp.kind}`, { date: shown(stamp.date) })}</span>{/if}
    <span class="tag" data-hint={tags.status.hint}>{tags.status.label}</span>
    {#if tags.state}<span class="tag soft" data-hint={tags.state.hint}>{tags.state.label}</span>{/if}
    <span class="tag soft" data-hint={hintOf(lang, 'hint', 'prio')}>{#if task.prio !== undefined}P{task.prio}{:else}<span aria-hidden="true">?</span><span class="sr-only">{translate(lang, 'mark.no_prio')}</span>{/if}</span>
    {#if task.effort}<span class="tag soft" data-hint={hintOf(lang, 'hint', 'effort')}>{task.effort}</span>{/if}
    {#if task.steps && task.steps.total > 0}
      <span class="tag soft" data-hint={hintOf(lang, 'hint', 'steps')}>{task.steps.ticked}/{task.steps.total}</span>
    {/if}
    {#if task.open_questions}
      <span class="tag" data-hint={hintOf(lang, 'hint', 'questions')}><span aria-hidden="true">?{task.open_questions}</span><span class="sr-only">{translate(lang, 'mark.questions', { n: task.open_questions })}</span></span>
    {/if}
  </span>
</button>
{@render actions?.()}
</div>

<style>
  .tag.draft {
    color: var(--accent);
    border-color: var(--accent);
  }
  .line {
    display: flex;
    align-items: center;
    border-bottom: 1px solid var(--border);
    /* The bar of actions asks how wide the row is (RowActions.svelte). */
    container: row-line / inline-size;
  }
  /* The band of the area: on the line, so the mark of the selected row (inside the button) stays beside it. */
  .line.banded {
    border-left: 3px solid var(--band);
  }
  .what {
    display: flex;
    align-items: baseline;
    min-width: 0;
  }
  /* The title keeps the width the row promises it (6rem, the least of its column): in a narrow window the name of the
     area gives way and is cut, never the title. The band and the id still say which area it is. */
  .what .title {
    flex: 1 0 6rem;
    min-width: 0;
  }
  .area {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-right: 0.45rem;
    padding: 0 0.35rem;
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--muted);
    font-size: 0.75rem;
  }
  .line.marked {
    background: var(--surface-2);
  }
  /* A press that starts on the box marks along the rows (lib/markMany.ts): there a finger does not scroll the list. */
  .mark {
    margin: 0 0 0 0.6rem;
    flex: none;
    touch-action: none;
  }
  .row {
    flex: 1;
    min-width: 0;
    display: grid;
    /* The title keeps a width of its own: the tags wrap before they push it to nothing. The id and the marks take
       the widths the head of the list was dragged to (--col-id, --col-meta), else these defaults; an id dragged wider
       than the row has room gives way before the title leaves the row. The marks have a
       width of their own too, not the width of what they hold, so that a mark that comes later (the links, `↔ n`) does
       not move the title: 18rem, at most 30 % of the row (a window of middle width keeps its titles), and less where
       the row has no room (the tags wrap; a narrow window does not scroll sideways). */
    grid-template-columns: minmax(min(8rem, var(--col-id, 8rem)), var(--col-id, 14rem)) minmax(6rem, 1fr) var(--col-meta, minmax(0, min(18rem, 30%)));
    gap: 0.75rem;
    align-items: baseline;
    width: 100%;
    text-align: left;
    padding: var(--row-pad-y, 0.4rem) 0.6rem;
    background: none;
    border: 0;
    cursor: pointer;
  }
  /* A row far off the screen is not laid out or painted. */
  .row {
    @supports (content-visibility: auto) {
      content-visibility: auto;
      contain-intrinsic-size: auto calc(1.4rem + 2 * var(--row-pad-y, 0.4rem));
    }
  }
  /* Inside the box: the list clips what is outside it, and the ring would
     show on two sides only. */
  .row:focus-visible {
    outline-offset: -2px;
  }
  .row:hover {
    background: var(--surface-2);
  }
  .row.selected {
    background: var(--surface-2);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .id {
    font-family: var(--mono);
    font-size: 0.8rem;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.3rem;
    /* Wider than this the tags take from the title; a row with many of them grows in height instead. */
    max-width: var(--col-meta, 18rem);
    min-width: 0;
  }
  .tag {
    white-space: nowrap;
  }
  /* One mark wider than the column (a claim with a long name) is cut there; it does not run over the title. */
  .meta > :global(*) {
    max-width: 100%;
    box-sizing: border-box;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tag.due,
  .tag.overdue {
    color: var(--warn);
    border-color: var(--warn);
  }
  .tag {
    font-size: 0.75rem;
    padding: 0 0.4rem;
    border-radius: 999px;
    border: 1px solid var(--border);
  }
  /* A word for the screen reader stands beside what the eye sees: text copied by hand takes only one of the two. */
  .sr-only {
    @supports (user-select: none) {
      user-select: none;
    }
  }
  .soft {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
    border-color: var(--bad);
  }
  /* A narrow row stacks: the title, the id and the marks, each over the whole width. In one line the title is left its
     6rem there, and the area and the marks lie over it. The dragged widths hold for the columns of a wide row only; the
     head shows no columns here either (ListColumnsHead.svelte, the same width). */
  @container row-line (max-width: 36rem) {
    .row {
      grid-template-columns: minmax(0, 1fr);
      row-gap: 0.2rem;
      @supports (content-visibility: auto) {
        contain-intrinsic-size: auto calc(4.2rem + 2 * var(--row-pad-y, 0.4rem));
      }
    }
    /* The title is what a row is read for: it stands first (in the markup the id does, and it is read out so). */
    .what {
      order: -1;
    }
    .meta {
      justify-content: flex-start;
      max-width: none;
      /* the button *More* of the row (RowActions.svelte) */
      padding-right: 2rem;
    }
  }
</style>
