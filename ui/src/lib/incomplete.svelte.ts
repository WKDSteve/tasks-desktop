// A form that is sent without what it needs says so at the field and puts the focus there (`appkit-ui/formErrors`);
// its button is locked only while a write is on its way, never for an empty field: a locked button leaves the person
// guessing why, and a keyboard user does not even reach it. One `Incomplete` per component remembers which of its
// forms was sent incomplete; the field says it is wrong from then on until it is filled, and the message beside it
// (`appkit-ui/FieldError.svelte`) is named by `aria-describedby` only while it is shown.

import { tick, untrack } from 'svelte';
import { focusFirstInvalid } from 'appkit-ui/formErrors';

/** What a field that may be wrong carries: `aria-invalid` and the id of the text that says why, both only while wrong. */
export function invalidAttrs(missing: boolean, id: string): { 'aria-invalid': 'true' | undefined; 'aria-describedby': string | undefined } {
  return { 'aria-invalid': missing ? 'true' : undefined, 'aria-describedby': missing ? id : undefined };
}

/** Which form of a component was sent incomplete (`K` names its forms). */
export class Incomplete<K extends string> {
  tried = $state<K | null>(null);

  /** Whether `which` was sent and `value` is still empty (blank counts as empty). */
  missing(which: K, value: string): boolean {
    return this.tried === which && value.trim() === '';
  }

  /** `which` was sent incomplete: its fields say so, then the first wrong one in `root` gets the focus. */
  async show(root: ParentNode | null | undefined, which: K): Promise<void> {
    this.tried = which;
    await tick();
    focusFirstInvalid(root);
  }

  /**
   * `which` was written (or the forms start anew, without an argument): no field of it is wrong any more. It does not
   * read `tried` for an effect: an effect that resets the form (a new task, a new view) would else run again for every
   * form sent incomplete, and reset what was just said.
   */
  reset(which?: K): void {
    if (which === undefined || untrack(() => this.tried) === which) this.tried = null;
  }
}
