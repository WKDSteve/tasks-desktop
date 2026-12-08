<script lang="ts">
  // One entry of a checklist (tab Lists): ticked or open, its title, tags and day; opened, its text (Markdown, with the
  // pictures of its folder), its tags, its attachments (the ways of a task's: a file, a picture, also pasted, a board, a
  // recording), the way to a task of an area, and the delete. What changes goes through `ops` on the version shown
  // (`if_match`); the rules (the tags, the text below the frontmatter, the move into a task) are the engine's.
  import { untrack } from 'svelte';
  import Blocks from 'appkit-ui/Blocks.svelte';
  import MarkdownToolbar from 'appkit-ui/MarkdownToolbar.svelte';
  import { MD_FORMATS, type MdFormat } from 'appkit-ui/markdownEdit';
  import { parseMarkdown } from 'appkit-ui/markdown';
  import { ApiError } from '../lib/api';
  import type { App } from '../lib/app.svelte';
  import { AssetImages } from '../lib/assetImages.svelte';
  import { kindOfFile } from '../lib/capture';
  import { pastedImage, pastedName, tagsOfInput } from '../lib/checklistApp';
  import { dayOf } from '../lib/checklistExport';
  import type { ChecklistEntry } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import { isAssetImage } from '../lib/images';
  import { isListsKey, listsText, type ListsKey } from '../lib/listsTexts';
  import { markHidden } from '../lib/text';
  import AssetImg from './AssetImg.svelte';
  import AttachBar from './AttachBar.svelte';

  let {
    app,
    entry,
    open,
    canWrite,
    ontoggle,
    movable = false,
    onstep,
    drop = null,
  }: {
    app: App;
    entry: ChecklistEntry;
    open: boolean;
    canWrite: boolean;
    ontoggle: () => void;
    /** The entry can be moved (the engine keeps an order, `entry_order`): a grip to drag it, its arrow keys a place. */
    movable?: boolean;
    /** A place up (-1) or down (+1), from the keys of the grip. */
    onstep?: (delta: -1 | 1) => void;
    /** A dragged entry would land right before or after this one: the line that shows where. */
    drop?: 'before' | 'after' | null;
  } = $props();
  /** The grip is held: only then the row can be dragged (a drag from the fields would take the selection of a text). */
  let grabbed = $state(false);
  // Let go anywhere (beside the grip, a right click, a cancelled touch): the row is not draggable any more.
  $effect(() => {
    if (!grabbed) return;
    const release = (): void => {
      grabbed = false;
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  });
  /** The buttons Up and Down beside the grip are shown: a click on the grip, for a pointer that does not drag (WCAG 2.5.7). */
  let stepping = $state(false);
  const t = (key: Key | ListsKey, params: Record<string, string | number> = {}) =>
    isListsKey(key) ? listsText(app.lang, key, params) : translate(app.lang, key, params);

  let title = $state('');
  let tags = $state('');
  let text = $state('');
  let area = $state('');
  let asking = $state(false);
  /** The text field, for the formatting buttons above it. */
  let textField = $state<HTMLTextAreaElement>();
  /** The words of the formatting buttons (appkit-ui/MarkdownToolbar), in the language of the page. */
  const mdLabels = $derived(
    Object.fromEntries([['toolbar', t('md.toolbar')], ...MD_FORMATS.map((f) => [f, t(`md.${f}` as ListsKey)])]) as Record<MdFormat | 'toolbar', string>,
  );
  // The fields take the entry as it is each time it is opened, and when it is written anew (another device, a write of
  // this page) while nothing was typed into them: what was typed is kept, and Save sends it on the new version.
  let typed = false;
  let wasOpen = false;
  $effect(() => {
    void entry.etag;
    const opening = open && !wasOpen;
    wasOpen = open;
    if (!open) return;
    untrack(() => {
      if (opening) typed = false;
      if (typed) return;
      title = entry.title;
      tags = entry.tags.join(' ');
      text = entry.text;
      asking = false;
    });
  });
  const touched = (): void => {
    typed = true;
  };
  const changed = $derived(
    title.trim() !== entry.title || tagsOfInput(tags).join(' ') !== entry.tags.join(' ') || text.trim() !== entry.text,
  );
  const areas = $derived(app.allAreaNames.toSorted());
  $effect(() => {
    if (area === '' && areas.length > 0) area = areas[0] ?? '';
  });
  // The areas of the other vaults of the hub (none in the web variant), read once when an entry is opened to be written.
  $effect(() => {
    if (open && canWrite) void app.loadPromoteTargets();
  });
  const others = $derived(app.promoteTargets?.vaults ?? []);
  const hereLabel = $derived(
    app.vaultList?.vaults.find((v) => v.name === app.vaultList?.active)?.label ?? t('entry.promote.here'),
  );
  /**
   * The vault and area of a choice of another vault: its value is `/<n>/<area>` (n: its place among the others). An
   * area of this vault never starts with `/` (an id is `<area>/<slug>`), so its value stays the name alone.
   */
  function across(value: string): { vault: string; area: string } | null {
    if (!value.startsWith('/')) return null;
    const [, n = '', ...rest] = value.split('/');
    const vault = others[Number(n)];
    return vault ? { vault: vault.name, area: rest.join('/') } : null;
  }

  // The pictures below `assets/` of an entry in its folder form, while it is open.
  let images = $state<AssetImages | null>(null);
  $effect(() => {
    const id = open && entry.folder ? entry.id : null;
    if (id === null) {
      images = null;
      return;
    }
    const store = new AssetImages((kind, of, file, held) => app.asset(kind, of, file, held), 'checklist', id, { recheckOnFront: true });
    images = store;
    return () => store.dispose();
  });
  $effect(() => {
    const store = images;
    const etag = entry.etag;
    const assets = entry.assets;
    untrack(() => store?.refresh(etag, assets));
  });
  const imageSource = $derived(images?.source(t('image.missing')));
  const blocks = $derived(open && entry.text !== '' ? parseMarkdown(entry.text, { assets: images !== null }) : []);
  const files = $derived(entry.assets ?? []);

  function toggleDone(): void {
    void app.write([{ op: 'entry_set', id: entry.id, done: !entry.done, if_match: entry.etag }]);
  }

  function save(event: SubmitEvent): void {
    event.preventDefault();
    if (!changed) return;
    typed = false;
    const next = tagsOfInput(tags);
    void app.write([
      {
        op: 'entry_set',
        id: entry.id,
        if_match: entry.etag,
        ...(title.trim() !== entry.title ? { title: title.trim() } : {}),
        ...(next.join(' ') !== entry.tags.join(' ') ? { tags: next } : {}),
        ...(text.trim() !== entry.text ? { body: text } : {}),
      },
    ]);
  }

  /** A picture pasted into the text: an attachment of the entry (the text stays as it is). */
  function pasteText(event: ClipboardEvent): void {
    const image = pastedImage(event.clipboardData);
    if (image === null || !canWrite) return;
    event.preventDefault();
    void app.attachFile(entry.id, new File([image], pastedName(image, new Date()), { type: image.type }), kindOfFile(image));
  }

  async function promote(): Promise<void> {
    if (area === '') return;
    const to = across(area);
    if (to === null) {
      await app.write([{ op: 'entry_promote', id: entry.id, area, if_match: entry.etag, lang: app.lang }], { undoable: false });
      return;
    }
    const came = await app.promoteAcross(entry.id, entry.etag, to.vault, to.area);
    if (came === null) return;
    if (came instanceof ApiError) {
      const text =
        came.status === 409
          ? t('write.conflict')
          : came.status === 400 || came.status === 422
            ? t('write.invalid', { message: came.message })
            : t('write.failed', { code: came.code });
      app.toast = { kind: 'error', text };
    } else if (came.done) {
      app.toast = { kind: 'ok', text: t('entry.promoted_across', { vault: came.vault, id: came.task, moved: came.moved }) };
    } else {
      const words = { vault: came.vault, id: came.task, step: came.step, message: came.message };
      const key = came.entryGone
        ? 'entry.promote.gone'
        : came.step === 'entry_delete'
          ? 'entry.promote.half'
          : 'entry.promote.partly';
      app.toast = { kind: 'error', text: t(key, words) };
    }
  }

  function remove(): void {
    // Without attachments the engine gives the way back (Undo on the toast); with them it does not: asked first.
    if (files.length > 0 && !asking) {
      asking = true;
      return;
    }
    asking = false;
    void app.write([{ op: 'entry_delete', id: entry.id, if_match: entry.etag }], { undoable: files.length === 0 });
  }
</script>

<li
  class="entry"
  class:done={entry.done !== undefined}
  class:drop-before={drop === 'before'}
  class:drop-after={drop === 'after'}
  data-entry={entry.id}
  draggable={movable && grabbed ? 'true' : undefined}
  ondragend={() => (grabbed = false)}
>
  <div class="row">
    {#if movable}
      <button
        type="button"
        class="grip"
        aria-label={t('entry.move', { title: markHidden(entry.title) })}
        data-hint={t('entry.move.hint')}
        aria-expanded={stepping}
        aria-keyshortcuts="ArrowUp ArrowDown"
        onpointerdown={() => (grabbed = true)}
        onclick={() => (stepping = !stepping)}
        onkeydown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          onstep?.(e.key === 'ArrowUp' ? -1 : 1);
        }}
        data-entry-grip><span aria-hidden="true">⠿</span></button
      >
      {#if stepping}
        <button type="button" class="step" onclick={() => onstep?.(-1)} data-entry-up>{t('entry.move.up')}</button>
        <button type="button" class="step" onclick={() => onstep?.(1)} data-entry-down>{t('entry.move.down')}</button>
      {/if}
    {/if}
    <input
      type="checkbox"
      checked={entry.done !== undefined}
      disabled={!canWrite}
      aria-label={t('lists.done', { title: markHidden(entry.title) })}
      data-hint={t('lists.done.hint')}
      onchange={toggleDone}
      data-entry-done
    />
    <button
      type="button"
      class="title"
      aria-expanded={open}
      aria-label={t('lists.open_entry', { title: markHidden(entry.title) })}
      onclick={ontoggle}
      data-entry-open>{markHidden(entry.title)}</button
    >
    {#each entry.tags as tag (tag)}<span class="tag" data-entry-tag={tag}>#{markHidden(tag)}</span>{/each}
    {#if files.length > 0}<span class="files" data-entry-files>📎 {t('lists.attachments', { n: files.length })}</span>{/if}
    <span class="day">{dayOf(entry.created)}{entry.done ? ` · ${t('entry.done_on', { day: entry.done })}` : ''}</span>
  </div>
  {#if open}
    <div class="detail" data-entry-detail>
      {#if blocks.length > 0}
        <div class="prose" data-entry-text><Blocks {blocks} headingBase={3} images={imageSource} /></div>
      {/if}
      <form class="edit" onsubmit={save}>
        <label class="field" data-hint={t('entry.title.hint')}>
          <span>{t('entry.title')}</span>
          <input bind:value={title} oninput={touched} maxlength="300" required spellcheck="true" disabled={!canWrite} data-entry-title />
        </label>
        <label class="field" data-hint={t('entry.tags.hint')}>
          <span>{t('entry.tags')}</span>
          <input bind:value={tags} oninput={touched} spellcheck="false" disabled={!canWrite} data-entry-tags />
        </label>
        <div class="field wide">
          <label for="entry-text-{entry.id}" data-hint={t('entry.text.hint')}>{t('entry.text')}</label>
          <MarkdownToolbar target={textField} labels={mdLabels} disabled={!canWrite} />
          <textarea
            id="entry-text-{entry.id}"
            bind:this={textField}
            data-hint={t('entry.text.hint')}
            bind:value={text}
            oninput={touched}
            rows="6"
            maxlength="20000"
            spellcheck="true"
            disabled={!canWrite}
            onpaste={pasteText}
            data-entry-body
          ></textarea>
        </div>
        <p class="actions">
          <button type="submit" disabled={!canWrite || !changed} data-entry-save>{t('entry.save')}</button>
          <button type="button" onclick={ontoggle}>{t('entry.close')}</button>
        </p>
      </form>

      <section class="files-of" aria-label={t('entry.files')}>
        <h3>{t('entry.files')}</h3>
        {#if files.length === 0}
          <p class="muted">{t('entry.no_files')}</p>
        {:else}
          <ul>
            {#each files as file (file)}
              <li data-entry-file={file}>
                {#if images && isAssetImage(file)}
                  <AssetImg {images} {file} alt={file} missing={t('image.missing')} size={96} />
                {/if}
                <code translate="no">{markHidden(file)}</code>
              </li>
            {/each}
          </ul>
        {/if}
        {#if canWrite}<AttachBar {app} id={entry.id} owner="checklist" />{/if}
      </section>

      {#if canWrite}
        <div class="actions" role="group" aria-label={t('entry.promote')}>
          <label class="field" data-hint={t('entry.promote.hint')}>
            <span>{t('entry.promote.area')}</span>
            <select bind:value={area} data-entry-area>
              {#if others.length === 0}
                {#each areas as a (a)}<option value={a}>{a}</option>{/each}
              {:else}
                <optgroup label={hereLabel} data-vault="">
                  {#each areas as a (a)}<option value={a}>{a}</option>{/each}
                </optgroup>
                {#each others as v, n (v.name)}
                  <optgroup
                    label={v.areas ? v.label : t('entry.promote.unreadable', { label: v.label })}
                    disabled={!v.areas}
                    data-vault={v.name}
                  >
                    {#each v.areas ?? [] as a (a)}<option value={`/${n}/${a}`}>{a}</option>{/each}
                  </optgroup>
                {/each}
              {/if}
            </select>
          </label>
          <button type="button" disabled={area === ''} onclick={() => void promote()} data-entry-promote>{t('entry.promote.go')}</button>
          {#if asking}
            <span role="alert">{t('entry.delete_ask', { title: markHidden(entry.title) })}</span>
            <button type="button" class="bad" onclick={remove} data-entry-delete-yes>{t('entry.delete_yes')}</button>
            <button type="button" onclick={() => (asking = false)}>{t('entry.delete_no')}</button>
          {:else}
            <button type="button" class="bad" onclick={remove} data-entry-delete>{t('entry.delete')}</button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</li>

<style>
  .entry {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
    background: var(--surface);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  .title {
    background: none;
    border: none;
    padding: 0;
    color: var(--text);
    font: inherit;
    text-align: start;
    cursor: pointer;
    flex: 1 1 12rem;
  }
  .done .title {
    text-decoration: line-through;
    color: var(--muted);
  }
  .tag,
  .files,
  .day {
    font-size: 0.8rem;
    color: var(--muted);
  }
  .tag {
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0 0.4rem;
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .edit {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: end;
  }
  .field {
    display: inline-flex;
    flex-direction: column;
    gap: 0.15rem;
    font-size: 0.85rem;
  }
  .grip {
    min-inline-size: 24px;
    min-block-size: 24px;
    padding: 0 0.2rem;
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: var(--muted);
    cursor: grab;
    touch-action: none;
  }
  .grip:hover,
  .grip:focus-visible {
    border-color: var(--line);
  }
  @media (pointer: coarse) {
    .grip {
      min-inline-size: 44px;
      min-block-size: 44px;
    }
  }
  .step {
    min-block-size: 24px;
    padding: 0 0.45rem;
    font-size: 0.85rem;
  }
  @media (pointer: coarse) {
    .step {
      min-block-size: 44px;
    }
  }
  .drop-before {
    box-shadow: inset 0 3px 0 var(--accent);
  }
  .drop-after {
    box-shadow: inset 0 -3px 0 var(--accent);
  }
  .field span,
  .field > label {
    color: var(--muted);
  }
  .wide {
    flex: 1 1 100%;
  }
  .wide textarea {
    width: 100%;
    font-family: var(--mono, monospace);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.4rem;
    margin: 0;
  }
  .files-of h3 {
    font-size: 0.9rem;
    margin: 0 0 0.3rem;
  }
  .files-of ul {
    list-style: none;
    margin: 0 0 0.4rem;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .files-of li {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: 0.8rem;
  }
  .muted {
    color: var(--muted);
    margin: 0 0 0.4rem;
  }
  .bad {
    border-color: var(--bad);
  }
</style>
