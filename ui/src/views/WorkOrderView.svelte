<script lang="ts">
  // The working order of an area: the open tasks in the order to work through them, each row with what decided its
  // place, and apart what cannot be started now. The order and every reason are the engine's (`tasks.work_order`,
  // capability `work_order`; WEB-13): the page asks, shows and sends a wish to place one task before or after another
  // (`reorder` with `basis: work_order` and the area, capability `reorder_area`). Dependencies always win: whether a place can be
  // taken is the engine's answer, shown as it is, and after a write the list is read again and compared - a row the
  // engine left where it was is said so. A row is moved by its grip (mouse, pen, finger), by Alt+Up and Alt+Down on the
  // grip, or by the two arrow buttons of the row; the way back is the Undo of the toast, for every file written.
  import { tick, untrack } from 'svelte';
  import Info from 'appkit-ui/Info.svelte';
  import type { App } from '../lib/app.svelte';
  import { ApiError, type Op } from '../lib/api';
  import type { WorkOrder } from '../lib/contract';
  import type { Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';
  import {
    CONFIRM_ABOVE,
    ORDER_ACTORS,
    VARIANTS,
    dropTarget,
    movable,
    moveOp,
    placeOf,
    queryOf,
    sameOrder,
    slotOf,
    stepTarget,
    type OrderActor,
    type OrderQuery,
    type Target,
    type Variant,
  } from '../lib/workOrder';
  import { workOrderTexts, type WorkOrderKey } from '../lib/workOrderTexts';

  let { app }: { app: App } = $props();
  const t = (key: WorkOrderKey | Key, params: Record<string, string | number> = {}) => workOrderTexts.t(app.lang, key, params);

  const usable = $derived(app.can('work_order'));
  const areas = $derived(app.areaNames);

  // What is asked: the area (the one the filter of the page names, if it names exactly one; else the first), the
  // variant, a plan put first and for whom.
  let area = $state('');
  let variant = $state<Variant>('default');
  let firstPlan = $state('');
  let actor = $state<OrderActor | ''>('');
  $effect(() => {
    if (area !== '' && areas.includes(area)) return;
    const named = untrack(() => app.filter.areas);
    const only = named.length === 1 ? named[0] : undefined;
    area = only !== undefined && areas.includes(only) ? only : (areas[0] ?? '');
  });
  const plans = $derived((app.snapshot?.plans ?? []).filter((p) => p.id.startsWith(`${area}/`)));
  $effect(() => {
    if (firstPlan !== '' && !plans.some((p) => p.id === firstPlan)) firstPlan = '';
  });
  const query = $derived<OrderQuery>({ area, variant, firstPlan, actor });

  let doc = $state<WorkOrder | null>(null);
  let problem = $state<string | null>(null);
  let asked = 0;
  let newest: Promise<WorkOrder | null> = Promise.resolve(null);
  /**
   * Ask the engine for the order and draw it. A read that a newer one overtook answers with what the newer one read: who
   * waits for the list after a write is told of the newest list, not of none.
   */
  function read(): Promise<WorkOrder | null> {
    const q = query;
    if (!usable || q.area === '') return Promise.resolve(null);
    const mine = ++asked;
    const run = (async (): Promise<WorkOrder | null> => {
      try {
        const answer = await app.workOrder(queryOf(q));
        if (mine !== asked) return newest;
        doc = answer;
        problem = null;
        return answer;
      } catch (error) {
        if (mine !== asked) return newest;
        problem = error instanceof ApiError ? error.message : String(error);
        return null;
      }
    })();
    newest = run;
    return run;
  }
  // Read when the view opens, when what is asked changes, after every write and when the hub tells of a change.
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void query;
    untrack(() => void read());
  });
  // Another area or order: the list of before says nothing about it.
  $effect(() => {
    void query;
    untrack(() => {
      doc = null;
      problem = null;
      note = null;
      pending = null;
    });
  });

  const byId = $derived(new Map(app.tasks.map((task) => [task.id, task])));
  /** The title as it is shown and said: characters that cannot be seen are marked, in a row and in a note alike. */
  const titleOf = (id: string): string => markHidden(byId.get(id)?.title ?? id);
  const entries = $derived(doc?.entries ?? []);
  const ids = $derived(entries.map((e) => e.id));
  const held = $derived(doc?.held ?? []);
  const canMove = $derived(!app.readOnly && app.can('reorder_area') && movable(query));

  /** What came of the last move, said in the page (the toast keeps the way back). */
  let note = $state<{ kind: 'ok' | 'kept' | 'refused'; text: string } | null>(null);
  /** A move that writes more than a few files waits here for a yes. */
  let pending = $state<{ op: Op; id: string; n: number } | null>(null);
  let busy = $state(false);
  let root = $state<HTMLElement | null>(null);
  let confirmButton = $state<HTMLButtonElement | null>(null);

  /** The control of row `id` gets the focus back after the list was drawn again (the row may have moved). */
  async function refocus(id: string, control: 'grip' | 'up' | 'down'): Promise<void> {
    await tick();
    const row = [...(root?.querySelectorAll<HTMLElement>('li[data-id]') ?? [])].find((li) => li.dataset['id'] === id);
    if (!row) return;
    // Whoever went on to another control meanwhile (the search, the area) stays there.
    const now = document.activeElement;
    if (now && now !== document.body && !list?.contains(now)) return;
    row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const wanted = row.querySelector<HTMLButtonElement>(`button[data-control="${control}"]`);
    // A row that reached the edge has its arrow disabled: the grip of the same row takes the focus.
    const target = wanted && !wanted.disabled ? wanted : row.querySelector<HTMLButtonElement>('button[data-control="grip"]');
    target?.focus({ preventScroll: true });
  }

  /** The control that gets the focus back once the controls can take it again (they are disabled while a move runs). */
  let back: { id: string; control: 'grip' | 'up' | 'down' } | null = null;
  async function release(): Promise<void> {
    busy = false;
    const to = back;
    back = null;
    if (to) await refocus(to.id, to.control);
  }

  async function send(op: Op, id: string, control: 'grip' | 'up' | 'down'): Promise<void> {
    const before = ids;
    const title = titleOf(id);
    const of = query;
    const result = await app.moveInOrder(op);
    if (result?.ok) {
      const answer = await read();
      // Another area or order was chosen meanwhile: the list now shown says nothing about this move.
      if (of !== query) return;
      // Without a new list nobody knows where the row stands now: the line above the list says that it is an old one.
      if (answer) {
        const after = answer.entries.map((e) => e.id);
        note = sameOrder(before, after)
          ? { kind: 'kept', text: t('workorder.kept', { title }) }
          : { kind: 'ok', text: t('workorder.moved', { title, n: placeOf(after, id) }) };
      }
    }
    back = { id, control };
  }

  async function move(id: string, target: Target, control: 'grip' | 'up' | 'down'): Promise<void> {
    if (busy || !canMove) return;
    busy = true;
    note = null;
    pending = null;
    const of = query;
    try {
      const op = moveOp(id, target, of.area, byId.get(id)?.etag);
      const preview = await app.previewOrderMove(op);
      // Another area or order was chosen meanwhile: the move is dropped, as an open question is.
      if (preview === null || of !== query) return;
      if (!preview.ok) {
        note = { kind: 'refused', text: t('workorder.refused', { title: titleOf(id), message: preview.message }) };
        back = { id, control };
        return;
      }
      if (preview.writes > CONFIRM_ABOVE) {
        pending = { op, id, n: preview.writes };
        await tick();
        confirmButton?.focus();
        return;
      }
      await send(op, id, control);
    } finally {
      await release();
    }
  }

  async function confirm(): Promise<void> {
    const wish = pending;
    if (!wish || busy) return;
    busy = true;
    pending = null;
    try {
      await send(wish.op, wish.id, 'grip');
    } finally {
      await release();
    }
  }

  function leave(): void {
    const id = pending?.id;
    pending = null;
    if (id !== undefined) void refocus(id, 'grip');
  }

  function step(id: string, dir: 1 | -1, control: 'grip' | 'up' | 'down'): void {
    const target = stepTarget(ids, id, dir);
    if (target) void move(id, target, control);
  }

  function gripKey(event: KeyboardEvent, id: string): void {
    if (event.key === 'Escape' && drag) {
      event.preventDefault();
      endDrag(true);
      return;
    }
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    step(id, event.key === 'ArrowDown' ? 1 : -1, 'grip');
  }

  // ── dragging a row by its grip ─────────────────────────────────────────
  // One pointer is followed (a second touch starts nothing); the row stays in its slot and a line marks where it would
  // go; the list is changed once, on release, by the engine's answer. Escape and a lost pointer cancel.
  let drag = $state<{ id: string; pointer: number; target: Target | null; startY: number; moved: boolean }>();
  let list = $state<HTMLOListElement | null>(null);
  let markerTop = $state(0);
  let lastY = 0;
  let scroller: HTMLElement | null = null;
  let frame = 0;

  const rowsOf = (): HTMLElement[] => [...(list?.querySelectorAll<HTMLElement>(':scope > li[data-id]') ?? [])];

  function place(y: number): void {
    if (!drag || !list) return;
    const rects = rowsOf().map((row) => row.getBoundingClientRect());
    const slot = slotOf(rects.map((r) => r.top + r.height / 2), y);
    // What is kept is the row the line stands at, not its number: the list may be another one on release.
    drag.target = dropTarget(ids, drag.id, slot);
    mark();
  }

  /** Put the line at the edge of the row the drag aims at, as the list stands now. */
  function mark(): void {
    const target = drag?.target;
    if (!target || !list) return;
    const rows = rowsOf();
    const at = rows.findIndex((row) => row.dataset['id'] === target.id);
    if (at < 0) return;
    const slot = target.place === 'before' ? at : at + 1;
    const box = list.getBoundingClientRect();
    const above = rows[slot - 1]?.getBoundingClientRect();
    const below = rows[slot]?.getBoundingClientRect();
    const edge = above && below ? (above.bottom + below.top) / 2 : below ? below.top : (above?.bottom ?? box.top);
    markerTop = edge - box.top;
  }

  // A new list while a row is held (another session wrote): the line follows its row; a held row that left the list
  // ends the drag, and so does a row to aim at that left - the pointer finds a new one with its next move.
  $effect(() => {
    const now = ids;
    untrack(() => {
      if (!drag) return;
      if (!now.includes(drag.id)) {
        const title = titleOf(drag.id);
        endDrag(true);
        note = { kind: 'kept', text: t('workorder.gone', { title }) };
        return;
      }
      if (drag.target && !now.includes(drag.target.id)) drag.target = null;
      void tick().then(mark);
    });
  });

  /** While the pointer is near the top or bottom of what scrolls, scroll it, and find the place again. */
  function autoScroll(): void {
    if (!drag) return;
    const el = scroller;
    if (el && drag.moved) {
      const box = el === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : el.getBoundingClientRect();
      const zone = 48;
      const into = lastY < box.top + zone ? lastY - (box.top + zone) : lastY > box.bottom - zone ? lastY - (box.bottom - zone) : 0;
      if (into !== 0) {
        el.scrollTop += Math.max(-18, Math.min(18, into / 3));
        place(lastY);
      }
    }
    frame = requestAnimationFrame(autoScroll);
  }

  function scrollParent(from: HTMLElement): HTMLElement | null {
    for (let el = from.parentElement; el; el = el.parentElement) {
      const overflow = getComputedStyle(el).overflowY;
      if ((overflow === 'auto' || overflow === 'scroll') && el.scrollHeight > el.clientHeight) return el;
    }
    return (document.scrollingElement as HTMLElement | null) ?? null;
  }

  function gripDown(event: PointerEvent, id: string): void {
    if (drag || busy || !canMove || event.button !== 0) return;
    if (app.refusesKeyWrite()) return;
    const grip = event.currentTarget as HTMLElement;
    grip.setPointerCapture(event.pointerId);
    drag = { id, pointer: event.pointerId, target: null, startY: event.clientY, moved: false };
    note = null;
    pending = null;
    lastY = event.clientY;
    scroller = scrollParent(grip);
    frame = requestAnimationFrame(autoScroll);
  }

  function gripMove(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointer) return;
    lastY = event.clientY;
    // A press alone moves nothing: a grip near the edge of what scrolls would roll the list away under the pointer.
    if (!drag.moved && Math.abs(lastY - drag.startY) < 4) return;
    drag.moved = true;
    place(lastY);
  }

  function endDrag(cancelled: boolean): void {
    const was = drag;
    if (!was) return;
    cancelAnimationFrame(frame);
    drag = undefined;
    scroller = null;
    if (cancelled) {
      note = { kind: 'ok', text: t('workorder.cancelled') };
      return;
    }
    if (was.target && ids.includes(was.id) && ids.includes(was.target.id)) void move(was.id, was.target, 'grip');
  }

  function gripUp(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointer) return;
    endDrag(false);
  }

  function gripLost(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointer) return;
    endDrag(true);
  }

  $effect(() => () => cancelAnimationFrame(frame));
</script>

<section class="workorder" aria-label={t('nav.workorder')} bind:this={root} class:dragging={drag !== undefined}>
  <header>
    <div class="head">
      <h2>{t('nav.workorder')}</h2>
      <Info hint={t('workorder.intro')} label={t('hint.about', { what: t('nav.workorder') })} />
      {#if doc}<p class="count" data-workorder-count>{t('workorder.count', { n: entries.length, held: held.length })}</p>{/if}
    </div>
    {#if usable && areas.length > 0}
      <div class="asks">
        <label data-hint={t('workorder.area.hint')}>
          <span>{t('workorder.area')}</span>
          <select bind:value={area} data-workorder-area>
            {#each areas as name (name)}<option value={name}>{name}</option>{/each}
          </select>
        </label>
        <label data-hint={t('workorder.variant.hint')}>
          <span>{t('workorder.variant')}</span>
          <select bind:value={variant} data-workorder-variant>
            {#each VARIANTS as v (v)}<option value={v}>{t(`workorder.variant.${v}`)}</option>{/each}
          </select>
        </label>
        <label data-hint={t('workorder.first_plan.hint')}>
          <span>{t('workorder.first_plan')}</span>
          <select bind:value={firstPlan} data-workorder-plan>
            <option value="">{t('workorder.first_plan.none')}</option>
            {#each plans as plan (plan.id)}<option value={plan.id}>{markHidden(plan.title ?? plan.id)}</option>{/each}
          </select>
        </label>
        <label data-hint={t('workorder.actor.hint')}>
          <span>{t('workorder.actor')}</span>
          <select bind:value={actor} data-workorder-actor>
            <option value="">{t('workorder.actor.all')}</option>
            {#each ORDER_ACTORS as who (who)}<option value={who}>{t(`actor.${who}` as Key)}</option>{/each}
          </select>
        </label>
        <button
          type="button"
          class="next"
          data-workorder-next
          disabled={entries.length === 0}
          onclick={() => {
            const first = entries[0];
            if (first) app.peek(first.id);
          }}>{t('workorder.next')}</button
        >
      </div>
    {/if}
  </header>

  {#if !usable}
    <p class="state">{t('workorder.unusable')}</p>
  {:else if areas.length === 0}
    <p class="state">{t('workorder.no_area')}</p>
  {:else if problem !== null && doc === null}
    <p class="state" role="alert">{t('workorder.problem', { message: problem })}</p>
  {:else if doc === null}
    <p class="state">{t('workorder.loading')}</p>
  {:else}
    {#if app.readOnly}
      <p class="fixed" data-workorder-fixed>{t('workorder.read_only')}</p>
    {:else if !movable(query)}
      <p class="fixed" data-workorder-fixed>{t('workorder.fixed')}</p>
    {:else if !canMove}
      <p class="fixed" data-workorder-fixed>{t('workorder.old_engine')}</p>
    {/if}
    {#if (doc.incomplete?.length ?? 0) > 0}
      <p class="fixed">{t('workorder.incomplete', { n: doc.incomplete.length })}</p>
    {/if}
    {#if problem !== null}
      <p class="stale" role="alert" data-workorder-stale>{t('workorder.stale', { message: problem })}</p>
    {/if}
    {#if canMove && entries.length > 1}
      <p class="fixed" id="workorder-grip-hint">{t('workorder.grip.hint')}</p>
    {/if}
    <div class="said" role="status" aria-live="polite" data-workorder-note={note?.kind ?? ''}>
      {#if note}<p class={note.kind}>{note.text}</p>{/if}
    </div>
    {#if pending}
      <div class="confirm" role="group" aria-label={t('workorder.confirm', { n: pending.n })} data-workorder-confirm>
        <p>{t('workorder.confirm', { n: pending.n })}</p>
        <button type="button" class="yes" bind:this={confirmButton} onclick={() => void confirm()}
          >{t('workorder.confirm.yes', { n: pending.n })}</button
        >
        <button type="button" onclick={leave}>{t('workorder.confirm.no')}</button>
      </div>
    {/if}

    {#if entries.length === 0}
      <p class="state" data-workorder-empty>{t('workorder.empty')}</p>
    {:else}
      <ol class="rows" bind:this={list} aria-label={t('workorder.list', { area })} data-workorder-rows>
        {#each entries as entry, i (entry.id)}
          {@const title = titleOf(entry.id)}
          <li data-id={entry.id} class:lifted={drag?.id === entry.id}>
            <span class="place" aria-hidden="true">{t('workorder.place', { n: i + 1 })}</span>
            {#if canMove}
              <button
                type="button"
                class="grip"
                data-control="grip"
                aria-label={t('workorder.grip', { title, n: i + 1, total: entries.length })}
                aria-describedby="workorder-grip-hint"
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                disabled={busy}
                onpointerdown={(e) => gripDown(e, entry.id)}
                onpointermove={gripMove}
                onpointerup={gripUp}
                onpointercancel={gripLost}
                onlostpointercapture={gripLost}
                onkeydown={(e) => gripKey(e, entry.id)}
              >
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
                  <circle cx="5.5" cy="4" r="1.3" /><circle cx="10.5" cy="4" r="1.3" />
                  <circle cx="5.5" cy="8" r="1.3" /><circle cx="10.5" cy="8" r="1.3" />
                  <circle cx="5.5" cy="12" r="1.3" /><circle cx="10.5" cy="12" r="1.3" />
                </svg>
              </button>
            {/if}
            <div class="what">
              <button type="button" class="title" aria-label={t('workorder.open', { title })} onclick={() => app.peek(entry.id)}>{title}</button>
              <span class="id" translate="no">{entry.id}</span>
              <p class="why" data-workorder-why>{markHidden(entry.why)}</p>
            </div>
            <div class="who">
              {#if entry.actor}<span class="chip">{t(`actor.${entry.actor}` as Key)}</span>{/if}
              {#if entry.claimed_by}<span class="chip claimed">{t('workorder.claimed', { by: markHidden(entry.claimed_by) })}</span>{/if}
            </div>
            {#if canMove}
              <div class="steps">
                <button
                  type="button"
                  data-control="up"
                  aria-label={t('workorder.up', { title })}
                  disabled={busy || i === 0}
                  onclick={() => step(entry.id, -1, 'up')}
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M8 3.5 13 9.5H3z" /></svg>
                </button>
                <button
                  type="button"
                  data-control="down"
                  aria-label={t('workorder.down', { title })}
                  disabled={busy || i === entries.length - 1}
                  onclick={() => step(entry.id, 1, 'down')}
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M8 12.5 3 6.5h10z" /></svg>
                </button>
              </div>
            {/if}
          </li>
        {/each}
        {#if drag && drag.target !== null}
          <li class="marker" aria-hidden="true" style:top="{markerTop}px" data-workorder-marker></li>
        {/if}
      </ol>
    {/if}

    {#if held.length > 0}
      <section class="held" aria-labelledby="workorder-held">
        <h3 id="workorder-held">{t('workorder.held')} <span class="n">{held.length}</span></h3>
        <p class="about">{t('workorder.held.intro')}</p>
        <ul data-workorder-held>
          {#each held as entry (entry.id)}
            {@const title = titleOf(entry.id)}
            <li data-id={entry.id} data-code={entry.code}>
              <div class="what">
                {#if byId.has(entry.id)}
                  <button type="button" class="title" aria-label={t('workorder.open', { title })} onclick={() => app.peek(entry.id)}>{title}</button>
                {:else}
                  <span class="title">{title}</span>
                {/if}
                <span class="id" translate="no">{entry.id}</span>
                <p class="why">
                  <span class="code">{t(`workorder.held.${entry.code}`)}</span>
                  {#if (entry.waits_for?.length ?? 0) > 0}
                    <span>{t('workorder.held.waits_for', { ids: markHidden((entry.waits_for ?? []).join(', ')) })}</span>
                  {/if}
                </p>
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {/if}
</section>

<style>
  .workorder {
    max-inline-size: var(--reading-width);
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.7rem 0.8rem 1rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .workorder.dragging,
  .workorder.dragging :global(*) {
    cursor: grabbing;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  h2 {
    margin: 0;
    font-size: 1.05rem;
  }
  .count {
    margin: 0 0 0 auto;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .asks {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.5rem 0.9rem;
    margin-top: 0.5rem;
  }
  .asks label {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    font-size: 0.8rem;
    color: var(--muted);
    min-width: 0;
  }
  .asks select {
    max-width: 16rem;
  }
  .next {
    margin-left: auto;
  }
  .asks select,
  .next,
  .confirm button,
  .steps button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font: inherit;
  }
  .next,
  .confirm button {
    padding: 0.3rem 0.7rem;
    cursor: pointer;
  }
  .asks select {
    padding: 0.25rem 0.4rem;
  }
  .steps button:not(:disabled) {
    cursor: pointer;
  }
  .steps button:disabled {
    color: var(--muted);
    opacity: 0.5;
  }
  :is(.next, .confirm button, .steps button):hover:not(:disabled) {
    background: var(--surface-2);
  }
  .confirm .yes {
    border-color: var(--accent);
  }
  .state,
  .fixed,
  .about {
    margin: 0;
    color: var(--muted);
    font-size: 0.9rem;
  }
  .said {
    min-height: 0;
  }
  .said p {
    margin: 0;
    padding: 0.35rem 0.6rem;
    border-radius: var(--radius);
    background: var(--surface-2);
    border-inline-start: 3px solid var(--ok);
    font-size: 0.9rem;
  }
  .stale {
    margin: 0;
    padding: 0.35rem 0.6rem;
    border: 1px solid var(--warn);
    border-radius: var(--radius);
    background: var(--surface-2);
    font-size: 0.9rem;
  }
  .said p.kept,
  .said p.refused {
    border-inline-start-color: var(--warn);
  }
  .confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.45rem 0.6rem;
    border: 1px solid var(--warn);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .confirm p {
    margin: 0;
    flex: 1 1 16rem;
    font-size: 0.9rem;
  }
  .rows,
  .held ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .rows {
    position: relative;
  }
  .rows > li:not(.marker),
  .held li {
    display: grid;
    grid-template-columns: 2.2rem auto minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 0.5rem;
    padding: 0.4rem 0.3rem;
    border-bottom: 1px solid var(--border);
    scroll-margin: 0.6rem;
  }
  .held li {
    grid-template-columns: minmax(0, 1fr);
  }
  .rows > li.lifted {
    background: var(--surface-2);
    opacity: 0.6;
  }
  .rows > li:has(.grip:focus-visible) {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .marker {
    position: absolute;
    left: 0;
    right: 0;
    height: 0;
    border-top: 3px solid var(--accent);
    transform: translateY(-1.5px);
    pointer-events: none;
  }
  .place {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    text-align: end;
    font-size: 0.85rem;
  }
  .grip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius);
    background: none;
    color: var(--muted);
    cursor: grab;
    touch-action: none;
    -webkit-user-select: none;
    @supports (user-select: none) {
      user-select: none;
    }
  }
  .grip:is(:hover, :focus-visible):not(:disabled) {
    background: var(--surface-2);
    color: var(--text);
  }
  .grip svg,
  .steps svg {
    fill: currentColor;
  }
  .what {
    min-width: 0;
  }
  .title {
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    font-weight: 600;
    text-align: start;
    overflow-wrap: anywhere;
  }
  button.title {
    cursor: pointer;
  }
  button.title:hover {
    text-decoration: underline;
  }
  .id {
    margin-inline-start: 0.4rem;
    color: var(--muted);
    font-family: var(--mono);
    font-size: 0.75rem;
    overflow-wrap: anywhere;
  }
  .why {
    margin: 0.1rem 0 0;
    color: var(--muted);
    font-size: 0.85rem;
    overflow-wrap: anywhere;
  }
  .why .code {
    color: var(--text);
    margin-inline-end: 0.4rem;
  }
  .who {
    display: flex;
    flex-wrap: wrap;
    justify-content: end;
    gap: 0.3rem;
  }
  .chip {
    padding: 0.05rem 0.45rem;
    border: 1px solid var(--border);
    border-radius: 999px;
    font-size: 0.75rem;
    white-space: nowrap;
  }
  .chip.claimed {
    border-color: var(--warn);
  }
  .steps {
    display: flex;
    gap: 0.2rem;
  }
  .steps button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    padding: 0;
  }
  .held h3 {
    margin: 0.6rem 0 0.1rem;
    font-size: 0.95rem;
  }
  .held .n {
    color: var(--muted);
    font-weight: 400;
  }
  /* Narrow: who a row is for moves below its text, the grip and the arrows keep their place and their size. */
  @media (max-width: 34rem) {
    .rows > li:not(.marker) {
      grid-template-columns: 1.6rem auto minmax(0, 1fr) auto;
    }
    .who {
      grid-column: 3 / -1;
      grid-row: 2;
      justify-content: start;
    }
    .steps {
      grid-column: 4;
      grid-row: 1;
      flex-direction: column;
    }
    .next {
      margin-left: 0;
    }
  }
</style>
