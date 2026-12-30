<script lang="ts">
  // The tab Documents: the reports (`view` reports) or the reference works (`view` references) of the vault, with a
  // search and the filters area and month, and a reader beside the list. The engine lists them and reads one with the
  // table of its references (`tasks.reports`, `tasks.report`); the reader of the kit draws the text and makes the
  // references the engine names links to the routes of this page (lib/reportRefs.ts). A plain click opens the target
  // here (a task in its float, a finished task read only, another document in this reader with Back, a rule in its
  // float, RuleFloat, a file of it in the file view, ReportFile, loaded as a chunk of its own when a file is shown), a
  // middle click in a new tab. A code block of the text is coloured by its language once the text has one (the
  // highlighter of the kit, loaded then). The words are the chunk's (lib/reportsTexts.ts).
  import { tick, untrack } from 'svelte';
  import Blocks from 'appkit-ui/Blocks.svelte';
  import CopyAs from './CopyAs.svelte';
  import ListContent from './ListContent.svelte';
  import Info from 'appkit-ui/Info.svelte';
  import { parseMarkdown, type RefInline } from 'appkit-ui/markdown';
  import type { App } from '../lib/app.svelte';
  import ReportTools from './ReportTools.svelte';
  import RuleFloat from './RuleFloat.svelte';
  import { hasFence, loadHighlight } from './highlightLoader';
  import type { ReportDocument, ReportEntry } from '../lib/contract';
  import { DOC_VIEWS } from '../lib/docViews';
  import { translate, type Key } from '../lib/i18n';
  import { refsOf, type RefAction } from '../lib/reportRefs';
  import { documentRoute } from '../lib/route';
  import {
    filterReports,
    NO_REPORT_FILTER,
    plainTitle,
    reportChoices,
    searchWords,
    startMonth,
    type ReportFilter,
  } from '../lib/reportsList';
  import { keptReports } from '../lib/reportsKept';
  import { isReportsKey, reportsText, type ReportsKey } from '../lib/reportsTexts';
  import { markHidden } from '../lib/text';
  import ReportNamedBy from './ReportNamedBy.svelte';

  let { app, view }: { app: App; view: 'reports' | 'references' } = $props();
  const t = (key: Key | ReportsKey, params: Record<string, string | number> = {}) =>
    isReportsKey(key) ? reportsText(app.lang, key, params) : translate(app.lang, key, params);

  const kind = $derived(DOC_VIEWS.find((v) => v.id === view)?.kind ?? 'report');

  let found = $state<ReportEntry[]>([]);
  let phase = $state<'loading' | 'ready' | 'failed'>('loading');
  let filter = $state<ReportFilter>({ ...NO_REPORT_FILTER });

  /** How long the list rests, ms, when the vault changed while it was read: one that is worked on changes all the time. */
  const REST = 2000;
  let monthField = $state<HTMLSelectElement>();
  // The view chose the month (not the person): a search then looks through all of them.
  let auto = true;
  // The month to start with is worked out, once per visit of a kind.
  let placed = false;
  // The reading under way: it is finished before the next, so that a vault that changes all the time shows its list too.
  let run: { kind: string; abort: AbortController; again: boolean; timer?: ReturnType<typeof setTimeout> } | null = null;

  function take(items: ReportEntry[], wanted: string): void {
    if (!placed) {
      placed = true;
      const month = keptReports(app, wanted).month;
      auto = month === null;
      // The reference works are few and hold at any time: all of them.
      filter.month = month ?? (wanted === 'report' && filter.text === '' ? startMonth(items, app.today, app.reportChoice) : '');
    }
    found = items;
    phase = 'ready';
  }

  function read(wanted: 'report' | 'reference'): void {
    if (run?.kind === wanted) {
      run.again = true;
      return;
    }
    const mine = (run = { kind: wanted, abort: new AbortController(), again: false } as NonNullable<typeof run>);
    app
      .readReports(wanted, mine.abort.signal)
      .then(
        (doc) => {
          if (run !== mine) return;
          keptReports(app, wanted).items = doc.items;
          take(doc.items, wanted);
        },
        () => {
          // the list shown before stays
          if (run === mine && keptReports(app, wanted).items === null) phase = 'failed';
        },
      )
      .finally(() => {
        if (run !== mine) return;
        // Nothing changed meanwhile: the next change is read at once.
        if (!mine.again) return void (run = null);
        mine.timer = setTimeout(() => {
          run = null;
          read(wanted);
        }, REST);
      });
  }
  function stop(): void {
    run?.abort.abort();
    clearTimeout(run?.timer);
    run = null;
  }

  // The kind of the view: what is kept of it is shown at once.
  $effect(() => {
    const wanted = kind;
    untrack(() => {
      auto = true;
      placed = false;
      filter.month = '';
      const { items } = keptReports(app, wanted);
      found = [];
      phase = 'loading';
      if (items !== null) take(items, wanted);
    });
    return stop;
  });
  // The list, read now and again after a new snapshot came. The one shown stays until the new one is there (no loading
  // line: the place in the list and the focus stay).
  $effect(() => {
    void app.snapshot?.rev;
    const wanted = kind;
    untrack(() => read(wanted));
  });

  function setMonth(month: string): void {
    auto = false;
    placed = true;
    filter.month = month;
    keptReports(app, kind).month = month;
  }
  /** The button is gone with it: the focus goes on to the choice of the month. */
  async function showAllMonths(): Promise<void> {
    setMonth('');
    await tick();
    monthField?.focus();
  }
  function typed(): void {
    if (auto && filter.text !== '') filter.month = '';
  }

  // The documents the engine finds the words in (title, tags, text), asked a moment after the typing stops. Titles, ids
  // and tags are filtered at once; an engine without the filter leaves it at that.
  let inText = $state<ReadonlySet<string>>(new Set());
  let searchFailed = $state(false);
  let askedLast = '';
  let askedKind = '';
  const words = $derived(app.can('reports_filter') ? searchWords(filter.text) : '');
  $effect(() => {
    void app.snapshot?.rev;
    const wanted = kind;
    const asked = words;
    // what was found for other words would let documents through that do not hold these
    if (asked !== askedLast || wanted !== askedKind) inText = new Set();
    askedLast = asked;
    askedKind = wanted;
    searchFailed = false;
    if (asked === '') return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      app
        .readReports(wanted, abort.signal, asked)
        .then((doc) => {
          if (!abort.signal.aborted) inText = new Set(doc.items.map((r) => r.id));
        })
        .catch(() => {
          if (!abort.signal.aborted) searchFailed = true;
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  });

  const choices = $derived(reportChoices(found));
  const shown = $derived(filterReports(found, filter, inText));

  // The document read: the one the place names (`app.reportChoice`), when it belongs to this view.
  let doc = $state<ReportDocument | null>(null);
  let reading = $state<'idle' | 'loading' | 'failed'>('idle');
  // The documents read before in this reader, for Back.
  let trail = $state<string[]>([]);
  // The document this reader went to itself (a reference followed, Back). Reading another document is no step of the
  // browser's history (the place keeps it, history.ts): Back or Forward of the browser, or a link, changes the place's
  // document under the reader. The trail then follows: cut before that document where it was read before (its Back
  // goes to the one before it), else emptied (it no longer says how the person came here).
  let own: string | null = null;
  // The file of the document shown in place of its text (`&file=` of the place), relative to the vault.
  const file = $derived(app.reportFileChoice);
  // The highlighter of the kit, loaded when a text has a code block.
  let highlighter = $state(loadHighlight.loaded());

  const chosen = $derived(app.reportChoice);
  // a reference work is `<area>/ref/<name>`; the other view does not read it
  const ofThisView = $derived(chosen !== '' && /^[^/]+\/ref\//.test(chosen) === (view === 'references'));

  // Narrow: the document the place names is shown in place of the list.
  let open = $state(false);
  $effect(() => {
    void chosen;
    open = ofThisView;
  });

  $effect(() => {
    const id = chosen;
    untrack(() => {
      if (id === own) return;
      own = id;
      const at = trail.lastIndexOf(id);
      trail = at >= 0 ? trail.slice(0, at) : [];
    });
  });

  $effect(() => {
    const id = chosen;
    if (!ofThisView) {
      doc = null;
      reading = 'idle';
      return;
    }
    reading = 'loading';
    const abort = new AbortController();
    app
      .readReport(id, abort.signal)
      .then((d) => {
        if (abort.signal.aborted) return;
        doc = d;
        app.reportShown = { id, title: d.report.title };
        reading = 'idle';
      })
      .catch(() => {
        if (abort.signal.aborted) return;
        doc = null;
        reading = 'failed';
      });
    return () => abort.abort();
  });

  $effect(() => {
    if (highlighter || !doc || !hasFence(doc.text)) return;
    loadHighlight().then(
      (module) => (highlighter = module),
      () => undefined,
    );
  });

  let reader = $state<HTMLElement>();
  let textBox = $state<HTMLElement>();

  // Another document, or a file of it, begins at its top: it takes the place of a text the person may have read far
  // down. A top already in the upper half of the window stays put.
  $effect(() => {
    void file;
    if (!doc || !reader) return;
    const top = reader.getBoundingClientRect().top;
    if (top < (reader.closest('[data-document-room], main')?.getBoundingClientRect().top ?? 0) || top > window.innerHeight / 2) {
      reader.scrollIntoView({ block: 'start' });
    }
  });

  /** The files of the folders beside the document, relative to the vault (the engine names them relative to its folder). */
  function besideFile(entry: ReportEntry, name: string): string {
    const cut = entry.file.lastIndexOf('/');
    return cut < 0 ? name : `${entry.file.slice(0, cut)}/${name}`;
  }

  const table = $derived(doc ? refsOf(doc.refs, doc.report.id) : null);
  const blocks = $derived(doc && table ? parseMarkdown(doc.text, { refs: (raw) => table.refs(raw) }) : []);

  function choose(id: string): void {
    open = true;
    if (doc && doc.report.id !== id) trail = [...trail, doc.report.id];
    own = id;
    app.openReport(id);
  }

  function back(): void {
    const previous = trail.at(-1);
    if (previous === undefined) return;
    trail = trail.slice(0, -1);
    own = previous;
    app.openReport(previous);
  }

  function follow(action: RefAction): void {
    if (action.kind === 'task') {
      if (action.done) void app.openFinishedTask(action.id);
      else app.reveal(action.id);
    } else if (action.kind === 'report') {
      choose(action.id);
    } else if (action.kind === 'rule') {
      app.openRule(action.id);
    } else {
      app.openReportFile(action.path);
    }
  }

  function onref(ref: RefInline): void {
    const action = table?.action(ref.href);
    if (action) follow(action);
  }
</script>

{#snippet allMonths()}
  {#if filter.month !== ''}<button type="button" data-reports-all-months onclick={() => void showAllMonths()}>{t('reports.month.show_all')}</button>{/if}
{/snippet}

<section class="reports" aria-label={t(`nav.${view}` as Key)} data-reports={view}>
  <header class="head" class:sr-only={app.docAlone}>
    <h2>{t(view === 'references' ? 'references.title' : 'reports.title')}</h2>
    {#if !app.docAlone}
      <Info hint={t(view === 'references' ? 'references.intro' : 'reports.intro')} label={t('hint.about', { what: t(`nav.${view}` as Key) })} />
    {/if}
  </header>

  <ListContent
    {app}
    bind:open
    title={ofThisView && doc ? markHidden(plainTitle(doc.report.title)) : ''}
    route={ofThisView && doc ? documentRoute(view === 'references' ? 'references' : 'reports', { report: doc.report.id, file }) : null}
  >
    {#snippet list()}
    <div class="bar" role="group" aria-label={t('reports.list')}>
      <label class="field" data-hint={t('reports.search.hint')}>
        <span>{t('reports.search')}</span>
        <input spellcheck="false" type="search" bind:value={filter.text} oninput={typed} data-reports-search />
      </label>
      <label class="field" data-hint={t('reports.area.hint')}>
        <span>{t('reports.area')}</span>
        <select bind:value={filter.area} data-reports-area>
          <option value="">{t('reports.area.all')}</option>
          {#each choices.areas as area (area)}<option value={area}>{area}</option>{/each}
        </select>
      </label>
      {#if choices.tags.length > 0 || filter.tag !== ''}
        <label class="field" data-hint={t('reports.tag.hint')}>
          <span>{t('reports.tag')}</span>
          <select bind:value={filter.tag} data-reports-tag>
            <option value="">{t('reports.tag.all')}</option>
            <!-- the tag chosen stays a choice when the other list (reports, reference works) has no document with it -->
            {#if filter.tag !== '' && !choices.tags.includes(filter.tag)}<option value={filter.tag}>{filter.tag}</option>{/if}
            {#each choices.tags as tag (tag)}<option value={tag}>{markHidden(tag)}</option>{/each}
          </select>
        </label>
      {/if}
      <label class="field" data-hint={t('reports.month.hint')}>
        <span>{t('reports.month')}</span>
        <select value={filter.month} bind:this={monthField} onchange={(e) => setMonth(e.currentTarget.value)} data-reports-month>
          <option value="">{t('reports.month.all')}</option>
          {#if filter.month !== '' && !choices.months.includes(filter.month)}<option value={filter.month}>{filter.month}</option>{/if}
          {#each choices.months as month (month)}<option value={month}>{month}</option>{/each}
        </select>
      </label>
    </div>
    {#if searchFailed}<p class="note" role="status" data-reports-search-failed>{t('reports.search.failed')}</p>{/if}
    <nav aria-label={t('reports.list')}>
      {#if phase === 'loading'}
        <p class="none" role="status" data-reports-loading>{t('reports.loading')}</p>
      {:else if phase === 'failed'}
        <p class="none" role="alert">{t('reports.failed')}</p>
      {:else if found.length === 0}
        <p class="none" data-reports-none>{t('reports.empty')}</p>
      {:else if shown.length === 0}
        <p class="none" data-reports-empty>{t('reports.none_filtered')} {@render allMonths()}</p>
      {:else}
        <p class="note" data-reports-count>{t('reports.count', { n: shown.length, total: found.length })} {@render allMonths()}</p>
        <ul>
          {#each shown as r (r.id)}
            <li>
              <button
                type="button"
                class="doc"
                data-report={r.id}
                aria-current={r.id === chosen ? 'true' : undefined}
                onclick={() => choose(r.id)}
              >
                <span class="title">{markHidden(plainTitle(r.title))}</span>
                <span class="meta">{r.date ?? t('reports.undated')} · {r.area}</span>
                {#if r.tags?.length}<span class="meta" data-report-tags>{markHidden(r.tags.map((g) => `#${g}`).join(' '))}</span>{/if}
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </nav>
    {/snippet}

    {#snippet content()}
    <article class="reader" aria-live="polite" data-report-reader bind:this={reader}>
      {#if !ofThisView}
        <p class="none">{t('reports.choose')}</p>
      {:else if reading === 'loading'}
        <p class="none" role="status">{t('reports.reading')}</p>
      {:else if reading === 'failed'}
        <p class="none" role="alert" data-report-failed>{t('reports.read_failed', { id: chosen })}</p>
      {:else if doc}
        {#if trail.length > 0}
          <button type="button" class="back" data-report-back data-hint={t('reports.back.hint')} onclick={back}>{t('reports.back')}</button>
        {/if}
        {#if file !== '' && doc.report.id === chosen}
          <!-- Only for the document the place names: a place that names another document and its file at once (Back,
               a link) must not ask for that file under the document still shown. -->
          {#await import('./ReportFile.svelte') then view}
            <view.default {app} report={chosen} path={file} />
          {:catch}
            <p class="none" role="alert" data-report-file-chunk-failed>{t('reports.file.chunk_failed')}</p>
          {/await}
        {:else if file === ''}
          {@const source = doc.text}
          <p class="copy-text"><CopyAs {app} name="report" text={() => source} /></p>
          {#key doc.report.id}
            <ReportTools lang={app.lang} text={textBox} drawn={[blocks, highlighter]} />
          {/key}
          <div class="text" data-report-text={doc.report.id} bind:this={textBox}>
            <Blocks {blocks} headingBase={2} {onref} highlight={highlighter?.highlight} />
          </div>
          {#if doc.text_truncated}<p class="note" data-report-truncated>{t('reports.truncated')}</p>{/if}
        {/if}
        {#if doc.report.files.length > 0}
          <h3>{t('reports.files')}</h3>
          <ul class="files" data-report-files>
            {#each doc.report.files as f (f)}
              {@const target = besideFile(doc.report, f)}
              <li>
                <button
                  type="button"
                  class="file"
                  data-report-file-open={target}
                  aria-current={target === file ? 'true' : undefined}
                  data-hint={t('reports.files.hint')}
                  onclick={() => app.openReportFile(target)}><code translate="no">{markHidden(f)}</code></button
                >
              </li>
            {/each}
          </ul>
        {/if}
        {#if file === '' && app.canNamedBy}
          <ReportNamedBy {app} id={doc.report.id} onreport={choose} />
        {/if}
      {/if}
    </article>
    {/snippet}
  </ListContent>
  <RuleFloat {app} />
</section>

<style>
  .reports {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  .head,
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.8rem;
  }
  h2 {
    margin: 0;
  }
  .bar {
    margin-block-end: 0.6rem;
  }
  .field {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  button,
  input[type='search'],
  select {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
  }
  button {
    cursor: pointer;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  button.doc {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    width: 100%;
    text-align: left;
    background: transparent;
    border: 0;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
    padding: 0.4rem 0.5rem;
    min-height: 2.5rem;
  }
  button.doc:hover,
  button.doc[aria-current='true'] {
    background: var(--surface-2);
  }
  .title {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .meta,
  .none,
  .note {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  .reader {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  /* `anywhere` lets a column shrink to one letter ("F11" on three lines); in a table a word stays whole, and a table
     that is then wider than the reader scrolls in its own box. */
  .reader :global(:is(th, td)),
  .reader :global(:is(th, td) a) {
    overflow-wrap: break-word;
  }
  /* The title of the document: h3 is a small label elsewhere, here it is the biggest heading and keeps its letters. */
  .text > :global(h3) {
    margin-top: 0;
    font-size: 1.25rem;
    letter-spacing: normal;
    text-transform: none;
    color: var(--text);
  }
  .back {
    margin-bottom: 0.5rem;
  }
  .files {
    list-style: disc;
    padding-left: 1.2rem;
  }
  button.file {
    background: transparent;
    border: 0;
    padding: 0.1rem 0.2rem;
    min-height: 1.5rem;
    text-align: left;
    color: var(--accent);
  }
  button.file:hover,
  button.file[aria-current='true'] {
    background: var(--surface-2);
  }
</style>
