// The place somebody writes at, for a thing that puts text there from elsewhere (the player of a recording puts a link
// to the running second into the text beside it). A press of a button takes the focus from the field, so the field
// that last had it is remembered, with its caret as the field keeps it.

/** A field of running text: only there a link in Markdown is at home (never a search field or a date). */
export type WriteField = HTMLTextAreaElement;

const writable = (el: WriteField): boolean => el.isConnected && !el.readOnly && !el.disabled;

/** When each text field last had the focus (a count): the fields themselves are not held on to. */
const written = new WeakMap<Element, number>();
let turn = 0;

/**
 * Notes from now on which text field of the page has the focus. The page does this from its start: whoever asks for the
 * place comes later (the player is loaded when somebody first plays something, long after the words were typed).
 */
export function watchWriting(doc: Document): () => void {
  const note = (target: EventTarget | null): void => {
    if (target instanceof HTMLTextAreaElement) written.set(target, ++turn);
  };
  const onFocus = (e: FocusEvent): void => note(e.target);
  doc.addEventListener('focusin', onFocus);
  note(doc.activeElement);
  return () => doc.removeEventListener('focusin', onFocus);
}

/**
 * The text field within `root` that last had the focus and still takes text, or null. `skip` names what is no write
 * place (the window that asks).
 */
export function writePlaceIn(root: Element, skip: (el: Element) => boolean): WriteField | null {
  let found: WriteField | null = null;
  let newest = 0;
  for (const field of root.querySelectorAll('textarea')) {
    const at = written.get(field) ?? 0;
    if (at > newest && writable(field) && !skip(field)) {
      found = field;
      newest = at;
    }
  }
  return found;
}

/**
 * Puts `text` into the field at its caret, tells the page as typing does (`input`), and gives the field the focus back
 * with the caret behind the text. Nothing is replaced: the field was left, so a selection in it is no longer seen, and
 * the text goes behind it. A blank is set before or after where the text would
 * otherwise touch a word. False: the field takes no text any more, nothing was changed.
 */
export function insertAtPlace(field: WriteField, text: string): boolean {
  if (!writable(field)) return false;
  const at = field.selectionEnd ?? field.value.length;
  const before = field.value.slice(0, at);
  const after = field.value.slice(at);
  const lead = before !== '' && !/\s$/.test(before) ? ' ' : '';
  const trail = after !== '' && !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
  field.setRangeText(lead + text + trail, at, at, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
  return true;
}
