// Which tab of the options is open, for everything that leads there (the menu, the palette, a notice of a view), and the
// question before something entered in it is lost. The float (views/OptionsDialog.svelte) draws what stands here.

import type { OptionSection } from '../optionSections';

export class OptionsState {
  /** The tab shown; null: the options are closed. */
  section = $state<OptionSection | null>(null);
  /** The way that waits for "discard what you entered?": to another tab, or out of the options (null). */
  asked = $state.raw<{ to: OptionSection | null } | null>(null);
  /** Counts how often the options were asked for: each time the focus goes to them, also when they are open. */
  calls = $state(0);
  #dirty: (() => boolean) | null = null;

  /** The tab shown says whether something entered in it is not saved; what comes back takes that away again. */
  guard(dirty: () => boolean): () => void {
    this.#dirty = dirty;
    return () => {
      if (this.#dirty === dirty) this.#dirty = null;
    };
  }

  /** To a tab, or out of the options (null): asks first when something entered would be lost. */
  go(to: OptionSection | null): void {
    if (to !== this.section && this.#dirty?.() === true) {
      this.asked = { to };
      return;
    }
    this.asked = null;
    this.section = to;
  }

  /** Open the options on a tab, from anywhere in the page. */
  open(to: OptionSection): void {
    this.go(to);
    this.calls += 1;
  }

  /** The answer "discard": the way that waited is gone. */
  discard(): void {
    if (this.asked === null) return;
    const { to } = this.asked;
    this.#dirty = null;
    this.asked = null;
    this.section = to;
    if (to !== null) this.calls += 1;
  }

  /** The answer "keep editing". */
  keep(): void {
    this.asked = null;
  }
}
