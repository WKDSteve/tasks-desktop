<script lang="ts">
  // The head of the list: the names of its columns and the edges that set their widths. An edge is dragged with the
  // mouse or moved with the arrow keys; a double click or Enter gives the column its default width back.
  import { untrack, type Snippet } from 'svelte';
  import { COLUMN_KEYS, COLUMN_LIMITS, COLUMN_STEP, draggedWidth, withWidth, type ColumnKey, type ListColumns } from '../lib/columns';
  import { translate, type Key, type Lang } from '../lib/i18n';

  let {
    lang,
    columns,
    onlive,
    oncommit,
    lead,
    tail,
  }: {
    lang: Lang;
    columns: ListColumns;
    /** The widths while an edge moves (shown, not yet remembered). */
    onlive: (columns: ListColumns) => void;
    /** The widths when an edge is let go (remembered). */
    oncommit: (columns: ListColumns) => void;
    /** What stands over the boxes of the rows (the box for all of them). */
    lead?: Snippet;
    /** What the rows have after their columns (the bar of actions), as an empty place of the same width. */
    tail?: Snippet;
  } = $props();

  const t = (key: Key, params: Record<string, string | number> = {}) => translate(lang, key, params);

  let idCell: HTMLElement | undefined = $state();
  let metaCell: HTMLElement | undefined = $state();
  let drag: { key: ColumnKey; x: number; start: number } | null = null;

  /** The rows the default width of the marks is read from: enough to see the wide ones, not all of a long list. */
  const MEASURED_ROWS = 100;

  /**
   * The width a column has by default. The id lays out alike in the head and in every row. The marks have a width of
   * their own (18rem, at most 30 % of the row, less where the row has no room): the head holds
   * only their name, so the default is the widest of the rows drawn, and the name in the head when no row is drawn.
   */
  function defaultWidth(key: ColumnKey): number {
    const head = (key === 'id' ? idCell : metaCell)?.getBoundingClientRect().width ?? 0;
    if (key === 'id') return head;
    const rows = metaCell?.closest('.table')?.querySelectorAll<HTMLElement>('button.row .meta') ?? [];
    let widest = 0;
    for (let i = 0; i < Math.min(rows.length, MEASURED_ROWS); i += 1) {
      widest = Math.max(widest, rows[i]!.getBoundingClientRect().width);
    }
    return widest > 0 ? widest : head;
  }
  /** The width the column has now: the one it was given, else the one the default lays out. */
  const widthOf = (key: ColumnKey): number => columns[key] ?? defaultWidth(key);

  // The default widths the edges tell a screen reader. They are measured when an edge is reached (focus, pointer),
  // not at every drawing of the head: a drag draws it at every move, and the marks are measured over many rows.
  let shownDefault = $state<Record<ColumnKey, number>>({ id: 0, meta: 0 });
  function measure(key: ColumnKey): void {
    if (columns[key] === null) shownDefault = { ...shownDefault, [key]: defaultWidth(key) };
  }
  // Measured once after the list is painted, not while it is drawn: reading a size there laid the new list out at once,
  // in the task of the key, and each row read after a write laid it out again (2026-12-15: 50-100 ms of the first switch
  // to the list). Only the values for a screen reader wait for it; the columns themselves take their width from the
  // style, so nothing on the screen moves.
  $effect(() => {
    if (!(idCell && metaCell)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => untrack(() => COLUMN_KEYS.forEach(measure)));
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  });
  const valueOf = (key: ColumnKey): number => Math.round(columns[key] ?? shownDefault[key]);

  function down(event: PointerEvent, key: ColumnKey): void {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    drag = { key, x: event.clientX, start: widthOf(key) };
  }

  function move(event: PointerEvent): void {
    if (drag === null) return;
    onlive(withWidth(columns, drag.key, draggedWidth(drag.key, drag.start, event.clientX - drag.x)));
  }

  function up(): void {
    if (drag === null) return;
    drag = null;
    oncommit(columns);
  }

  function key(event: KeyboardEvent, key: ColumnKey): void {
    // The edge of the id sits on its right, the one of the marks on their left: the arrow moves the edge.
    const sign = key === 'id' ? 1 : -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const dx = event.key === 'ArrowRight' ? COLUMN_STEP : -COLUMN_STEP;
      oncommit(withWidth(columns, key, widthOf(key) + sign * dx));
    } else if (event.key === 'Enter' || event.key === 'Delete') {
      event.preventDefault();
      oncommit(withWidth(columns, key, null));
    }
  }
</script>

<div class="head">
  {#if lead}{@render lead()}{:else}<span class="mark-space" aria-hidden="true"></span>{/if}
  <div class="cols">
    <span class="cell" bind:this={idCell}>
      {t('list.col.id')}
      <!-- A focusable separator with a value is the ARIA window splitter; the lint does not count it as a widget. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <span
        class="edge right"
        role="separator"
        tabindex="0"
        aria-orientation="vertical"
        aria-label={t('list.col.edge', { col: t('list.col.id') })}
        aria-valuemin={COLUMN_LIMITS.id.min}
        aria-valuemax={COLUMN_LIMITS.id.max}
        aria-valuenow={valueOf('id')}
        data-hint={t('hint.list.col_edge')}
        onfocus={() => measure('id')}
        onpointerenter={() => measure('id')}
        onpointerdown={(e) => down(e, 'id')}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={up}
        ondblclick={() => oncommit(withWidth(columns, 'id', null))}
        onkeydown={(e) => key(e, 'id')}
      ></span>
    </span>
    <span class="cell">{t('list.col.title')}</span>
    <span class="cell meta" bind:this={metaCell}>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <span
        class="edge left"
        role="separator"
        tabindex="0"
        aria-orientation="vertical"
        aria-label={t('list.col.edge', { col: t('list.col.meta') })}
        aria-valuemin={COLUMN_LIMITS.meta.min}
        aria-valuemax={COLUMN_LIMITS.meta.max}
        aria-valuenow={valueOf('meta')}
        data-hint={t('hint.list.col_edge')}
        onfocus={() => measure('meta')}
        onpointerenter={() => measure('meta')}
        onpointerdown={(e) => down(e, 'meta')}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={up}
        ondblclick={() => oncommit(withWidth(columns, 'meta', null))}
        onkeydown={(e) => key(e, 'meta')}
      ></span>
      {t('list.col.meta')}
    </span>
  </div>
  {@render tail?.()}
</div>

<style>
  .head {
    display: flex;
    align-items: center;
    border-bottom: 1px solid var(--border);
    /* As wide as a row, and asked the same question (TaskRow.svelte). */
    container: list-head / inline-size;
    font-size: 0.75rem;
    color: var(--muted);
    @supports (user-select: none) {
      user-select: none;
    }
  }
  /* As wide as the box that marks a row, so the names stand over their columns. */
  .mark-space {
    flex: none;
    width: calc(13px + 0.6rem);
  }
  .cols {
    flex: 1;
    min-width: 0;
    display: grid;
    /* The same columns as the rows (TaskRow.svelte). */
    grid-template-columns: var(--col-id, minmax(8rem, 14rem)) minmax(6rem, 1fr) var(--col-meta, minmax(0, min(18rem, 30%)));
    gap: 0.75rem;
    padding: 0.25rem 0.6rem;
  }
  /* The rows below have two lines and no columns: no names and no edges to drag. The box for all rows stays. The head
     is wider than a row by the scroll bar of the list (at most 1.25rem), so it asks for that much more. */
  @container list-head (max-width: 37.25rem) {
    .cols {
      display: none;
    }
  }
  /* The actions of a narrow row stand below it (RowActions.svelte): no room for them is kept beside the names. */
  @container list-head (max-width: 53.25rem) {
    :global(.actions-space) {
      display: none;
    }
  }
  .cell {
    position: relative;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .cell.meta {
    text-align: right;
    min-width: 3rem;
  }
  .edge {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0.5rem;
    cursor: col-resize;
    touch-action: none;
  }
  .edge.right {
    right: 0;
    border-right: 2px solid var(--border);
  }
  .edge.left {
    left: 0;
    border-left: 2px solid var(--border);
  }
  .edge:hover,
  .edge:focus-visible {
    border-color: var(--accent);
  }
</style>
