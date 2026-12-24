<script lang="ts">
  // One line for a calendar entry, in Worktime (capability `time_log_entry`): a text, a day, a beginning and an end that
  // may be left empty, a type, an area. It goes to the engine as `time_log`, whose short form reads the time at the start of the
  // text, its #tags and `Pause`; the entry that runs ends where the new one begins. What the line would do is asked of the
  // engine while it is typed (a dry run) and said below; only what was said is written: Enter before the answer is there
  // brings the answer, and the write names the version of the day the answer was for. Nothing is computed here (WEB-13).
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { Op } from '../lib/api';
  import type { ResultEntry } from '../lib/contract';
  import { areaLabel } from '../lib/filter';
  import { translate, type Key } from '../lib/i18n';
  import { groupLabel, offeredGroups, typeWords } from '../lib/timeTypes';
  import { worktimeTexts, type WorktimeKey } from '../lib/worktimeTexts';

  /** `day`: the day chosen above, or today. */
  let { app, day }: { app: App; day: string } = $props();
  const t = (key: WorktimeKey | Key, params: Record<string, string | number> = {}) => worktimeTexts.t(app.lang, key, params);

  /** How long the typing rests before the engine is asked. */
  const REST_MS = 400;

  let text = $state('');
  // The day follows the one chosen above until it is changed here.
  let date = $derived(day);
  let start = $state('');
  let end = $state('');
  /** '' leaves the type to the engine: work, or the break a word like "Pause" names. */
  let type = $state('');
  let field: HTMLInputElement | undefined = $state();

  // The types of the vault, as the form of an entry asks for them.
  $effect(() => {
    void app.timeTick;
    if (!app.canTimeTypes) return;
    const abort = new AbortController();
    app.timeTypes(abort.signal).catch(() => undefined);
    return () => abort.abort();
  });

  // The area used last, until another is chosen here: the entry that runs is looked for in this one.
  let area = $derived(app.timeArea);
  const areas = $derived(
    app.allAreaNames
      .map((name) => ({ value: name, label: app.shortAreas ? areaLabel(name, app.allAreaNames) : name }))
      .toSorted((a, b) => a.label.localeCompare(b.label)),
  );
  const op = $derived<Extract<Op, { op: 'time_log' }> | null>(
    text.trim() === '' || date === '' || area === ''
      ? null
      : {
          op: 'time_log',
          area,
          date,
          text: text.trim(),
          ...(start !== '' ? { at: start } : {}),
          // 00:00 as an end is the end of the day, as in the form
          ...(end !== '' ? { end: end === '00:00' ? '24:00' : end } : {}),
          ...(type !== '' ? { type } : {}),
        },
  );
  const asking = $derived(op === null ? '' : JSON.stringify(op));

  /** What the engine said of a line (`of`): its entry of the dry run, or null when it did not answer. */
  let said = $state<{ of: string; entry: ResultEntry | null } | null>(null);
  /** A refusal is shown once the text was left or sent, not in the middle of typing. */
  let judged = $state(false);
  /** The line Enter was pressed for with nothing written (its answer was not there, or the day had changed). */
  let held = $state('');
  const answer = $derived(said !== null && said.of === asking && asking !== '' ? said : null);
  const would = $derived(answer?.entry?.ok === true ? (answer.entry.logged ?? null) : null);
  const refusal = $derived.by(() => {
    if (answer === null || !judged || would !== null) return '';
    return answer.entry === null ? t('worktime.quick.silent') : (answer.entry.error?.message ?? t('worktime.quick.silent'));
  });

  let asked = 0;
  async function ask(): Promise<void> {
    if (op === null) return;
    const mine = (asked += 1);
    const of = asking;
    const entry = await app.tryTimeLog(op);
    if (mine === asked) said = { of, entry };
  }
  // Asked anew when the line rests, and when the entries changed since (another entry may run now).
  $effect(() => {
    void app.writes;
    void app.timeTick;
    if (asking === '') {
      asked += 1;
      return;
    }
    const timer = setTimeout(() => void untrack(ask), REST_MS);
    return () => clearTimeout(timer);
  });

  const typeWord = (name: string): string => typeWords(app.timeBook, name, app.lang, t('time.type.unknown'));
  const preview = $derived.by(() => {
    if (would === null) return '';
    const words = [would.title, ...would.tags.map((tag) => `#${tag}`)].filter((x) => x !== '').join(' ');
    const what = words === '' ? typeWord(would.type) : `${typeWord(would.type)}: ${words}`;
    const begins =
      would.end === undefined ? t('worktime.quick.open', { start: would.start, what }) : t('worktime.quick.span', { start: would.start, end: would.end, what });
    const ends = would.ended === undefined ? '' : ` ${t('worktime.quick.ends', { what: would.ended.title || typeWord(would.ended.type), end: would.ended.end })}`;
    // in the same live region, so that a screen reader says it with the preview
    return `${begins}${ends}${held === asking ? ` ${t('worktime.quick.again')}` : ''}`;
  });

  async function send(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (op === null || app.locked || app.saving) {
      if (op === null) field?.focus();
      return;
    }
    judged = true;
    if (would === null || answer?.entry == null) {
      held = asking;
      await ask();
      return;
    }
    const of = asking;
    const entry = await app.logTime({ ...op, if_match: answer.entry.etag_before ?? '' });
    if (entry === null) return;
    if (!entry.ok) {
      // said here; every write counts in `app.writes`, so what the line does now is asked anew (the day may have changed
      // since the preview), shown, and sent with the next press
      said = { of, entry };
      held = of;
      return;
    }
    judged = false;
    held = '';
    // a line typed on while this one was written stays
    if (asking !== of) return;
    text = start = end = type = '';
    field?.focus();
  }
</script>

<form class="quick" aria-label={t('worktime.quick')} onsubmit={(e) => void send(e)} data-worktime-quick>
  <label class="text" data-hint={t('worktime.quick.text.hint')}>
    <span>{t('worktime.quick.text')}</span>
    <input
      type="text"
      spellcheck="true"
      autocomplete="off"
      maxlength="400"
      placeholder={t('worktime.quick.example')}
      bind:value={text}
      bind:this={field}
      onblur={() => (judged = text.trim() !== '')}
      aria-invalid={refusal !== ''}
      aria-describedby="worktime-quick-said"
      data-worktime-quick-text
    />
  </label>
  <label data-hint={t('hint.form.time.date')}>
    <span>{t('time.form.date')}</span>
    <input type="date" required bind:value={date} data-worktime-quick-date />
  </label>
  <label data-hint={t('worktime.quick.start.hint')}>
    <span>{t('time.form.start')}</span>
    <input type="time" bind:value={start} data-worktime-quick-start />
  </label>
  <label data-hint={t('worktime.quick.end.hint')}>
    <span>{t('time.form.end')}</span>
    <input type="time" bind:value={end} data-worktime-quick-end />
  </label>
  <label data-hint={t('worktime.quick.type.hint')}>
    <span>{t('time.form.type')}</span>
    <select bind:value={type} data-worktime-quick-type>
      <option value="">{t('worktime.quick.type.text')}</option>
      {#each offeredGroups(app.timeBook, new Set(type === '' ? [] : [type])) as group (group.category ?? '')}
        <optgroup label={groupLabel(app.timeBook, group.category, app.lang, (x) => t(`time.group.${x}` as Key))}>
          {#each group.types as info (info.name)}<option value={info.name}>{typeWord(info.name)}</option>{/each}
        </optgroup>
      {/each}
    </select>
  </label>
  <label data-hint={t('hint.form.time.area')}>
    <span>{t('time.form.area')}</span>
    <select bind:value={area} data-worktime-quick-area>
      {#each areas as a (a.value)}<option value={a.value} title={a.value}>{a.label}</option>{/each}
    </select>
  </label>
  <button type="submit" disabled={app.locked} data-worktime-quick-send>{t('worktime.quick.send')}</button>
  <p class="said" class:refused={refusal !== ''} id="worktime-quick-said" aria-live="polite" data-worktime-quick-said>{refusal || preview}</p>
</form>

<style>
  .quick {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.4rem 0.8rem;
  }
  label {
    display: inline-flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .text {
    flex: 1 1 18rem;
  }
  input,
  select,
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
  }
  button {
    cursor: pointer;
  }
  .text input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .said {
    flex-basis: 100%;
    margin: 0;
    min-block-size: 1.4em;
    color: var(--muted);
  }
  .said.refused {
    color: var(--bad);
  }
</style>
