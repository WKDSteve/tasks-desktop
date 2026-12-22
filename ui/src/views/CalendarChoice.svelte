<script lang="ts">
  // Which calendar of the vault a dialog is about: the work time, the tasks with a date, the meetings or the private study
  // time. Each has a file and an address of its own; what is set up is said beside its name, so nothing goes out unseen.
  import type { Lang } from '../lib/i18n';
  import { CALENDARS, type TimeCalendar } from '../lib/timeExport';
  import { timeExportTexts, type TimeExportKey } from '../lib/timeExportTexts';

  let {
    lang,
    name,
    calendar = $bindable(),
    files = [],
    addresses,
  }: {
    lang: Lang;
    /** Tells the groups of two dialogs apart. */
    name: string;
    calendar: TimeCalendar;
    /** The calendars a file is set for, and those whose address is on. */
    files?: TimeCalendar[];
    addresses: TimeCalendar[];
  } = $props();
  const t = (key: TimeExportKey) => timeExportTexts.t(lang, key);
  const setUp = (c: TimeCalendar): string =>
    [files.includes(c) ? t('calendar.state.file') : '', addresses.includes(c) ? t('calendar.state.address') : ''].filter((s) => s !== '').join(', ');
</script>

<fieldset aria-describedby="{name}-calendar-note">
  <legend>{t('calendar.which')}</legend>
  {#each CALENDARS as c (c)}
    <label data-hint={t('calendar.which.hint')}>
      <input type="radio" name="{name}-calendar" value={c} bind:group={calendar} data-calendar-choice={c} />
      <span
        >{t(`calendar.${c}`)}{#if setUp(c) !== ''}{' '}<small data-calendar-state={c}>({setUp(c)})</small>{/if}</span
      >
    </label>
  {/each}
  <p id="{name}-calendar-note" class:warn={calendar === 'study'} data-calendar-note>{t(`calendar.${calendar}.note`)}</p>
</fieldset>

<style>
  fieldset {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    margin: 0 0 0.75rem;
    padding: 0.4rem 0.6rem;
  }
  label {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  p {
    flex-basis: 100%;
    margin: 0;
  }
  p,
  small {
    color: var(--muted);
  }
  .warn {
    color: var(--warn);
  }
</style>
