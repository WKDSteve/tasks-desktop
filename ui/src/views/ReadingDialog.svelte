<script lang="ts">
  // Options, "Reading places": the folders whose PDFs a link of a learning point may open, and the viewer. No folder is
  // entered by default, so nothing opens. The hub checks a new folder and says why it does not take one. A viewer is
  // offered only where the machine has it; one that was chosen and is gone stays shown, so the choice is not lost.
  import Info from 'appkit-ui/Info.svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { VIEWERS, type Reading, type Viewer } from '../lib/reading';

  let { app, open, onclose }: { app: App; open: boolean; onclose: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  let rows = $state<Reading['folders']>([]);
  let viewer = $state<Viewer>('system');
  let draft = $state('');
  let problem = $state<string | null>(null);
  let failed = $state<string | null>(null);
  let saving = $state(false);

  const max = $derived(app.reading?.max ?? 16);
  const has = (name: Viewer): boolean => app.reading?.viewers.includes(name) ?? false;
  const offered = $derived(VIEWERS.filter((name) => has(name) || viewer === name));

  // the settings when the dialog opens (not again while it is open: a late read would throw the changes away)
  let shown = false;
  $effect(() => {
    if (open && !shown) {
      untrack(() => {
        rows = (app.reading?.folders ?? []).map((f) => ({ ...f }));
        viewer = app.reading?.viewer ?? 'system';
      });
      draft = '';
      problem = null;
      failed = null;
    }
    shown = open;
  });

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });

  function take(path: string): void {
    if (rows.length >= max) {
      problem = t('reading.max', { max });
      return;
    }
    if (!rows.some((r) => r.path === path)) rows = [...rows, { path, there: true }];
    draft = '';
    problem = null;
  }
  function add(): void {
    const path = draft.trim();
    if (path === '') problem = t('reading.empty');
    else take(path);
    input?.focus();
  }
  async function pick(): Promise<void> {
    const path = await app.vaultsState.pick();
    if (path !== null) take(path);
  }
  function remove(path: string): void {
    rows = rows.filter((r) => r.path !== path);
    input?.focus();
  }

  async function save(): Promise<void> {
    // a folder typed and not added goes with the list
    if (draft.trim() !== '') {
      add();
      if (problem !== null) return;
    }
    saving = true;
    failed = null;
    const why = await app.saveReading(
      rows.map((r) => r.path),
      viewer,
    );
    saving = false;
    if (why === null) onclose();
    else failed = why;
  }
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'reading', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="reading-title"
  data-reading
  onclose={() => {
    if (open) onclose();
  }}
>
  <div class="dialog-head">
    <h2 id="reading-title">{t('reading.title')}</h2>
    <Info hint={t('hint.dialog.reading')} label={t('hint.about', { what: t('reading.title') })} />
  </div>
  <p class="muted">{t('reading.intro')}</p>
  {#if rows.length === 0}
    <p class="muted" data-reading-none>{t('reading.none')}</p>
  {:else}
    <table>
      <thead>
        <tr><th scope="col">{t('reading.folder')}</th><th scope="col">{t('reading.action')}</th></tr>
      </thead>
      <tbody>
        {#each rows as row (row.path)}
          <tr data-reading-folder={row.path}>
            <td><code translate="no">{row.path}</code>{#if !row.there}<br /><span class="warn">{t('reading.gone')}</span>{/if}</td>
            <td>
              <button type="button" data-reading-remove aria-label={t('reading.remove_of', { folder: row.path })} onclick={() => remove(row.path)}
                >{t('reading.remove')}</button
              >
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  <form
    class="add"
    onsubmit={(event) => {
      event.preventDefault();
      add();
    }}
  >
    <label data-hint={t('reading.new.hint')}>
      <span>{t('reading.new')}</span>
      <input
        type="text"
        bind:this={input}
        bind:value={draft}
        spellcheck="false"
        autocomplete="off"
        translate="no"
        maxlength="1024"
        aria-invalid={problem !== null ? 'true' : undefined}
        aria-describedby={problem !== null ? 'reading-problem' : undefined}
        data-reading-new
      />
    </label>
    <button type="submit" data-reading-add>{t('reading.add')}</button>
    <button type="button" data-reading-pick onclick={() => void pick()}>{t('reading.pick')}</button>
  </form>
  {#if problem !== null}
    <p id="reading-problem" class="warn" role="alert" data-reading-problem>{problem}</p>
  {/if}
  <fieldset>
    <legend>{t('reading.viewer')}</legend>
    {#each offered as name (name)}
      <label class="choice" data-hint={t(`reading.viewer.${name}.hint` as Key)}>
        <input type="radio" name="reading-viewer" value={name} bind:group={viewer} />
        {t(`reading.viewer.${name}` as Key)}{#if !has(name)}&nbsp;({t('reading.viewer.gone')}){/if}
      </label>
    {/each}
  </fieldset>
  {#if failed !== null}
    <p class="warn" role="alert" data-reading-failed>{failed}</p>
  {/if}
  <div class="actions">
    <button type="button" data-reading-cancel onclick={onclose}>{t('reading.cancel')}</button>
    <button type="button" class="primary" data-reading-save disabled={saving} onclick={() => void save()}>{t('reading.save')}</button>
  </div>
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(36rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
  }
  .muted {
    color: var(--muted);
  }
  .warn {
    color: var(--warn);
  }
  table {
    border-collapse: collapse;
    width: 100%;
    margin: 0.5rem 0;
  }
  th,
  td {
    text-align: left;
    padding: 0.25rem 0.5rem 0.25rem 0;
    border-bottom: 1px solid var(--line);
  }
  th {
    color: var(--muted);
    font-weight: 600;
  }
  .add {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .add label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    flex: 1 1 12rem;
  }
  fieldset {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    margin: 0.75rem 0 0;
  }
  .choice {
    display: flex;
    gap: 0.4rem;
    align-items: baseline;
  }
  input[type='text'] {
    font: inherit;
    font-family: var(--mono);
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
  }
  code {
    overflow-wrap: anywhere;
  }
  .actions {
    justify-content: end;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 1rem;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
  .primary {
    border-color: var(--accent);
  }
</style>
