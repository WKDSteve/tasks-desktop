// Many tasks of the list marked in one go: a drag along the boxes of the rows (mouse, pen or finger), Shift with the arrow
// keys, Space on a row and Ctrl+A. Both ranges grow and shrink with where the pointer or the focus is, on top of the marks
// there were before them. Shift with a click is `markGesture` (lib/markDom.ts) and the box of the row (TaskRow.svelte).

import { rangeOf } from './bulk';

/** What this needs of the page (`App`). */
export interface ManyMarker {
  readonly marks: readonly string[];
  readonly markSet: ReadonlySet<string>;
  spanMarks(base: readonly string[], ids: readonly string[], on: boolean, end: string): void;
  toggleMark(id: string): boolean;
}

export interface MarkManyOptions {
  app: ManyMarker;
  /** Mark everything the list shows (Ctrl+A). */
  all: () => void;
  /** A drag over the boxes begins or is over: the list must not move under the pointer meanwhile. */
  dragging?: (on: boolean) => void;
}

const BOX = 'input[data-box-id]';
const ROW = 'button.row[data-mark-id]';

/** How near to the edge of the list a drag scrolls it, and how far in a frame. */
const EDGE = 28;
const STEP = 14;

const boxOf = (target: EventTarget | null): HTMLInputElement | null =>
  target instanceof Element ? target.closest<HTMLInputElement>(BOX) : null;
const rowOf = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>(ROW) : null);

/** The nearest element around `node` (itself included) that scrolls up and down. */
function scrollerOf(node: HTMLElement): HTMLElement | null {
  for (let el: HTMLElement | null = node; el !== null; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}

export function markMany(node: HTMLElement, options: MarkManyOptions): { update(next: MarkManyOptions): void; destroy(): void } {
  let opts = options;
  const doc = node.ownerDocument;
  const win = doc.defaultView ?? window;

  const idsOf = (): string[] => [...node.querySelectorAll<HTMLElement>(BOX)].map((el) => el.dataset['boxId'] ?? '');

  // ── the drag ──────────────────────────────────────────────────────────
  let drag: {
    pointer: number;
    /** The middle of the box it began on: the rows are found along this line, wherever the pointer strays sideways. */
    x: number;
    y: number;
    from: string;
    last: string;
    on: boolean;
    base: readonly string[];
    order: string[];
    moved: boolean;
    scroller: HTMLElement | null;
  } | null = null;
  let frame = 0;
  // The click that follows a drag back to the box it began on is part of the drag.
  let swallow = false;

  /** The task of the row at the height the pointer has. */
  function idAt(y: number): string | undefined {
    if (drag === null) return undefined;
    const line = doc.elementFromPoint(drag.x, y)?.closest('.line');
    return line?.querySelector<HTMLElement>(BOX)?.dataset['boxId'];
  }
  function reach(): void {
    if (drag === null) return;
    const id = idAt(drag.y);
    if (id === undefined || id === drag.last || !node.contains(doc.elementFromPoint(drag.x, drag.y))) return;
    // The rows of a long list come in frames: one that was not there at the start is looked up again.
    if (!drag.order.includes(id)) drag.order = idsOf();
    if (!drag.moved) opts.dragging?.(true);
    drag.moved = true;
    drag.last = id;
    opts.app.spanMarks(drag.base, rangeOf(drag.order, drag.from, id), drag.on, id);
  }
  /** While the pointer rests at the edge of the list, the list goes on under it. */
  function scroll(): void {
    frame = 0;
    if (drag === null || drag.scroller === null) return;
    const box = drag.scroller.getBoundingClientRect();
    const step = drag.y < box.top + EDGE ? -STEP : drag.y > box.bottom - EDGE ? STEP : 0;
    if (step === 0) return;
    const before = drag.scroller.scrollTop;
    drag.scroller.scrollTop = before + step;
    // Past the edge there is no row under the pointer: the outermost one counts.
    drag.y = Math.min(Math.max(drag.y, box.top + 4), box.bottom - 4);
    reach();
    if (drag.scroller.scrollTop !== before) frame = win.requestAnimationFrame(scroll);
  }

  function down(e: PointerEvent): void {
    swallow = false;
    const box = boxOf(e.target);
    const id = box?.dataset['boxId'];
    if (box === null || id === undefined || e.button !== 0 || !e.isPrimary || e.shiftKey || e.ctrlKey || e.metaKey) return;
    const at = box.getBoundingClientRect();
    drag = {
      pointer: e.pointerId,
      x: at.left + at.width / 2,
      y: e.clientY,
      from: id,
      last: id,
      on: !opts.app.markSet.has(id),
      base: opts.app.marks,
      order: idsOf(),
      moved: false,
      scroller: scrollerOf(node.querySelector<HTMLElement>('.rows') ?? node),
    };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
    win.addEventListener('pointercancel', up);
    doc.addEventListener('selectstart', noSelection);
  }
  function move(e: PointerEvent): void {
    if (drag === null || e.pointerId !== drag.pointer) return;
    drag.y = e.clientY;
    reach();
    if (frame === 0) frame = win.requestAnimationFrame(scroll);
  }
  function up(e: PointerEvent): void {
    if (drag === null || e.pointerId !== drag.pointer) return;
    swallow = drag.moved && e.type === 'pointerup';
    end();
  }
  function end(): void {
    if (drag?.moved) opts.dragging?.(false);
    drag = null;
    if (frame !== 0) win.cancelAnimationFrame(frame);
    frame = 0;
    win.removeEventListener('pointermove', move);
    win.removeEventListener('pointerup', up);
    win.removeEventListener('pointercancel', up);
    doc.removeEventListener('selectstart', noSelection);
  }
  const noSelection = (e: Event): void => e.preventDefault();
  function click(e: MouseEvent): void {
    if (!swallow) return;
    swallow = false;
    // Only the click the browser makes of the drag's own press and release, not one of a key or a script.
    if (boxOf(e.target) === null || e.detail === 0) return;
    e.preventDefault();
    e.stopPropagation();
  }

  // ── the keys ──────────────────────────────────────────────────────────
  /** The range the arrow keys are drawing; another change of the marks or another place of the focus ends it. */
  let span: { from: string; last: string; base: readonly string[]; made: readonly string[] } | null = null;

  function key(e: KeyboardEvent): void {
    const box = boxOf(e.target);
    const row = rowOf(e.target);
    const id = box?.dataset['boxId'] ?? row?.dataset['markId'];
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
      // In a field Ctrl+A is the text of the field; everywhere else in the list it is the list.
      const field = e.target instanceof HTMLInputElement && e.target.type !== 'checkbox';
      if (field || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      opts.all();
      return;
    }
    if (id === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ' && !e.shiftKey && row !== null) {
      // Enter opens the task; Space marks it (the box does so by itself).
      e.preventDefault();
      if (!e.repeat) opts.app.toggleMark(id);
      return;
    }
    if (!e.shiftKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const all = [...node.querySelectorAll<HTMLElement>(box === null ? ROW : BOX)];
    const next = all[all.indexOf((box ?? row) as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)];
    const to = next === undefined ? id : (next.dataset['boxId'] ?? next.dataset['markId'] ?? id);
    if (span === null || span.last !== id || span.made !== opts.app.marks) span = { from: id, last: id, base: opts.app.marks, made: [] };
    next?.focus();
    opts.app.spanMarks(span.base, rangeOf(idsOf(), span.from, to), true, to);
    span = { ...span, last: to, made: opts.app.marks };
  }
  /** Firefox makes the click of a button when Space is let go. */
  function keyUp(e: KeyboardEvent): void {
    if (e.key === ' ' && !e.shiftKey && rowOf(e.target) !== null) e.preventDefault();
  }

  node.addEventListener('pointerdown', down);
  node.addEventListener('click', click, true);
  node.addEventListener('keydown', key);
  node.addEventListener('keyup', keyUp);
  return {
    update(next) {
      opts = next;
    },
    destroy() {
      end();
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('click', click, true);
      node.removeEventListener('keydown', key);
      node.removeEventListener('keyup', keyUp);
    },
  };
}
