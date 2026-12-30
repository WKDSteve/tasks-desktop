<script lang="ts">
  // The page Look up (the area Documents): the commands of the engine, its documents and the documents of this app, with a
  // search, an outline by source and a reader beside it. A command is shown as code and copied with one click; a document
  // section is drawn from its Markdown by the reader of the kit (it parses to blocks, never to raw HTML) and can be shown
  // as written instead. The texts are the build's (lib/lookupData.ts, frozen from the engine at its pin by
  // tools/gen-reference.py) and come with this chunk; nothing here reads a file of the person. The words are the
  // chunk's (lib/lookupTexts.ts).
  import { tick } from 'svelte';
  import Blocks from 'appkit-ui/Blocks.svelte';
  import Info from 'appkit-ui/Info.svelte';
  import { searchDocs } from 'appkit-ui/docs';
  import { parseMarkdown } from 'appkit-ui/markdown';
  import { inputFolderSupport, pickFolderByInput, type InputDocument } from 'appkit-web/folder-input';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import ListContent from './ListContent.svelte';
  import { documentRoute } from '../lib/route';
  import { type LookupItem, type LookupSource } from '../lib/lookup';
  import { loadReference, sourcesOf, type Reference } from '../lib/lookupData';
  import { FOLDER_FILES, FOLDER_TOTAL_BYTES, readFolder, type DirLike, type FolderRead } from '../lib/lookupFolder';
  import { isLookupKey, lookupText, type LookupKey } from '../lib/lookupTexts';

  let { app }: { app: App } = $props();
  const t = (key: Key | LookupKey, params: Record<string, string | number> = {}) =>
    isLookupKey(key) ? lookupText(app.lang, key, params) : translate(app.lang, key, params);

  let reference = $state.raw<Reference | null>(null);
  let phase = $state<'loading' | 'ready' | 'failed'>('loading');
  /** Entries drawn in the list at once; "Show more" adds another page. */
  const LIST_LIMIT = 200;
  let query = $state('');
  let only = $state<string>('all');
  // The place names it: a link, a window of its own, Back.
  const chosen = $derived(app.lookupChoice);
  let plain = $state(false);
  /** Narrow: the entry chosen is shown in place of the list. */
  let open = $state(false);
  function choose(id: string): void {
    app.lookupChoice = id;
    open = true;
  }
  /** The result of the last copy, said in the live region beside the button. */
  let said = $state('');
  let saidTimer: ReturnType<typeof setTimeout> | undefined;

  // The folder the person chose: read once into this memory, never stored (lib/lookupFolder.ts).
  let folder = $state.raw<FolderRead | null>(null);
  let folderPhase = $state<'idle' | 'reading' | 'failed' | 'nothing' | 'no_paths'>('idle');
  let folderRun: AbortController | null = null;
  const canPick = typeof (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
  // Firefox and Safari have no picker, but an input that takes a folder: this page only reads, so that is enough.
  const canInput = !canPick && inputFolderSupport(globalThis.document);

  /** The folder the person chose, or null: they closed the dialog, or `folderPhase` says why there is none. */
  async function askFolder(): Promise<DirLike | null> {
    if (canInput) {
      // still inside the click: the browser opens the dialog of an input only for one
      const picked = await pickFolderByInput(document as unknown as InputDocument);
      if (picked.kind === 'picked') return picked.folder as DirLike;
      if (picked.kind !== 'cancelled') folderPhase = picked.kind === 'empty' ? 'nothing' : picked.kind;
      return null;
    }
    try {
      return (await (globalThis as unknown as { showDirectoryPicker(o: { mode: 'read' }): Promise<unknown> }).showDirectoryPicker({ mode: 'read' })) as DirLike;
    } catch (e) {
      // the person closed the picker: nothing to say
      if ((e as { name?: string }).name !== 'AbortError') folderPhase = 'failed';
      return null;
    }
  }

  async function chooseFolder(): Promise<void> {
    const handle = await askFolder();
    if (handle === null) return;
    folderRun?.abort();
    const run = (folderRun = new AbortController());
    folderPhase = 'reading';
    try {
      const read = await readFolder(handle, run.signal);
      if (run.signal.aborted) return;
      folder = read;
      folderPhase = 'idle';
      only = read.items.length > 0 ? 'folder' : only;
    } catch {
      if (!run.signal.aborted) folderPhase = 'failed';
    }
  }

  function forgetFolder(): void {
    folderRun?.abort();
    folderRun = null;
    folder = null;
    folderPhase = 'idle';
    if (only === 'folder') only = 'all';
  }

  $effect(() => {
    let alive = true;
    loadReference().then(
      (r) => {
        if (!alive) return;
        reference = r;
        phase = 'ready';
      },
      () => {
        if (alive) phase = 'failed';
      },
    );
    return () => {
      alive = false;
      clearTimeout(saidTimer);
    };
  });

  const sources = $derived<LookupSource[]>(
    reference
      ? sourcesOf(reference, {
          commands: t('lookup.source.commands'),
          editor: t('lookup.source.editor'),
          workflows: t('lookup.source.workflows'),
          app: t('lookup.source.app'),
          usage: t('lookup.usage'),
          globals: t('lookup.globals'),
        }, folder ? { label: t('lookup.source.folder', { name: folder.name }), items: folder.items } : undefined)
      : [],
  );
  const everything = $derived<LookupItem[]>(sources.flatMap((s) => s.items));
  const inScope = $derived(only === 'all' ? everything : (sources.find((s) => s.id === only)?.items ?? []));
  const hits = $derived(searchDocs(inScope as LookupItem[], query, inScope.length));
  const shown = $derived(hits.map((h) => ({ item: h.doc as LookupItem, snippet: h.snippet })));
  /** How many entries the list draws: a chosen folder may bring thousands, and the list is drawn again at each key. */
  let limit = $state(LIST_LIMIT);
  // a new word or source starts the list again at its first page
  $effect(() => {
    void query;
    void only;
    limit = LIST_LIMIT;
  });
  const visible = $derived(shown.length > limit ? shown.slice(0, limit) : shown);
  const current = $derived<LookupItem | null>(shown.find((s) => s.item.id === chosen)?.item ?? shown[0]?.item ?? null);
  const blocks = $derived(current && current.kind === 'doc' && !plain ? parseMarkdown(current.text) : []);

  /** The groups of the list when no word is typed (by source), else one list by relevance. */
  const grouped = $derived(
    query.trim() === ''
      ? sources
          .filter((s) => only === 'all' || s.id === only)
          .map((s) => ({ source: s, entries: visible.filter((e) => e.item.source === s.id) }))
          .filter((g) => g.entries.length > 0)
      : [],
  );

  async function copy(text: string): Promise<void> {
    clearTimeout(saidTimer);
    said = '';
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
    // the live region is emptied first, so a second identical message is announced again
    await tick();
    said = ok ? t('lookup.copied') : t('lookup.copy_failed');
    saidTimer = setTimeout(() => (said = ''), 2000);
  }
</script>

<section class="lookup" data-lookup aria-labelledby="lookup-title">
  <div class="head" class:sr-only={app.docAlone}>
    <h2 id="lookup-title">{t('lookup.title')}</h2>
    {#if !app.docAlone}<Info hint={t('lookup.intro')} label={t('hint.about', { what: t('lookup.title') })} />{/if}
  </div>

  {#if phase === 'loading'}
    <p class="none" role="status" data-lookup-loading>{t('lookup.loading')}</p>
  {:else if phase === 'failed'}
    <p class="none" role="alert" data-lookup-failed>{t('lookup.failed')}</p>
  {:else}
    <ListContent
      {app}
      bind:open
      title={current?.title ?? ''}
      route={current && current.source !== 'folder' ? documentRoute('lookup', { item: current.id }) : null}
    >
      {#snippet list()}
      <nav class="list" aria-label={t('lookup.outline')}>
        <label class="field">
          <span>{t('lookup.search')}</span>
          <input
            type="search"
            spellcheck="false"
            data-lookup-search
            placeholder={t('lookup.search.placeholder')}
            data-hint={t('lookup.search.hint')}
            bind:value={query}
          />
        </label>
        <div class="folder" data-lookup-folder>
          {#if folder === null}
            {#if canPick || canInput}
              <button type="button" data-lookup-folder-choose data-hint={t('lookup.folder.choose.hint')} disabled={folderPhase === 'reading'} onclick={() => void chooseFolder()}>{t('lookup.folder.choose')}</button>
            {:else}
              <p class="note" data-lookup-folder-unsupported>{t('lookup.folder.unsupported')}</p>
            {/if}
          {:else}
            <button type="button" data-lookup-folder-forget data-hint={t('lookup.folder.forget.hint')} onclick={forgetFolder}>{t('lookup.folder.forget')}</button>
          {/if}
          <span role="status" class="note">
            {#if folderPhase === 'reading'}{t('lookup.folder.reading')}{/if}
            {#if folderPhase === 'failed'}<span role="alert" data-lookup-folder-failed>{t('lookup.folder.failed')}</span>{/if}
            {#if folderPhase === 'nothing' || folderPhase === 'no_paths'}<span role="alert" data-lookup-folder-refused={folderPhase}>{t(`lookup.folder.${folderPhase}`)}</span>{/if}
          </span>
          {#if folder}
            <p class="note" data-lookup-folder-read>
              {#if folder.files === 0}{t('lookup.folder.empty', { name: folder.name })}{:else}{t('lookup.folder.read', { files: folder.files, name: folder.name, sections: folder.items.length })}{/if}
              {#if folder.partial}{t('lookup.folder.partial', { reason: folder.left.count > 0 ? t('lookup.folder.reason.count', { n: FOLDER_FILES }) : t('lookup.folder.reason.total', { n: FOLDER_TOTAL_BYTES / 1024 / 1024 }) })}{/if}
              {#if folder.left.large + folder.left.unreadable + folder.left.depth > 0}{t('lookup.folder.left', { large: folder.left.large, unreadable: folder.left.unreadable, depth: folder.left.depth })}{/if}
            </p>
          {/if}
        </div>
        <div class="sources" role="group" aria-label={t('lookup.outline')}>
          <button type="button" data-lookup-source="all" aria-pressed={only === 'all'} onclick={() => (only = 'all')}>
            {t('lookup.all')} <span class="meta">{everything.length}</span>
          </button>
          {#each sources as s (s.id)}
            <button type="button" data-lookup-source={s.id} aria-pressed={only === s.id} onclick={() => (only = s.id)}>
              {s.label} <span class="meta">{s.items.length}</span>
            </button>
          {/each}
        </div>
        <p class="note" role="status" data-lookup-count>{t('lookup.count', { n: shown.length, total: inScope.length })}</p>
        {#if shown.length === 0}
          <p class="none" data-lookup-none>{t('lookup.none', { query: query.trim() })}</p>
        {:else if query.trim() === ''}
          {#each grouped as g (g.source.id)}
            <h3 class="group">{g.source.label}</h3>
            <ul>
              {#each g.entries as e (e.item.id)}
                <li>
                  <button type="button" class="entry" data-lookup-item={e.item.id} aria-current={e.item.id === current?.id ? 'true' : undefined} onclick={() => choose(e.item.id)}>
                    <span class="title" translate={e.item.kind === 'command' ? 'no' : undefined}>{e.item.title}</span>
                    {#if e.item.where}<span class="meta" translate="no">{t('lookup.where', { file: e.item.where })}</span>{/if}
                  </button>
                </li>
              {/each}
            </ul>
          {/each}
        {:else}
          <ul>
            {#each visible as e (e.item.id)}
              <li>
                <button type="button" class="entry" data-lookup-item={e.item.id} aria-current={e.item.id === current?.id ? 'true' : undefined} onclick={() => choose(e.item.id)}>
                  <span class="title" translate={e.item.kind === 'command' ? 'no' : undefined}>{e.item.title}</span>
                  <span class="meta">{sources.find((s) => s.id === e.item.source)?.label}{#if e.item.where} <span translate="no">{t('lookup.where', { file: e.item.where })}</span>{/if}</span>
                  {#if e.snippet !== ''}<span class="meta snippet">{e.snippet}</span>{/if}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if visible.length < shown.length}
          <p class="note" data-lookup-limited>{t('lookup.limited', { shown: visible.length, n: shown.length })}</p>
          <button type="button" data-lookup-more onclick={() => (limit += LIST_LIMIT)}>{t('lookup.more')}</button>
        {/if}
      </nav>
      {/snippet}

      {#snippet content()}
      <article class="reader" data-lookup-reader>
        {#if current === null}
          <p class="none">{t('lookup.choose')}</p>
        {:else}
          <div class="bar">
            {#if current.kind === 'command' && current.copy}
              {@const command = current.copy}
              <button type="button" data-lookup-copy="command" data-hint={t('lookup.copy.command.hint')} onclick={() => void copy(command)}>{t('lookup.copy.command')}</button>
            {/if}
            {#if current.kind === 'doc'}
              <div class="mode" role="group" aria-label={t('lookup.view')} data-hint={t('lookup.view.hint')}>
                <button type="button" data-lookup-mode="rendered" aria-pressed={!plain} onclick={() => (plain = false)}>{t('lookup.view.rendered')}</button>
                <button type="button" data-lookup-mode="plain" aria-pressed={plain} onclick={() => (plain = true)}>{t('lookup.view.plain')}</button>
              </div>
            {/if}
            {#if current.kind === 'doc'}
              {@const text = current.text}
              <button type="button" data-lookup-copy="text" data-hint={t('lookup.copy.text.hint')} onclick={() => void copy(text)}>{t('lookup.copy.text')}</button>
            {/if}
            <span class="said" role="status" data-lookup-said>{said}</span>
          </div>
          {#if current.kind === 'command'}
            <pre class="code" translate="no" data-lookup-text={current.id}>{current.text}</pre>
          {:else if plain}
            <pre class="code" translate="no" data-lookup-text={current.id}>{current.text}</pre>
          {:else}
            <div class="text" data-lookup-text={current.id}>
              <Blocks {blocks} headingBase={3} />
            </div>
          {/if}
          {#if reference && current.source === 'commands'}
            <p class="note" data-lookup-pin>{t('lookup.pin', { commit: reference.commit.slice(0, 12) })}</p>
          {/if}
        {/if}
      </article>
      {/snippet}
    </ListContent>
  {/if}
</section>

<style>
  .lookup {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  h2,
  h3 {
    margin: 0;
  }
  h3.group {
    font-size: 0.9rem;
    color: var(--muted);
    margin-top: 0.6rem;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  button,
  input[type='search'] {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
  }
  button {
    cursor: pointer;
  }
  button[aria-pressed='true'] {
    border-color: var(--accent);
  }
  .folder {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.5rem;
  }
  .folder p {
    flex-basis: 100%;
  }
  .sources {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  button.entry {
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
  }
  button.entry:hover,
  button.entry[aria-current='true'] {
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
  .snippet {
    overflow-wrap: anywhere;
  }
  .reader {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.6rem;
    margin-bottom: 0.5rem;
  }
  .mode {
    display: flex;
    gap: 0.3rem;
  }
  .said {
    min-width: 6rem;
    color: var(--muted);
  }
  pre.code {
    margin: 0;
    padding: 0.6rem;
    overflow-x: auto;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
