<script lang="ts">
  // A milestone on one day of the timeline or the calendar: a button with the shape of its state (the shapes of the
  // tile, `lib/milestones.ts`), and its title beside it where there is room. The state is said in words to a screen
  // reader and in the tooltip; the colour only repeats it.
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { signOf, stateOf, type MilestoneMark } from '../lib/milestones';
  import { markHidden } from '../lib/text';

  let { app, mark, titled = false, onopen }: { app: App; mark: MilestoneMark; titled?: boolean; onopen: (id: string) => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const state = $derived(stateOf(mark.milestone));
  const label = $derived.by(() => {
    const m = mark.milestone;
    if (mark.kind === 'reached') return t('stats.ms.mark.reached', { title: m.title, day: app.showDate(mark.day) });
    if (state === 'reached') return t('stats.ms.mark.target', { title: m.title, day: app.showDate(mark.day), reached: m.reached ? app.showDate(m.reached) : '' });
    return t('stats.ms.mark.due', { title: m.title, state: t(`stats.ms.state.${state}` as Key), day: app.showDate(mark.day) });
  });
</script>

<button
  type="button"
  class="ms-mark state-{state} kind-{mark.kind}"
  class:titled
  data-milestone-mark={mark.milestone.id}
  data-kind={mark.kind}
  data-state={state}
  title={label}
  aria-label={label}
  onclick={() => onopen(mark.milestone.id)}
>
  <span class="sign" aria-hidden="true">{signOf(mark)}</span>{#if titled}<span class="ms-title" aria-hidden="true">{markHidden(mark.milestone.title)}</span>{/if}
</button>

<style>
  .ms-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
    padding: 0 0.2rem;
    font: inherit;
    line-height: 1.2;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    cursor: pointer;
    white-space: nowrap;
  }
  .ms-mark.titled {
    width: 100%;
    font-size: 0.8rem;
    text-align: left;
  }
  .sign {
    flex: none;
    color: var(--muted);
  }
  /* the colour repeats what the shape and the words say */
  .state-reached.kind-reached .sign {
    color: var(--accent);
  }
  .state-overdue .sign {
    color: var(--warn);
  }
  .ms-title {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ms-mark:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
</style>
