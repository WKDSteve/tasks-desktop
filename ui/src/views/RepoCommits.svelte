<script lang="ts">
  // The commits of the person in the repos of the tiles for a span of days, with what they were counted from and which
  // repos are counted. It draws nothing for a hub without repos (or without the route), so that what stands around it
  // stays as it is; `onvalue` gives the sum to the tile Today, which shows it as its figure.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { parseRepoCommits, readLeftOut, sumCommits, writeLeftOut, type RepoCommits } from '../lib/repoCommits';
  import { repoCommitsWord } from './repoCommitsWords';

  type Span = { since: string; until: string };
  let {
    app,
    days,
    before = null,
    figure = false,
    onvalue, onchoice,
  }: {
    app: App;
    days: Span;
    /** The span the period is compared with. */
    before?: Span | null;
    /** Draw the number itself (the statistics; the tile Today has its own figure). */
    figure?: boolean;
    /** The sum; `undefined` while it is asked, `null` when there is nothing to tell. */
    onvalue?: (sum: { value: number; atLeast: boolean } | null | undefined) => void;
    /** The person changed which repos are counted. */
    onchoice?: (leftOut: ReadonlySet<string>) => void;
  } = $props();
  const w = (key: Parameters<typeof repoCommitsWord>[1], params: Record<string, string | number> = {}) => repoCommitsWord(app.lang, key, params);

  let leftOut = $state(readLeftOut());
  // An answer is kept with the days it is for: the old numbers are not shown under new days.
  let answer = $state<{ key: string; now: RepoCommits; before: RepoCommits | null } | null>(null);
  /** The days whose question came to an end, with an answer or without one. */
  let settled = $state('');
  const key = $derived(`${days.since}|${days.until}|${before?.since ?? ''}|${before?.until ?? ''}`);

  $effect(() => {
    const asked = key;
    // Asked again for other days only, not for every new object that names the same ones.
    const [now, earlier] = untrack(() => [days, before] as const);
    const controller = new AbortController();
    const read = async (span: Span) => parseRepoCommits(await app.repoCommits(span.since, span.until, controller.signal));
    void Promise.allSettled([read(now), earlier === null ? Promise.resolve(null) : read(earlier)]).then(([a, b]) => {
      if (controller.signal.aborted) return;
      settled = asked;
      answer = a.status === 'fulfilled' && a.value !== null ? { key: asked, now: a.value, before: b.status === 'fulfilled' ? b.value : null } : null;
    });
    return () => controller.abort();
  });

  const read = $derived(answer !== null && answer.key === key ? answer : null);
  const all = $derived(read === null ? [] : [...read.now.repos, ...read.now.failed]);
  const shown = $derived(read !== null && (all.length > 0 || read.now.work > 0));
  const sum = $derived(read === null || read.now.repos.length === 0 ? null : sumCommits(read.now, leftOut));
  const sumBefore = $derived(read?.before ? sumCommits(read.before, leftOut) : null);
  const failed = $derived((read?.now.failed ?? []).filter((f) => !leftOut.has(f.id)));
  const REASONS = new Set(['no_folder', 'not_a_repo', 'no_author', 'no_git', 'failed']);
  const why = (word: string) => (REASONS.has(word) ? w(`why.${word}` as Parameters<typeof repoCommitsWord>[1]) : w('why.failed'));

  $effect(() => onvalue?.(settled !== key ? undefined : sum === null ? null : { value: sum.value, atLeast: sum.atLeast }));

  function count(id: string, on: boolean): void {
    const next = new Set(leftOut);
    if (on) next.delete(id);
    else next.add(id);
    leftOut = next;
    writeLeftOut(next);
    onchoice?.(next);
  }
</script>

{#if read && shown}
  <div class="commits muted" data-repo-commits>
    {#if figure && sum}
      <p data-repo-commits-figure>
        <strong>{sum.atLeast ? '≥ ' : ''}{sum.value}</strong>
        {w('figure')}{#if sumBefore}<span>{` · ${w('before', { n: `${sumBefore.atLeast ? '≥ ' : ''}${sumBefore.value}` })}`}</span>{/if}
      </p>
    {/if}
    <p>
      {w('note', { n: sum?.repos ?? 0 })}
      {#if read.now.work > 0}<span data-repo-commits-work>{w('work', { n: read.now.work })}</span>{/if}
      {#if failed.length > 0}<span data-repo-commits-failed>{w('failed', { names: failed.map((f) => `${f.name} (${why(f.why)})`).join(', ') })}</span>{/if}
    </p>
    {#if all.length > 0}
      <details>
        <summary data-hint={w('hint.choose')}>{w('choose')}</summary>
        <ul>
          {#each all as repo (repo.id)}
            <li>
              <label data-hint={w('hint.choose')}><input type="checkbox" data-repo={repo.id} checked={!leftOut.has(repo.id)} onchange={(e) => count(repo.id, e.currentTarget.checked)} /> {repo.name}: {'times' in repo ? repo.times.length : why(repo.why)}</label>
            </li>
          {/each}
        </ul>
      </details>
    {/if}
  </div>
{/if}

<style>
  .commits {
    font-size: 0.85rem;
    margin-top: 0.4rem;
  }
  p,
  ul {
    margin: 0.2rem 0 0;
    padding: 0;
  }
  ul {
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 1rem;
  }
  label {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  summary {
    cursor: pointer;
  }
</style>
