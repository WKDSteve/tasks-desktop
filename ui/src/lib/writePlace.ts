// The place somebody writes at, for a thing that puts text there from elsewhere (the player of a recording puts a link
// to the running second into the text beside it). A press of a button takes the focus from the field, so the field
// that last had it is remembered, with its caret as the field keeps it.

/** A field of running text: only there a link in Markdown is at home (never a search field or a date). */
export type WriteField = HTMLTextAreaElement;

const writable = (el: WriteField): boolean => el.isConnected && !el.readOnly && !el.disabled;

/**
 * Remembers the text field within `root` that last had the focus. `skip` names what is no write place (the window that
 * asks). `current()` is that field while it is still in the page and takes text, else null; `stop()` ends listening.
 */
export function rememberWritePlace(root: HTMLElement, skip: (el: Element) => boolean): { current(): WriteField | null; stop(): void } {
  let last: WriteField | null = null;
  const note = (target: EventTarget | null): void => {
    if (target instanceof HTMLTextAreaElement && !skip(target)) last = target;
  };
  const onFocus = (e: FocusEvent): void => note(e.target);
  root.addEventListener('focusin', onFocus);
  // a field that has the focus already when the listening begins
  note(root.ownerDocument.activeElement && root.contains(root.ownerDocument.activeElement) ? root.ownerDocument.activeElement : null);
  return {
    current: () => (last && root.contains(last) && writable(last) ? last : null),
    stop: () => {
      root.removeEventListener('focusin', onFocus);
      last = null;
    },
  };
}

/**
 * Puts `text` into the field at its caret (over what is selected), tells the page as typing does (`input`), and gives
 * the field the focus back with the caret behind the text. A blank is set before or after where the text would
 * otherwise touch a word. False: the field takes no text any more, nothing was changed.
 */
export function insertAtPlace(field: WriteField, text: string): boolean {
  if (!writable(field)) return false;
  const from = field.selectionStart ?? field.value.length;
  const to = field.selectionEnd ?? from;
  const before = field.value.slice(0, from);
  const after = field.value.slice(to);
  const lead = before !== '' && !/\s$/.test(before) ? ' ' : '';
  const trail = after !== '' && !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
  field.setRangeText(lead + text + trail, from, to, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
  return true;
}
