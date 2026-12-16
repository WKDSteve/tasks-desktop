<script lang="ts">
  // The gaps of one day between its calendar entries, each with a free text field: Enter or the button makes an entry
  // of it, over exactly that stretch (Stefan's wish of 2026-12-16: a day without holes). The gaps are worked out from the
  // entries on view (`gaps`, display); the entry is written by the engine like any other (`saveTimeEntry`).
  import type { App } from '../lib/app.svelte';
  import type { TimeEntryItem } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import { clockOf, emptyForm, gaps, layoutEntries, type Gap } from '../lib/timeEntries';
  import { durationText } from '../lib/timeGrid';

  let { app, day, items }: { app: App; day: string; items: readonly TimeEntryItem[] } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  // every type counts, whatever the calendar's filter shows: a hidden type is still time spent
  const list = $derived(gaps(layoutEntries(items, [day]).timed.get(day) ?? []));
  let saving = $state(false);

  async function add(e: SubmitEvent, gap: Gap): Promise<void> {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const field = form.elements.namedItem('text') as HTMLInputElement;
    const text = field.value.trim();
    if (text === '' || saving) return;
    saving = true;
    try {
      const made = emptyForm(app.timeArea, day, clockOf(gap.start), clockOf(gap.end));
      made.title = text;
      if (await app.saveTimeEntry(made, null)) field.value = '';
    } finally {
      saving = false;
    }
  }
</script>

<section class="gaps" aria-labelledby="gaps-heading" data-time-gaps data-hint={t('hint.form.time.gaps')}>
  <h3 id="gaps-heading">{t('time.gaps.heading')}</h3>
  {#if list.length === 0}
    <p class="none" data-time-gaps-none>{t('time.gaps.none')}</p>
  {:else}
    <ul>
      {#each list as gap (gap.start)}
        <li data-time-gap={clockOf(gap.start)}>
          <form onsubmit={(e) => add(e, gap)}>
            <span class="span">{t('time.gaps.span', { from: clockOf(gap.start), to: clockOf(gap.end), length: durationText(gap.end - gap.start) })}</span>
            <input name="text" type="text" autocomplete="off" spellcheck="true" aria-label={`${clockOf(gap.start)}–${clockOf(gap.end)}: ${t('time.gaps.text')}`} placeholder={t('time.gaps.text')} disabled={saving} />
            <button type="submit" disabled={saving}>{t('time.gaps.add')}</button>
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
  button:disabled {
    cursor: default;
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
