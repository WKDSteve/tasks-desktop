<script lang="ts">
  // A choice of several values as rows that stand open (a section of the side bar), where the filter bar has a popup:
  // the same options, the same names, native checkboxes. A long list has a field to narrow it.
  import type { ChoiceOption } from '../lib/areaOptions';

  let {
    label,
    options,
    selected,
    onchange,
    note = '',
    searchLabel,
    resetLabel,
    hint,
    searchHint,
    match,
  }: {
    label: string;
    options: readonly ChoiceOption[];
    selected: readonly string[];
    onchange: (next: string[]) => void;
    note?: string;
    searchLabel: string;
    resetLabel: string;
    /** What ticking a row does, and what the field narrows. */
    hint: string;
    searchHint: string;
    /** For a field of which a task has several values: one of the chosen, or all of them. */
    match?: { value: 'any' | 'all'; anyLabel: string; allLabel: string; hint: string; onchange: (value: 'any' | 'all') => void };
  } = $props();

  /** From this many rows on the list has a field to narrow it. */
  const SEARCH_FROM = 12;
  const uid = $props.id();
  let words = $state('');
  let box: HTMLDivElement | undefined = $state();
  const shown = $derived.by(() => {
    const wanted = words.trim().toLowerCase();
    return wanted === '' ? options : options.filter((o) => o.label.toLowerCase().includes(wanted) || o.value.toLowerCase().includes(wanted));
  });
  const toggle = (value: string, on: boolean): void => onchange(on ? [...selected, value] : selected.filter((v) => v !== value));
  function reset(): void {
    // The button goes with the choice, and so does "any or all": the focus stays in the section, on what stays.
    box?.querySelector<HTMLInputElement>('input:not([type="radio"])')?.focus();
    onchange([]);
  }
</script>

<div class="checks" role="group" aria-label={label} aria-describedby={note ? `${uid}-note` : undefined} bind:this={box}>
  {#if options.length >= SEARCH_FROM}
    <input
      type="search"
      class="narrow"
      spellcheck="false"
      aria-label={searchLabel}
      placeholder={searchLabel}
      data-hint={searchHint}
      bind:value={words}
      onkeydown={(e) => {
        if (e.key !== 'Escape' || words === '' || e.isComposing) return;
        e.preventDefault();
        words = '';
      }}
    />
  {/if}
  {#if selected.length > 0}<button type="button" class="reset" onclick={reset}>{resetLabel}</button>{/if}
  {#if match && selected.length > 1}
    {#each [['any', match.anyLabel], ['all', match.allLabel]] as const as [value, text] (value)}
      <label class="check" data-hint={match.hint}><input type="radio" name="{uid}-match" checked={match.value === value} onchange={() => match.onchange(value)} /><span class="name">{text}</span></label>
    {/each}
  {/if}
  {#each shown as o (o.value)}
    <label class="check" title={o.title} data-hint={hint}>
      <input type="checkbox" checked={selected.includes(o.value)} onchange={(e) => toggle(o.value, e.currentTarget.checked)} />
      <span class="name">{o.label}</span>{#if o.suffix !== undefined}{' '}<span class="kept">({o.suffix})</span>{/if}
    </label>
  {/each}
  {#if note}<p id="{uid}-note" class="note">{note}</p>{/if}
</div>

<style>
  .checks {
    display: grid;
    padding: 0.1rem 0 0.5rem;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-block-size: 1.75rem;
    padding: 0.1rem 0.6rem;
    border-radius: var(--radius);
    cursor: pointer;
  }
  .check:hover {
    background: var(--surface-2);
  }
  @media (pointer: coarse) {
    .check {
      min-block-size: 2.75rem;
    }
  }
  .check input {
    flex: none;
    margin: 0;
  }
  .name {
    flex: 1;
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  .kept,
  .note {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .kept {
    font-variant-numeric: tabular-nums;
  }
  .note {
    margin: 0.3rem 0.6rem 0;
  }
  .narrow,
  .reset {
    margin: 0 0.6rem 0.3rem;
    padding: 0.25rem 0.5rem;
    min-inline-size: 0;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font: inherit;
  }
  .reset {
    justify-self: start;
    cursor: pointer;
  }
</style>
