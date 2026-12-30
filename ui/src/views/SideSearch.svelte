<script lang="ts">
  // The field that narrows the rows of a section of the side bar. Escape empties it.
  let { words = $bindable(), label, hint }: { words: string; label: string; hint: string } = $props();
</script>

<input
  type="search"
  class="narrow"
  spellcheck="false"
  aria-label={label}
  placeholder={label}
  data-hint={hint}
  bind:value={words}
  onkeydown={(e) => {
    if (e.key !== 'Escape' || words === '' || e.isComposing) return;
    e.preventDefault();
    words = '';
  }}
/>

<style>
  .narrow {
    margin: 0 0.6rem 0.3rem;
    padding: 0.25rem 0.5rem;
    min-inline-size: 0;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font: inherit;
  }
</style>
