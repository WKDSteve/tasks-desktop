<script lang="ts">
  // The short report (experimental): what a span of time held. Figures from the hub (commits of the repos of the tiles,
  // task files from the vault's log), "as it is now" from the snapshot, and the texts somebody wrote into the vault.
  // The texts are drawn by the Markdown reader of the kit, which makes no markup of HTML.
  import Blocks from 'appkit-ui/Blocks.svelte';
  import { parseMarkdown } from 'appkit-ui/markdown';
  import type { App } from '../lib/app.svelte';
  import {
    KINDS,
    PRESETS,
    commitsOf,
    localInput,
    readBrief,
    readReports,
    span,
    spanOk,
    stretchesIn,
    summariesIn,
    textCounts,
    textFigures,
    totals,
    type Brief,
    type Range,
  } from '../lib/brief';
  import { briefText, type BriefKey } from '../lib/briefTexts';
  import { markHidden } from '../lib/text';
  import BriefMore from './BriefMore.svelte';

  let { app }: { app: App } = $props();
  const t = (key: BriefKey, params: Record<string, string | number> = {}) => briefText(app.lang, key, params);

  let asked = $state(0);
  let answer = $state.raw<{ brief: Brief; from: number; to: number } | null>(null);
  let failed = $state(false);
  let loading = $state(false);
  let from = $state('');
  let to = $state('');
  let badRange = $state(false);

  $effect(() => {
    if (!app.briefShown) return;
    void asked;
    const at = span(app.briefRange, Date.now());
    const stop = new AbortController();
    loading = true;
    app.brief(at.from / 1000, at.to / 1000, stop.signal).then(
      (doc) => {
        if (stop.signal.aborted) return;
        const brief = readBrief(doc);
        answer = brief && { brief, ...at };
        failed = !brief;
        loading = false;
      },
      () => {
        if (stop.signal.aborted) return;
        answer = null;
        failed = true;
        loading = false;
      },
    );
    return () => stop.abort();
  });

  // The inputs start at the span shown.
  $effect(() => {
    const at = span(app.briefRange, Date.now());
    from = localInput(at.from);
    to = localInput(at.to);
  });

  function show(event: SubmitEvent): void {
    event.preventDefault();
    const range = { from: new Date(from).getTime(), to: new Date(to).getTime() };
    badRange = !spanOk(range.from, range.to);
    if (!badRange) app.setBriefRange(range);
  }

  function pick(range: Range): void {
    badRange = false;
    app.setBriefRange(range);
    asked += 1;
  }

  const when = (at: number) => new Intl.DateTimeFormat(app.lang, { dateStyle: 'medium', timeStyle: 'short' }).format(at);

  const reports = $derived(answer ? readReports(answer.brief.files) : null);
  const stretches = $derived(answer && reports ? stretchesIn(reports.stretches, answer.from, answer.to) : []);
  const summaries = $derived(answer && reports ? summariesIn(reports.summaries, answer.from, answer.to) : []);
  const sums = $derived(answer ? totals(answer.brief.repos) : null);
  // What is measured here counts, not what the hourly texts say of it; where nothing is found, the texts are believed.
  let decisionsMeasured = $state(0);
  const said = $derived(textFigures(stretches));
  const saidOf = (name: 'releases' | 'decisions') => said.find(([key]) => key === name)?.[1] ?? 0;
  const fromTexts = $derived(said.filter(([key]) => (key !== 'releases' || !answer?.brief.releases?.length) && (key !== 'decisions' || !decisionsMeasured)));
  // Without a hub there are no checkouts and no git log: the counts come from the texts (the web variant).
  const measured = $derived(app.hasHub);
  const written = $derived(measured ? [] : textCounts(stretches));
  const uncounted = $derived(answer?.brief.others.reduce((sum, other) => sum + other.commits, 0) ?? 0);
  let mineFailed = $state(false);
  function setMine(address: string, mine: boolean): void {
    mineFailed = false;
    app.setBriefMine(address, mine).then(
      () => (asked += 1),
      () => (mineFailed = true),
    );
  }
  const byCommits = $derived(answer ? answer.brief.repos.toSorted((a, b) => commitsOf(b) - commitsOf(a) || a.name.localeCompare(b.name)) : []);
  const now = $derived((['doing', 'blocked', 'decision'] as const).map((status) => [status, app.tasks.filter((task) => task.status === status).length] as const));
</script>

{#snippet figure(label: string, value: number)}
  <div class="figure"><dt>{label}</dt><dd>{value}</dd></div>
{/snippet}

<section class="brief" aria-labelledby="brief-title">
  <h2 id="brief-title">{t('title')} <span class="note">({t('experimental')})</span></h2>
  {#if !app.briefShown}
    <p class="note" role="status">{t('off')}</p>
  {:else}
    <div class="ranges" role="group" aria-label={t('range')}>
      {#each PRESETS as preset (preset)}
        <button type="button" aria-pressed={'preset' in app.briefRange && app.briefRange.preset === preset} onclick={() => pick({ preset })}>{t(preset)}</button>
      {/each}
      <button type="button" data-brief-refresh onclick={() => (asked += 1)}>{t('refresh')}</button>
    </div>
    <form class="custom" aria-label={t('custom')} onsubmit={show}>
      <label data-hint={t('hint_from')}>{t('from')} <input type="datetime-local" required bind:value={from} /></label>
      <label data-hint={t('hint_to')}>{t('to')} <input type="datetime-local" required bind:value={to} /></label>
      <button type="submit">{t('show')}</button>
    </form>
    {#if badRange}<p class="note" role="alert">{t('bad_range')}</p>{/if}

    {#if loading && !answer}
      <p class="note" role="status">{t('loading')}</p>
    {:else if failed}
      <p class="note" role="alert">{t('failed')}</p>
    {:else if answer && sums}
      <p class="note" data-brief-span>{t('span', { from: when(answer.from), to: when(answer.to) })}</p>

      {#each summaries as summary (`${summary.kind}-${summary.label}`)}
        <article class="summary">
          <h3>{t(`summary_${summary.kind}`, { label: summary.label })}</h3>
          <Blocks blocks={parseMarkdown(summary.text)} headingBase={4} />
        </article>
      {/each}

      <h3>{t('figures')}</h3>
      <p class="note">{measured ? t('landed') : t('written')}</p>
      <dl class="figures">
        {#if measured}
          {@render figure(t('commits'), KINDS.reduce((sum, kind) => sum + sums[kind], 0))}
          {#each KINDS as kind (kind)}{@render figure(t(kind), sums[kind])}{/each}
        {/if}
        {#each written as [key, value] (key)}{@render figure(key === 'done' ? t('tasks_done') : t(key), value)}{/each}
        {#if answer.brief.tasks}
          {@render figure(t('tasks_done'), answer.brief.tasks.done)}
          {@render figure(t('tasks_new'), answer.brief.tasks.new)}
        {/if}
      </dl>
      {#if uncounted || answer.brief.mine.length}
        <details class="others">
          <summary>{t('others', { n: uncounted })}</summary>
          <ul>
            {#each answer.brief.others as other (other.address)}
              <li>{markHidden(other.address)}: {other.commits} <button type="button" onclick={() => setMine(other.address, true)}>{t('is_mine')}</button></li>
            {/each}
            {#each answer.brief.mine as address (address)}
              <li>{markHidden(address)} <span class="note">({t('counted')})</span> <button type="button" onclick={() => setMine(address, false)}>{t('not_mine')}</button></li>
            {/each}
          </ul>
        </details>
        {#if mineFailed}<p class="note" role="alert">{t('mine_failed')}</p>{/if}
      {/if}
      <h4>{t('now')}</h4>
      <dl class="figures">
        {#each now as [status, value] (status)}{@render figure(t(status), value)}{/each}
      </dl>
      {#if fromTexts.length}
        <h4>{t('from_texts')}</h4>
        <dl class="figures">
          {#each fromTexts as [key, value] (key)}{@render figure(t(key), value)}{/each}
        </dl>
      {/if}

      <h3>{t('texts')}</h3>
      {#each stretches as stretch (stretch.from)}
        <article class="stretch">
          <h4>{t('span', { from: when(stretch.from), to: when(stretch.to) })}{#if stretch.partial}<span class="note"> ({t('partial')})</span>{/if}</h4>
          <Blocks blocks={parseMarkdown(stretch.text)} headingBase={5} />
        </article>
      {:else}
        <p class="note">{t('no_texts')}</p>
      {/each}

      {#key `${answer.from}-${answer.to}`}
        <BriefMore {app} from={answer.from} to={answer.to} releases={answer.brief.releases} rolling={answer.brief.rolling} unread={answer.brief.releasesUnread} textReleases={saidOf('releases')} textDecisions={saidOf('decisions')} onDecisions={(measured) => (decisionsMeasured = measured)} />
      {/key}

      {#if measured}
      <h3>{t('repos')}</h3>
      {#each byCommits as repo (repo.id)}
        <details>
          <summary>{repo.name}: {commitsOf(repo)} {t('commits')} <span class="note">({t('feat')} {repo.counts.feat}, {t('fix')} {repo.counts.fix})</span></summary>
          <ul>
            {#each repo.titles as title, i (i)}
              <li><span class="kind">{t(title.kind)}</span> {title.text}</li>
            {/each}
          </ul>
        </details>
      {:else}
        <p class="note">{t('none')}</p>
      {/each}
      {#if answer.brief.failed}<p class="note">{t('unread', { n: answer.brief.failed })}</p>{/if}
      {/if}
    {/if}
  {/if}
</section>

<style>
  .brief {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    max-width: 60rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  h2,
  h3,
  h4,
  p {
    margin: 0;
  }
  .ranges,
  .custom {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  button[aria-pressed='true'] {
    border-color: var(--accent);
    font-weight: 700;
  }
  .figures {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
  }
  .figure {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 0.35rem 0.7rem;
  }
  dt {
    color: var(--muted);
    font-size: 0.8rem;
  }
  dd {
    margin: 0;
    font-size: 1.3rem;
    font-variant-numeric: tabular-nums;
  }
  .summary,
  .stretch {
    border-left: 3px solid var(--border);
    padding-left: 0.75rem;
  }
  .kind,
  .note {
    color: var(--muted);
    font-size: 0.85rem;
  }
</style>
