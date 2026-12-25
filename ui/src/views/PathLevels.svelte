<script lang="ts">
  // The levels of a learning path as a form (capability `path_levels`): per level a threshold in XP or percent, a name,
  // a badge (a picture of the path below `assets/badges/`) and a reward, and a reward for the whole path. Loaded only when
  // the person opens it (PathsView). The engine writes `## Level` and judges every rule (thresholds that rise, lengths,
  // the badge); the form says only a threshold that is no whole number, and shows the engine's reason when it refuses.
  // With ai-desktop found and shown, and an engine that stores a badge (`attach_badge`), a row can have its badge drawn
  // (PathBadgeAsk): a picture the person takes is held by the form and stored only when the levels are saved, so a form
  // closed without saving leaves nothing in the path.
  import { onDestroy, tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import type { PathDocument } from '../lib/contract';
  import type { Op } from '../lib/api';
  import {
    badgeFiles,
    LEVEL_NAME_MAX,
    LEVEL_REWARD_MAX,
    LEVELS_MAX,
    levelRows,
    levelsOp,
    nextRow,
    type DoneRow,
    type LevelRow,
  } from '../lib/paths';
  import { badgePath, putBadges } from '../lib/pathBadge';
  import { markHidden } from '../lib/text';
  import PathBadgeAsk from './PathBadgeAsk.svelte';
  import { levelWord, type LevelWord } from './pathLevelsWords';

  let {
    app,
    doc,
    busy,
    send,
    onclose,
  }: {
    app: App;
    doc: PathDocument;
    busy: boolean;
    /** Sends the operation; resolves to whether the engine wrote it. */
    send: (op: Op) => Promise<boolean>;
    onclose: () => void;
  } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const w = (key: LevelWord, params: Record<string, string | number> = {}) => levelWord(app.lang, key, params);

  // The form starts from the levels as the engine read them. The path is read again while it is open (a point ticked,
  // a reward granted, another program wrote the file): a form the person has not touched moves to the new version; one
  // they typed in stays as typed, and its Save stays on the version it was filled from (the engine refuses it as a
  // conflict rather than overwrite the new levels), which the form says (`stale`).
  const start = untrack(() => levelRows(doc.levels));
  let rows = $state<LevelRow[]>(start.rows);
  let done = $state<DoneRow>(start.done);
  const shape = (r: readonly LevelRow[], d: DoneRow): string => JSON.stringify([r, d]);
  let before = shape(start.rows, start.done);
  let stale = $state(false);
  let invalid = $state<number | null>(null);
  /** True while `save` stores pictures and then the levels. */
  let saving = false;
  const badges = $derived(badgeFiles(doc.path.assets));
  const pathId = untrack(() => doc.path.id);
  // The version the form was filled from: sent with the levels, so a path changed meanwhile (a reward granted, another
  // program) is refused as a conflict instead of being overwritten with what the form still shows.
  let etag = untrack(() => doc.path.etag);
  $effect(() => {
    const read = doc.path;
    const levels = doc.levels;
    if (read.etag === untrack(() => etag)) return;
    // While the form stores its own pictures the path moves by its own hand; `save` carries the version along.
    if (saving) return;
    untrack(() => {
      if (shape(rows, done) === before) {
        const fresh = levelRows(levels);
        rows = fresh.rows;
        done = fresh.done;
        before = shape(fresh.rows, fresh.done);
        etag = read.etag;
        stale = false;
      } else {
        stale = true;
      }
    });
  });

  // A badge drawn by ai-desktop. The button is there only with the engine's `attach_badge`, ai-desktop found and its
  // functions shown; with ai-desktop missing one sentence says so, and with the functions hidden there is nothing.
  // The web variant has no hub and so no ai-desktop to ask: the form to draw one is left out of that build.
  const DRAWS = import.meta.env.MODE !== 'web';
  const hub = untrack(() => app.env.hub);
  const canDraw = $derived(DRAWS && app.can('attach_badge') && app.aiFeatures);
  const noAi = $derived(DRAWS && app.can('attach_badge') && app.aiWanted && !app.aiFound);
  /** The row whose badge is being drawn. */
  let drawing = $state<number | null>(null);
  /** The pictures the person took and the form has not stored yet, by the name a row holds; each with its address. */
  let fresh = $state.raw<ReadonlyMap<string, { file: File; url: string }>>(new Map());
  // Every address made for such a picture and not given back yet; apart from `fresh`, which is state (read while the
  // form goes it shows what it was before).
  const live = new Set<string>();
  function letGo(url: string): void {
    URL.revokeObjectURL(url);
    live.delete(url);
  }
  let putFailed = $state('');
  function accept(i: number, file: File): void {
    const row = rows[i];
    if (!row) return;
    const name = badgePath(file);
    const url = URL.createObjectURL(file);
    live.add(url);
    fresh = new Map(fresh).set(name, { file, url });
    row.badge = name;
    drawing = null;
    void tick().then(() => document.getElementById(`level-badge-${i}`)?.focus());
  }
  function closeDrawing(i: number): void {
    drawing = null;
    void tick().then(() => document.getElementById(`level-badge-ask-${i}`)?.focus());
  }
  onDestroy(() => {
    // A form closed without saving: the pictures were never written, their addresses are given back.
    for (const url of [...live]) letGo(url);
  });

  /** The choices of a row's badge: the pictures of the path, the ones just drawn, and the one written that is neither. */
  const badgeChoices = (row: LevelRow): string[] => {
    const more = [...fresh.keys()].filter((name) => !badges.includes(name));
    return [...(row.badge && !badges.includes(row.badge) && !fresh.has(row.badge) ? [row.badge] : []), ...more, ...badges];
  };
  const fileName = (file: string): string => {
    const name = markHidden(file.slice('assets/badges/'.length) || file);
    return fresh.has(file) ? w('badge.fresh', { file: name }) : name;
  };

  function add(): void {
    if (rows.length >= LEVELS_MAX) return;
    rows = [...rows, nextRow(rows)];
  }
  function remove(i: number): void {
    rows = rows.filter((_, k) => k !== i);
    invalid = null;
    drawing = null;
  }
  function move(i: number, by: -1 | 1): void {
    const j = i + by;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j]!, next[i]!];
    rows = next;
    drawing = null;
  }

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (busy) {
      app.tell('error', 'write.busy');
      return;
    }
    const op = levelsOp(pathId, etag, rows, done);
    if ('invalid' in op) {
      invalid = op.invalid;
      document.getElementById(`level-threshold-${op.invalid}`)?.focus();
      return;
    }
    invalid = null;
    putFailed = '';
    const named = rows.map((row) => row.badge).filter((name) => fresh.has(name));
    // A form on an old version is refused by the engine anyway: no picture is stored for it.
    if (named.length === 0 || stale) {
      if (await send(op)) onclose();
      return;
    }
    if (saving) return;
    saving = true;
    try {
      // The pictures the rows name are stored first (the engine refuses a badge that is not there), then the levels go
      // on the version the last picture left.
      const put = await putBadges(
        (file) => hub.upload(pathId, file, 'badge'),
        named,
        new Map([...fresh].map(([name, held]) => [name, held.file])),
        etag,
      );
      const left = new Map(fresh);
      for (const [name, asset] of put.names) {
        for (const row of rows) if (row.badge === name) row.badge = asset;
        const held = left.get(name);
        if (held) letGo(held.url);
        left.delete(name);
      }
      fresh = left;
      etag = put.etag;
      if (put.failed !== undefined) {
        putFailed = w('badge.put_failed', { why: markHidden(put.failed) });
        return;
      }
      const after = levelsOp(pathId, etag, rows, done);
      if (!('invalid' in after) && (await send(after))) onclose();
    } finally {
      saving = false;
    }
  }
</script>

<form class="levels-form" data-hint={w('hint.form')} aria-label={t('paths.levels.form')} data-levels-form onsubmit={(e) => void save(e)}>
  <p class="hint">{w('hint')}</p>
  {#if stale}<p class="missing" role="alert" data-levels-stale>{w('stale')}</p>{/if}
  {#if rows.length === 0}
    <p class="none">{w('empty')}</p>
  {/if}
  <ol class="rows">
    {#each rows as row, i (i)}
      <li class="row" data-level-row={i + 1}>
        <fieldset>
          <legend>{t('paths.level', { n: i + 1 })}</legend>
          <span class="field threshold" data-hint={w('hint.threshold')}>
            <label for="level-threshold-{i}">{w('threshold')}</label>
            <span class="pair">
              <input spellcheck="false"
                id="level-threshold-{i}"
                type="text"
                inputmode="numeric"
                maxlength="6"
                aria-required="true"
                bind:value={row.threshold}
                aria-invalid={invalid === i ? 'true' : undefined}
                aria-describedby={invalid === i ? `level-invalid-${i}` : undefined}
              />
              <select aria-label={w('unit')} bind:value={row.unit}>
                <option value="xp">XP</option>
                <option value="percent">%</option>
              </select>
            </span>
            {#if invalid === i}<span id="level-invalid-{i}" class="missing" role="alert">{w('threshold_invalid')}</span>{/if}
          </span>
          <span class="field" data-hint={w('hint.name')}>
            <label for="level-name-{i}">{w('name')}</label>
            <input spellcheck="true" id="level-name-{i}" type="text" maxlength={LEVEL_NAME_MAX} bind:value={row.name} />
          </span>
          <span class="field" data-hint={w('hint.badge')}>
            <label for="level-badge-{i}">{w('badge')}</label>
            <select id="level-badge-{i}" bind:value={row.badge}>
              <option value="">{w('no_badge')}</option>
              {#each badgeChoices(row) as file (file)}
                <option value={file}>{fileName(file)}</option>
              {/each}
            </select>
          </span>
          {#if fresh.get(row.badge)}
            <img class="fresh" src={fresh.get(row.badge)?.url} alt="" width="32" height="32" data-badge-fresh />
          {/if}
          {#if canDraw}
            <button
              type="button"
              id="level-badge-ask-{i}"
              aria-label={w('badge.ask_of', { n: i + 1 })}
              aria-expanded={drawing === i}
              disabled={drawing !== null && drawing !== i}
              onclick={() => (drawing = drawing === i ? null : i)}
              data-badge-open>{w('badge.ask')}</button
            >
          {/if}
          <span class="field" data-hint={w('hint.reward')}>
            <label for="level-reward-{i}">{w('reward')}</label>
            <input spellcheck="true" id="level-reward-{i}" type="text" maxlength={LEVEL_REWARD_MAX} bind:value={row.reward} />
          </span>
          <span class="actions">
            <button type="button" aria-label={w('up', { n: i + 1 })} disabled={i === 0} onclick={() => move(i, -1)}>↑</button>
            <button type="button" aria-label={w('down', { n: i + 1 })} disabled={i === rows.length - 1} onclick={() => move(i, 1)}>↓</button>
            <button type="button" aria-label={w('remove', { n: i + 1 })} onclick={() => remove(i)}>{w('remove_short')}</button>
          </span>
        </fieldset>
        {#if DRAWS && drawing === i && canDraw}
          <PathBadgeAsk {app} path={pathId} level={i + 1} onaccept={(file) => accept(i, file)} onclose={() => closeDrawing(i)} />
        {/if}
      </li>
    {/each}
  </ol>
  <p>
    <button type="button" onclick={add} disabled={rows.length >= LEVELS_MAX}>{w('add')}</button>
  </p>
  {#if badges.length === 0 && fresh.size === 0}
    <p class="hint">{w('no_badges')}</p>
  {/if}
  {#if noAi}<p class="hint" data-badge-no-ai>{w('badge.no_ai')}</p>{/if}
  {#if putFailed}<p class="missing" role="alert" data-badge-put-failed>{putFailed}</p>{/if}
  <fieldset class="done" data-hint={w('hint.done')}>
    <legend>{w('done')}</legend>
    <label class="check"><input type="checkbox" bind:checked={done.on} data-levels-done />{w('done_on')}</label>
    {#if done.on}
      <span class="field">
        <label for="level-done-reward">{w('reward')}</label>
        <input spellcheck="true" id="level-done-reward" type="text" maxlength={LEVEL_REWARD_MAX} bind:value={done.reward} />
      </span>
    {/if}
  </fieldset>
  <span class="buttons">
    <button type="submit" class="primary" aria-disabled={busy ? 'true' : undefined}>{w('save')}</button>
    <button type="button" onclick={onclose}>{w('cancel')}</button>
  </span>
</form>

<style>
  .levels-form {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    max-width: 48rem;
  }
  .hint,
  .none {
    margin: 0;
    color: var(--muted);
    font-size: 0.9em;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  fieldset {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.4rem 0.6rem 0.6rem;
    margin: 0;
    min-width: 0;
  }
  legend {
    font-weight: 600;
    padding: 0 0.2rem;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    flex: 1 1 9rem;
    min-width: 0;
  }
  .field.threshold {
    flex: 0 1 9rem;
  }
  .pair {
    display: flex;
    gap: 0.25rem;
  }
  .pair input {
    width: 5rem;
    min-width: 0;
  }
  input[type='text'],
  select {
    font: inherit;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.4rem;
    min-height: 2rem;
  }
  .fresh {
    width: 2rem;
    height: 2rem;
    object-fit: contain;
  }
  .actions,
  .buttons {
    display: flex;
    gap: 0.3rem;
  }
  .check {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    min-height: 2rem;
    cursor: pointer;
  }
  button:disabled,
  button[aria-disabled='true'] {
    cursor: default;
    opacity: 0.6;
  }
  button.primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .missing {
    color: var(--bad);
  }
  @media (pointer: coarse) {
    button,
    input[type='text'],
    select {
      min-height: 2.75rem;
    }
  }
</style>
