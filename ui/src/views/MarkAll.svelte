<script lang="ts">
  // The box that marks a group of tasks (an area, a status, a stage, a group of a saved view, all that is shown) or takes
  // their marks off: ticked when every one is marked, in between when some are. In between it marks the rest.
  import type { App } from '../lib/app.svelte';
  import { translate } from '../lib/i18n';

  let {
    app,
    ids,
    what,
    column = false,
  }: {
    app: App;
    /** The tasks of the group, as the view shows them. */
    ids: readonly string[];
    /** The name of the group, for the label. */
    what: string;
    /** It stands over the boxes of the rows. */
    column?: boolean;
  } = $props();

  const marked = $derived(ids.reduce((n, id) => (app.markSet.has(id) ? n + 1 : n), 0));
  const all = $derived(ids.length > 0 && marked === ids.length);

  function change(event: Event & { currentTarget: HTMLInputElement }): void {
    app.setMarked(ids, !all);
    // The browser flipped the box itself: it says what is marked now, also when that is what it said before.
    event.currentTarget.checked = all;
    event.currentTarget.indeterminate = marked > 0 && !all;
  }
</script>

<input
  type="checkbox"
  class="mark-all"
  class:column
  data-mark-all
  checked={all}
  indeterminate={marked > 0 && !all}
  disabled={ids.length === 0}
  aria-label={translate(app.lang, 'bulk.group', { what })}
  data-hint={translate(app.lang, 'hint.form.mark_all')}
  onchange={change}
/>

<style>
  .mark-all {
    flex: none;
    margin: 0;
  }
  /* As the box of a row (TaskRow.svelte), so the two stand in one line. */
  .column {
    margin-left: 0.6rem;
  }
</style>
