<script lang="ts">
  // The choice of the other plans a task plays into. It stays on the page while a write is on its way and after it, so
  // several plans are ticked in one go. For that a tick is held here until its write has ended: a box is drawn anew only
  // when its value changes, and one the engine refused would otherwise keep the tick although the file has none.
  import MultiSelect, { type Option } from 'appkit-ui/MultiSelect.svelte';
  import { tick } from 'svelte';

  let {
    label,
    hint,
    options,
    selected,
    onpick,
    clearLabel,
    resetLabel,
    searchLabel,
  }: {
    label: string;
    hint: string;
    options: readonly Option[];
    /** What the file (or the draft) says. */
    selected: readonly string[];
    /** Writes the choice and settles when the write has ended, made or refused; null: no write was started. */
    onpick: (next: string[]) => Promise<void> | null;
    clearLabel: string;
    resetLabel: string;
    searchLabel: string;
  } = $props();

  /** The choice the person made, until its write has ended. */
  let tried = $state.raw<readonly string[] | null>(null);
  /** The choice whose write is on its way. */
  let writing: readonly string[] | null = null;

  async function pick(next: string[]): Promise<void> {
    const write = onpick(next);
    tried = next;
    if (write === null) {
      // Refused at once: the boxes must have shown it before they can go back to what is being written, or to the file.
      await tick();
      if (tried === next) tried = writing;
      return;
    }
    writing = next;
    try {
      await write;
      await tick();
    } finally {
      writing = null;
      tried = null;
    }
  }
</script>

<MultiSelect {label} {hint} {options} selected={tried ?? selected} onchange={(next) => void pick(next)} {clearLabel} {resetLabel} {searchLabel} />
