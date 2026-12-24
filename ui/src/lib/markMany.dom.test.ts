// @vitest-environment jsdom
// The keys that mark many rows of the list. The drag needs a layout: ui/e2e-web/mark-many.spec.ts.
import { afterEach, describe, expect, it } from 'vitest';
import { markAll, toggleMark, unmarkAll } from './bulk';
import { markMany, type ManyMarker } from './markMany';

class Marks implements ManyMarker {
  marks: readonly string[] = [];
  get markSet(): ReadonlySet<string> {
    return new Set(this.marks);
  }
  spanMarks(base: readonly string[], ids: readonly string[], on: boolean): void {
    this.marks = on ? markAll(base, ids) : unmarkAll(base, ids);
  }
  toggleMark(id: string): boolean {
    this.marks = toggleMark(this.marks, id);
    return this.markSet.has(id);
  }
}

afterEach(() => document.body.replaceChildren());

function list(ids: readonly string[]) {
  const node = document.createElement('div');
  node.innerHTML = `<input type="text">${ids.map((id) => `<div class="line"><input type="checkbox" data-box-id="${id}"><button class="row" data-mark-id="${id}">${id}</button></div>`).join('')}`;
  document.body.append(node);
  const app = new Marks();
  let all = 0;
  const action = markMany(node, { app, all: () => (all += 1) });
  const at = (selector: string): HTMLElement => node.querySelector<HTMLElement>(selector)!;
  const press = (el: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(event);
    return event;
  };
  return { app, action, press, row: (id: string) => at(`[data-mark-id="${id}"]`), box: (id: string) => at(`[data-box-id="${id}"]`), text: at('[type="text"]'), all: () => all };
}

describe('markMany', () => {
  it('marks a row with Space and leaves the box its own Space', () => {
    const { app, press, row, box } = list(['a', 'b']);
    expect(press(row('b'), ' ').defaultPrevented).toBe(true);
    expect(app.marks).toEqual(['b']);
    press(row('b'), ' ', { repeat: true });
    expect(app.marks).toEqual(['b']);
    expect(press(box('a'), ' ').defaultPrevented).toBe(false);
    expect(app.marks).toEqual(['b']);
  });

  for (const kind of ['row', 'box'] as const) {
    it(`grows and shrinks a range with Shift and the arrows from a ${kind}, on top of the marks from before`, () => {
      const l = list(['a', 'b', 'c', 'd', 'e']);
      l.app.marks = ['e'];
      l[kind]('b').focus();
      const down = () => l.press(document.activeElement!, 'ArrowDown', { shiftKey: true });
      const up = () => l.press(document.activeElement!, 'ArrowUp', { shiftKey: true });
      down();
      down();
      expect(document.activeElement).toBe(l[kind]('d'));
      expect(l.app.marks).toEqual(['e', 'b', 'c', 'd']);
      up();
      expect(l.app.marks).toEqual(['e', 'b', 'c']);
      up();
      up();
      expect(l.app.marks).toEqual(['e', 'a', 'b']);
      // The end of the list: the range stays.
      up();
      expect(l.app.marks).toEqual(['e', 'a', 'b']);
    });
  }

  it('starts a new range where the marks changed in between', () => {
    const { app, press, row } = list(['a', 'b', 'c', 'd']);
    row('a').focus();
    press(row('a'), 'ArrowDown', { shiftKey: true });
    app.toggleMark('a');
    press(row('b'), 'ArrowDown', { shiftKey: true });
    expect(app.marks).toEqual(['b', 'c']);
  });

  it('marks all with Ctrl+A or Cmd+A, but not from a text field', () => {
    const { press, row, text, all, action } = list(['a']);
    expect(press(row('a'), 'a', { ctrlKey: true }).defaultPrevented).toBe(true);
    press(row('a'), 'a', { metaKey: true });
    expect(all()).toBe(2);
    expect(press(text, 'a', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(all()).toBe(2);
    action.destroy();
    press(row('a'), 'a', { ctrlKey: true });
    expect(all()).toBe(2);
  });
});
