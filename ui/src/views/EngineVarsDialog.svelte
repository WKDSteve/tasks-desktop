<script lang="ts">
  // Options, "Engine variables": the variables of the hub's machine the engine gets besides the fixed ones (`engine_vars`
  // of the hub's settings, by default RULES_VAULT). The page sees names and whether each is set there, never a value. A
  // list is changed here and saved as a whole; the hub checks it again and starts the engine anew with it, and says why
  // when it does not take it. Only a hub that starts the engine itself offers this (not the web variant, not the phone).
  import Info from 'appkit-ui/Info.svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { refusalOf, type EngineVar } from '../lib/engineVars';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';

  let { app, open, onclose }: { app: App; open: boolean; onclose: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let rows = $state<EngineVar[]>([]);
  let draft = $state('');
  let problem = $state<string | null>(null);
  let failed = $state<string | null>(null);
  let saving = $state(false);
  let input: HTMLInputElement | undefined = $state();

  const max = $derived(app.engineVars?.max ?? 32);
  const defaults = $derived(app.engineVars?.defaults ?? []);

  // the list of the hub when the dialog opens (not again while it is open: a late read would throw the changes away)
  let shown = false;
  $effect(() => {
    if (open && !shown) {
      rows = untrack(() => (app.engineVars?.vars ?? []).map((v) => ({ ...v })));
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

  function add(): void {
    const name = draft.trim();
    const why = refusalOf(
      name,
      rows.map((r) => r.name),
      max,
    );
    if (why !== null) {
      problem = why === 'max' ? t('engine_vars.max', { max }) : t(`engine_vars.${why}` as Key);
      input?.focus();
      return;
    }
    rows = [...rows, { name, set: null }];
    draft = '';
    problem = null;
    input?.focus();
  }

  function remove(name: string): void {
    rows = rows.filter((r) => r.name !== name);
    input?.focus();
  }

  function toDefaults(): void {
    rows = defaults.map((name) => ({ name, set: rows.find((r) => r.name === name)?.set ?? null }));
    problem = null;
  }

  async function save(): Promise<void> {
    // a name typed and not added goes with the list (or says why not, and nothing is saved)
    if (draft.trim() !== '') {
      add();
      if (problem !== null) return;
    }
    saving = true;
    failed = null;
    const why = await app.saveEngineVars(rows.map((r) => r.name));
    saving = false;
    if (why === null) onclose();
    else failed = why;
  }
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'engine-vars', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="engine-vars-title"
  data-engine-vars
  onclose={() => {
    if (open) onclose();
  }}
>
  <div class="dialog-head">
    <h2 id="engine-vars-title">{t('engine_vars.title')}</h2>
    <Info hint={t('hint.dialog.engine_vars')} label={t('hint.about', { what: t('engine_vars.title') })} />
  </div>
  <p class="muted">{t('engine_vars.intro')}</p>
  {#if rows.length === 0}
    <p class="muted" data-engine-vars-none>{t('engine_vars.none')}</p>
  {:else}
    <table>
      <thead>
        <tr><th scope="col">{t('engine_vars.name')}</th><th scope="col">{t('engine_vars.state')}</th><th scope="col">{t('engine_vars.action')}</th></tr>
      </thead>
      <tbody>
        {#each rows as row (row.name)}
          <tr data-engine-var={row.name}>
            <td><code translate="no">{row.name}</code></td>
            <td data-engine-var-state={row.set === null ? 'unknown' : row.set ? 'set' : 'unset'}>
              {row.set === null ? t('engine_vars.unknown') : row.set ? t('engine_vars.set') : t('engine_vars.unset')}
            </td>
            <td>
              <button type="button" data-engine-var-remove onclick={() => remove(row.name)}
                >{t('engine_vars.remove', { name: row.name })}</button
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
    <label data-hint={t('engine_vars.new.hint')}>
      <span>{t('engine_vars.new')}</span>
      <input
        bind:this={input}
        bind:value={draft}
        spellcheck="false"
        autocomplete="off"
        translate="no"
        maxlength="64"
        aria-invalid={problem !== null ? 'true' : undefined}
        aria-describedby={problem !== null ? 'engine-vars-problem' : undefined}
        data-engine-vars-new
      />
    </label>
    <button type="submit" data-engine-vars-add>{t('engine_vars.add')}</button>
  </form>
  {#if problem !== null}
    <p id="engine-vars-problem" class="warn" role="alert" data-engine-vars-problem>{problem}</p>
  {/if}
  {#if failed !== null}
    <p class="warn" role="alert" data-engine-vars-failed>{failed}</p>
  {/if}
  {#if saving}
    <p class="muted" role="status">{t('engine_vars.saving')}</p>
  {/if}
  <div class="actions">
    <button type="button" data-engine-vars-defaults onclick={toDefaults}
      >{t('engine_vars.defaults', { names: defaults.join(', ') || '-' })}</button
    >
    <span class="spacer"></span>
    <button type="button" data-engine-vars-cancel onclick={onclose}>{t('engine_vars.cancel')}</button>
    <button type="button" class="primary" data-engine-vars-save disabled={saving} onclick={() => void save()}
      >{t('engine_vars.save')}</button
    >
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
  input {
    font: inherit;
    font-family: var(--mono);
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 1rem;
  }
  .spacer {
    flex: 1;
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
