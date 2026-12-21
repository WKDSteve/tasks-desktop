<script lang="ts">
  // Which days of the calendar entries go out, and whether with their titles: the same fields for the calendar file and
  // for the calendar address (`TimeExportDialog`, `TimeFeedSection`). `name` tells the two apart, `problem` is the id of
  // the line that says what is wrong.
  import type { Lang } from '../lib/i18n';
  import { timeExportTexts, type TimeExportKey } from '../lib/timeExportTexts';
  import type { TimeExportTarget } from '../lib/timeExport';

  let {
    lang,
    name,
    wrong,
    problem,
    back = $bindable(),
    ahead = $bindable(),
    titles = $bindable(),
  }: {
    lang: Lang;
    name: string;
    wrong: string | null;
    problem: string;
    /** null: the field is empty. */
    back: number | null;
    ahead: number | null;
    titles: TimeExportTarget['titles'];
  } = $props();
  const t = (key: TimeExportKey) => timeExportTexts.t(lang, key);
</script>

<div class="days">
  <label data-hint={t('time_export.back.hint')}>
    <span>{t('time_export.back')}</span>
    <input
      type="number"
      inputmode="numeric"
      min="0"
      max="399"
      step="1"
      bind:value={back}
      data-time-window-field="back"
      aria-invalid={wrong === 'back'}
      aria-describedby={wrong === 'back' ? problem : undefined}
    />
  </label>
  <label data-hint={t('time_export.ahead.hint')}>
    <span>{t('time_export.ahead')}</span>
    <input
      type="number"
      inputmode="numeric"
      min="0"
      max="399"
      step="1"
      bind:value={ahead}
      data-time-window-field="ahead"
      aria-invalid={wrong === 'ahead'}
      aria-describedby={wrong === 'ahead' ? problem : undefined}
    />
  </label>
</div>
<fieldset aria-describedby="{name}-titles-note">
  <legend>{t('time_export.titles')}</legend>
  {#each ['busy', 'full'] as const as kind (kind)}
    <label class="choice" data-hint={t(`time_export.titles.${kind}.hint`)}>
      <input type="radio" name="{name}-titles" value={kind} bind:group={titles} data-time-window-titles={kind} />
      <span>{t(`time_export.titles.${kind}`)}</span>
    </label>
  {/each}
  <p id="{name}-titles-note">{t('time_export.titles.note')}</p>
</fieldset>

<style>
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .days {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem 1rem;
  }
  .days input {
    width: 7rem;
    font: inherit;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
  }
  input[aria-invalid='true'] {
    border-color: var(--warn);
  }
  fieldset {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    padding: 0.4rem 0.6rem;
  }
  fieldset p {
    flex-basis: 100%;
    margin: 0;
    color: var(--muted);
  }
  .choice {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
</style>
