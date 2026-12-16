<script lang="ts">
  // The gaps of one day between its calendar entries, each with a free text field: Enter or the button makes an entry
  // of it, over exactly that stretch (Stefan's wish of 2026-12-16: a day without holes). The gaps are worked out from the
  // entries on view (`gaps`, display); the entry is written by the engine like any other (`saveTimeEntry`).
  import type { App } from '../lib/app.svelte';
  import type { TimeEntryItem } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import { clockOf, emptyForm, gaps, layoutEntries, type Gap } from '../lib/timeEntries';
  import { durationText } from '../lib/timeGrid';

  // `loaded`: the entries of `day` have been read; until then nothing is claimed about its gaps
  let { app, day, items, loaded = true }: { app: App; day: string; items: readonly TimeEntryItem[]; loaded?: boolean } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  // every type counts, whatever the calendar's filter shows: a hidden type is still time spent
  const list = $derived(gaps(layoutEntries(items, [day]).timed.get(day) ?? []));
  let saving = $state(false);
  let section: HTMLElement | undefined = $state();
  let heading: HTMLElement | undefined = $state();
  // the stretch just made into an entry: once it has left the list, the focus goes on (not to the page's body)
  let made: Gap | null = $state(null);
  const keyOf = (g: Gap): string => `${g.start}-${g.end}`;
  const spanId = (g: Gap): string => `gap-span-${keyOf(g)}`;

  $effect(() => {
    if (made === null || !loaded || list.some((g) => keyOf(g) === keyOf(made!))) return;
    const next = list.find((g) => g.start >= made!.end);
    made = null;
    const input = next === undefined ? null : section?.querySelector<HTMLElement>(`[data-time-gap="${clockOf(next.start)}"] input`);
    (input ?? section?.querySelector<HTMLElement>('[data-time-gaps-none]') ?? heading)?.focus();
  });

  async function add(e: SubmitEvent, gap: Gap): Promise<void> {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const field = form.elements.namedItem('text') as HTMLInputElement;
    const text = field.value.trim();
    if (text === '' || saving || app.refusesKeyWrite()) return;
    saving = true;
    try {
      const entry = emptyForm(app.timeArea, day, clockOf(gap.start), clockOf(gap.end));
      entry.title = text;
      if (await app.saveTimeEntry(entry, null)) {
        field.value = '';
        made = gap;
      }
    } finally {
      saving = false;
    }
  }
</script>

<section id="time-gaps" class="gaps" aria-labelledby="gaps-heading" aria-busy={!loaded} bind:this={section} data-time-gaps data-hint={t('hint.form.time.gaps')}>
  <h3 id="gaps-heading" tabindex="-1" bind:this={heading}>{t('time.gaps')}</h3>
  {#if !loaded}
    <!-- nothing is said about the gaps of a day that is not read yet -->
  {:else if list.length === 0}
    <p class="none" tabindex="-1" data-time-gaps-none>{t('time.gaps.none')}</p>
  {:else}
    <ul>
      {#each list as gap (keyOf(gap))}
        <li data-time-gap={clockOf(gap.start)}>
          <form onsubmit={(e) => add(e, gap)}>
            <span class="span" id={spanId(gap)}>{t('time.gaps.span', { from: clockOf(gap.start), to: clockOf(gap.end), length: durationText(gap.end - gap.start) })}</span>
            <input name="text" type="text" autocomplete="off" spellcheck="true" aria-label={t('time.gaps.field', { from: clockOf(gap.start), to: clockOf(gap.end) })} placeholder={t('time.gaps.text')} readonly={saving} />
            <button type="submit" aria-disabled={saving ? 'true' : undefined} aria-describedby={spanId(gap)}>{t('time.gaps.add')}</button>
          </form>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .gaps {
    margin-top: 0.6rem;
  }
  h3 {
    font-size: 1rem;
    margin: 0 0 0.3rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.3rem;
  }
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .span {
    min-width: 11rem;
    font-variant-numeric: tabular-nums;
  }
  button,
  input {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
  }
  button {
    cursor: pointer;
  }
  button[aria-disabled='true'] {
    cursor: default;
  }
  h3:focus,
  .none:focus {
    outline: none;
  }
  input {
    flex: 1 1 14rem;
    min-width: 0;
  }
  .none {
    color: var(--muted);
    margin: 0;
  }
</style>
