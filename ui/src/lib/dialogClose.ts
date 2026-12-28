// The browser reports the closing of a <dialog> only with its next frame. Until then the page holds the dialog for
// open: asked for again by a key, the key is lost, or the late report closes what the key just opened. A key that
// comes before the report therefore makes the page take the report first; the browser's one is then dropped. Without
// such a key nothing changes: the browser reports as ever. One place for every dialog of the page.

import { flushSync } from 'svelte';

/** Take the outstanding reports of closed dialogs before a key of `doc` is handled. Answers the function that ends it. */
export function reportClosingBeforeKeys(doc: Document): () => void {
  const pending = new Set<HTMLDialogElement>();
  const told = new WeakSet<HTMLDialogElement>();
  const heard = new WeakSet<HTMLDialogElement>();
  const browsers = (event: Event): void => {
    const dialog = event.currentTarget as HTMLDialogElement;
    // Only its own: a listener before the target also hears a dialog that stands inside this one (the picture viewer
    // in the float of a task), and that report is the inner one's.
    if (!event.isTrusted || event.target !== dialog) return;
    pending.delete(dialog);
    // Already taken, or closed and opened again since: there is nothing left to say.
    if (told.delete(dialog) || dialog.open) event.stopImmediatePropagation();
  };
  const watch = new MutationObserver((records) => {
    for (const { target, oldValue } of records) {
      // `open` was there before the change: it has been taken away (nothing sets it twice).
      if (!(target instanceof HTMLDialogElement) || oldValue === null) continue;
      // On the dialog itself and not on the document: the report still comes to a dialog that was removed meanwhile.
      if (!heard.has(target)) target.addEventListener('close', browsers, true);
      heard.add(target);
      pending.add(target);
    }
  });
  const beforeKey = (): void => {
    if (pending.size === 0) return;
    for (const dialog of pending) {
      pending.delete(dialog);
      // Removed meanwhile: the page has moved on by itself. Open again: nothing to say (the late report is dropped
      // as it comes), and noting it as told would swallow the report of its next closing.
      if (!dialog.isConnected || dialog.open) continue;
      told.add(dialog);
      dialog.dispatchEvent(new Event('close'));
    }
    // What the reports changed is drawn before the key is handled.
    flushSync();
  };
  watch.observe(doc, { subtree: true, attributes: true, attributeFilter: ['open'], attributeOldValue: true });
  doc.defaultView?.addEventListener('keydown', beforeKey, true);
  return () => {
    watch.disconnect();
    doc.defaultView?.removeEventListener('keydown', beforeKey, true);
  };
}
