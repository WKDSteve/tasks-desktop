<script lang="ts">
  // XP for the points of a learning path and rewards for its levels, proposed by ai-desktop (the text, the sending and the
  // waiting: PathAsk). Each proposal stands filled in and unticked, with its reason; the ticked ones are written by the
  // engine in one go (`path_xp`). Loaded only when the person opens it (PathsView). Foreign text, drawn as text.
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { Op } from '../lib/api';
  import type { PathDocument, PathLevel } from '../lib/contract';
  import { labelText, LEVEL_REWARD_MAX } from '../lib/paths';
  import { readXp, sameLevel, samePoint, xpOpOf, xpRows, type PointRow, type RewardRow } from '../lib/pathXp';
  import { markHidden } from '../lib/text';
  import PathAsk from './PathAsk.svelte';
  import { xpWord, type XpWord } from './pathXpWords';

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
  const w = (key: XpWord, params: Record<string, string | number> = {}) => xpWord(app.lang, key, params);
  const uid = $props.id();

  const hub = untrack(() => app.env.hub);
  const pathId = untrack(() => doc.path.id);
  // The path as it was when its text went out: the answer names points and levels by their place in it.
  let asked = untrack(() => doc);
  let points = $state<PointRow[]>([]);
  let rewards = $state<RewardRow[]>([]);
  let invalid = $state<{ list: 'points' | 'rewards'; row: number } | null>(null);
  const rows = $derived([
    ...points.map((row) => ({ row, there: samePoint(doc.nodes, row.target) !== undefined })),
    ...rewards.map((row) => ({ row, there: sameLevel(doc.levels, row.target) !== undefined })),
  ]);
  const open = $derived(rows.filter((r) => r.there).map((r) => r.row));
  const ticked = $derived(open.filter((row) => row.on).length);

  const levelName = (level: PathLevel): string => {
    if (level.kind === 'done') return w('done');
    const at = `${w('level', { n: level.ref })} (${level.threshold ?? '?'} ${level.kind === 'percent' ? '%' : 'XP'})`;
    return level.name ? `${at} ${markHidden(level.name)}` : at;
  };
  const wrong = (list: 'points' | 'rewards', i: number): boolean => invalid?.list === list && invalid.row === i;
  function tickAll(): void {
    const on = ticked < open.length;
    for (const row of open) row.on = on;
  }

  async function write(): Promise<void> {
    if (busy) {
      app.tell('error', 'write.busy');
      return;
    }
    const op = xpOpOf(doc, points, rewards);
    if (op === null) return;
    if ('invalid' in op) {
      invalid = op.invalid;
      await tick();
      document.getElementById(`${uid}-${op.invalid.list}-${op.invalid.row}`)?.focus();
      return;
    }
    invalid = null;
    if (await send(op)) onclose();
  }
</script>

{#snippet field(list: 'points' | 'rewards', i: number, row: PointRow | RewardRow, label: string, now: string | undefined, there: boolean)}
  {@const id = `${uid}-${list}-${i}`}
  <li class={list}>
    <label class="pick" data-hint={w('hint.pick')}><input type="checkbox" bind:checked={row.on} disabled={!there} /><bdi>{label}</bdi></label>
    <span class="value" data-hint={w(list === 'points' ? 'hint.xp' : 'hint.reward')}>
      <input
        {id}
        type="text"
        inputmode={list === 'points' ? 'numeric' : undefined}
        spellcheck={list === 'points' ? 'false' : 'true'}
        maxlength={list === 'points' ? 6 : LEVEL_REWARD_MAX}
        disabled={!there}
        aria-label={w(list === 'points' ? 'xp_of' : 'reward_of', { label })}
        aria-invalid={wrong(list, i) ? 'true' : undefined}
        aria-describedby={wrong(list, i) ? `${id}-invalid` : undefined}
        bind:value={row.value}
        oninput={() => {
          if (wrong(list, i)) invalid = null;
        }}
      />{#if list === 'points'}{' '}XP{/if}
      {#if now !== undefined}<small><bdi>{now}</bdi></small>{/if}
    </span>
    {#if wrong(list, i)}<small class="missing" id="{id}-invalid">{w(list === 'points' ? 'invalid.xp' : 'invalid.reward')}</small>{/if}
    {#if !there}<small data-xp-gone>{w('gone')}</small>{/if}
    {#if 'why' in row && row.why !== undefined}<small data-xp-why><bdi>{markHidden(row.why)}</bdi></small>{/if}
  </li>
{/snippet}

<PathAsk
  {app}
  path={pathId}
  etag={doc.path.etag}
  name="xp"
  load={(path) => hub.xpText(path)}
  steps={{
    ask: (path, digest) => hub.askXp(path, digest),
    job: (id) => hub.xpJob(id),
    confirm: (id) => hub.confirmXp(id),
    drop: (id) => hub.dropXp(id),
  }}
  read={readXp}
  intro={(text) => w('intro', { points: text.points, levels: text.levels })}
  send={(text) => w(text.levels > 0 ? 'send.rewards' : 'send')}
  asking={w('asking')}
  onask={() => (asked = doc)}
  onanswer={(answer) => {
    ({ points, rewards } = xpRows(asked, answer));
    invalid = null;
  }}
  {onclose}
>
  {#snippet choose()}
    <p class="hint">{w('hint.choose')}</p>
    <p><button type="button" data-xp-all onclick={tickAll}>{w(ticked < open.length || ticked === 0 ? 'all' : 'none')}</button></p>
    {#if points.length > 0}
      <fieldset>
        <legend>{w('points')}</legend>
        <ul>
          {#each points as row, i (i)}
            {@const now = row.target.xp === undefined ? undefined : w('now', { n: row.target.xp })}
            {@render field('points', i, row, markHidden(labelText(row.target)), now, rows[i]?.there ?? false)}
          {/each}
        </ul>
      </fieldset>
    {/if}
    {#if rewards.length > 0}
      <fieldset>
        <legend>{w('rewards')}</legend>
        <ul>
          {#each rewards as row, i (i)}
            {@const now = row.target.reward ? w('now.reward', { reward: markHidden(row.target.reward) }) : undefined}
            {@render field('rewards', i, row, levelName(row.target), now, rows[points.length + i]?.there ?? false)}
          {/each}
        </ul>
      </fieldset>
    {/if}
  {/snippet}
  {#snippet take()}
    <button type="button" class="primary" data-xp-take disabled={ticked === 0} aria-disabled={busy ? 'true' : undefined} onclick={() => void write()}
      >{w('add', { n: ticked })}</button
    >
  {/snippet}
</PathAsk>

<style>
  p {
    margin: 0;
  }
  .hint,
  small {
    color: var(--muted);
  }
  small {
    overflow-wrap: anywhere;
  }
  .missing {
    color: var(--bad);
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 0;
    min-width: 0;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.6rem;
  }
  li {
    display: grid;
    gap: 0.2rem;
  }
  .pick {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    overflow-wrap: anywhere;
  }
  .pick input {
    flex: none;
    margin-block: 0.1rem;
  }
  .value,
  li > small {
    margin-inline-start: 1.6rem;
  }
  /* A value nobody took yet looks like one: dashed, not like a field that holds what is written. */
  .value input {
    border: 1px dashed var(--accent);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    padding: 0.2rem 0.4rem;
    min-height: 2rem;
    width: 6rem;
  }
  .rewards .value input {
    width: min(24rem, 100%);
  }
  .value input[aria-invalid='true'] {
    border: 1px solid var(--bad);
  }
  @media (pointer: coarse) {
    .pick,
    .value input {
      min-height: 2.75rem;
    }
  }
</style>
