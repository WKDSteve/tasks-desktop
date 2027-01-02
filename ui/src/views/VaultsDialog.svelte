<script lang="ts">
  import FieldError from 'appkit-ui/FieldError.svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { floating } from '../lib/floating';
  // The vaults the hub can read: which one is read now, choose another, forget one, add a folder. The hub reads one
  // vault at a time; choosing another loads the page again. Adding a folder is the person's decision, so the dialog
  // says what it means before the button, and the request says it was confirmed.
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { focusFirstInvalid } from 'appkit-ui/formErrors';
  import { invalidAttrs } from '../lib/incomplete.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';
  import Info from 'appkit-ui/Info.svelte';
  import GithubVault from './GithubVault.svelte';
  import Toast from './Toast.svelte';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) =>
    translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let name = $state('');
  let path = $state('');
  let create = $state(false);
  let area = $state('');
  const list = $derived(app.vaultList);

  $effect(() => {
    if (!dialog) return;
    if (app.managingVaults && !dialog.open) dialog.showModal();
    if (!app.managingVaults && dialog.open) dialog.close();
  });

  /** A repository of GitHub fills the form like a folder of the dialog; its name is proposed, never written over one. */
  let github = $state(false);
  function fromGithub(folder: string | null): void {
    if (folder === null) return;
    path = folder;
    create = false;
    if (name.trim() === '') name = (folder.split(/[\\/]/).pop() ?? '').slice(0, 40);
  }

  /** The dialog of the system fills the field; a closed dialog leaves what is typed there. */
  async function pick(): Promise<void> {
    const chosen = await app.pickVaultFolder();
    if (chosen !== null) path = chosen;
  }

  // Sent without what it needs, the form says so at the field and puts the focus on the first one (lib/formErrors.ts);
  // the button is locked only while a request is on its way (`vaultBusy`).
  let tried = $state(false);
  let addEl: HTMLElement | undefined = $state();
  const nameMissing = $derived(tried && name.trim() === '');
  const pathMissing = $derived(tried && path.trim() === '');
  const areaMissing = $derived(tried && create && area.trim() === '');
  const attrs = invalidAttrs;

  // Changing the folder of one vault (it moved): the row shows a field of its own under it.
  let moving = $state<string | null>(null);
  let movePath = $state('');
  let moveTried = $state(false);
  let moveEl: HTMLElement | undefined = $state();
  const moveMissing = $derived(moveTried && movePath.trim() === '');

  async function startMove(vaultName: string): Promise<void> {
    moving = vaultName;
    movePath = '';
    moveTried = false;
    await tick();
    moveEl?.querySelector<HTMLInputElement>('input')?.focus();
  }

  async function pickMove(): Promise<void> {
    const chosen = await app.pickVaultFolder();
    if (chosen !== null) movePath = chosen;
  }

  async function move(vaultName: string): Promise<void> {
    if (movePath.trim() === '') {
      moveTried = true;
      await tick();
      focusFirstInvalid(moveEl);
      return;
    }
    if (await app.moveVault(vaultName, movePath)) moving = null;
  }

  async function add(): Promise<void> {
    if (name.trim() === '' || path.trim() === '' || (create && area.trim() === '')) {
      tried = true;
      await tick();
      focusFirstInvalid(addEl);
      return;
    }
    const done = create ? await app.createVault(name, path, area) : await app.addVault(name, path);
    if (done) {
      tried = false;
      name = '';
      path = '';
      area = '';
      create = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'vaults', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="vaults-title"
  onclose={() => {
    if (app.managingVaults) app.closeVaults();
  }}
>
  <div class="title-row">
    <h2 id="vaults-title">{t('vaults.title')}</h2>
    <Info hint={t('hint.vaults.active')} label={t('hint.about', { what: t('vaults.active') })} />
  </div>
  <p class="muted">{t('vaults.intro')}</p>
  {#if list}
    <ul class="vaults">
      {#each list.vaults as vault (vault.name)}
        <li>
          <span class="what"><strong>{vault.name}</strong> <span class="muted">{vault.label}</span></span>
          {#if vault.name === list.active}
            <span class="tag soft" data-hint={t('hint.vaults.active')}>{t('vaults.active')}</span>
            {#if app.marker?.present && app.marker.layoutVersion !== null}
              <span class="tag soft" data-hint={t('hint.vaults.marker')}>{t('marker.badge', { n: app.marker.layoutVersion })}</span>
            {/if}
          {:else}
            <button
              type="button"
              disabled={app.vaultBusy}
              aria-label={`${t('vaults.choose')}: ${vault.name}`}
              onclick={() => void app.selectVault(vault.name)}>{t('vaults.choose')}</button
            >
            {#if !vault.main}
              <button
                type="button"
                disabled={app.vaultBusy}
                aria-label={`${t('vaults.remove')}: ${vault.name}`}
                onclick={() => void app.removeVault(vault.name)}>{t('vaults.remove')}</button
              >
            {/if}
          {/if}
          {#if moving !== vault.name && app.onMachine('folders')}
            <button
              type="button"
              disabled={app.vaultBusy}
              data-hint={t('hint.vaults.move')}
              aria-label={`${t('vaults.move')}: ${vault.name}`}
              onclick={() => void startMove(vault.name)}>{t('vaults.move')}</button
            >
          {/if}
        </li>
        {#if moving === vault.name}
          <li class="move">
            <div class="move-form" role="group" aria-label={t('vaults.move_title', { name: vault.name })} bind:this={moveEl}>
              <label data-hint={t('hint.form.vaults.path')}>
                <span>{t('vaults.move_title', { name: vault.name })}</span>
                <span class="path-row">
                  <input
                    spellcheck="false"
                    type="text"
                    bind:value={movePath}
                    maxlength="1024"
                    disabled={app.vaultBusy}
                    {...attrs(moveMissing, 'vaults-move-error')}
                  />
                  <button type="button" class="pick" data-hint={t('hint.vaults.pick')} disabled={app.vaultBusy} onclick={() => void pickMove()}
                    >{t('vaults.pick')}</button
                  >
                </span>
              </label>
              <FieldError id="vaults-move-error" text={moveMissing ? t('form.folder_required') : null} />
              <p class="warn">{t('vaults.move_note')}</p>
              <span class="move-actions">
                <button type="button" onclick={() => (moving = null)}>{t('vaults.move_cancel')}</button>
                <button type="button" class="primary" disabled={app.vaultBusy} onclick={() => void move(vault.name)}
                  >{t('vaults.move_button')}</button
                >
              </span>
            </div>
          </li>
        {/if}
      {/each}
    </ul>
  {/if}

  {#if list && list.vaults.length > 1}
    <div class="check-all">
      <button type="button" disabled={app.checkAll?.state === 'running'} onclick={() => void app.runCheckAll()}
        >{t('vaults.check_all')}</button
      >
      {#if app.checkAll && app.checkAll.vaults.length > 0}
        <ul class="plain" aria-label={t('vaults.check_all')}>
          {#each app.checkAll.vaults as vault (vault.name)}
            <li data-vault={vault.name}>
              <strong>{vault.name}</strong>:
              {#if vault.state === 'done'}
                {t('vaults.check_counts', { errors: vault.errors ?? 0, warnings: vault.warnings ?? 0, tasks: vault.tasks ?? 0 })}
                {#if vault.findings && vault.findings.length > 0}
                  <ul>
                    {#each vault.findings as finding, i (i)}
                      <li>{markHidden(finding.message ?? '')}{#if finding.id} <code translate="no">{markHidden(finding.id)}</code>{/if}</li>
                    {/each}
                  </ul>
                  {#if (vault.total ?? 0) > vault.findings.length}
                    <small class="muted">{t('vaults.check_more', { n: (vault.total ?? 0) - vault.findings.length })}</small>
                  {/if}
                {/if}
              {:else if vault.state === 'failed'}
                <span role="alert">{markHidden(vault.message ?? '')}</span>
              {:else}
                <span class="muted">{t(vault.state === 'running' ? 'vaults.check_running' : 'vaults.check_waiting')}</span>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

  {#if app.onMachine('folders')}
    <h3>{t('vaults.add_title')}</h3>
    <div class="add" role="group" aria-label={t('vaults.add_title')} bind:this={addEl}>
      <label data-hint={t('hint.form.vaults.name')}>
        <span>{t('vaults.name')} <small>({t('vaults.name_hint')})</small></span>
        <input spellcheck="true" type="text" bind:value={name} maxlength="40" disabled={app.vaultBusy} {...attrs(nameMissing, 'vaults-name-error')} />
      </label>
      <FieldError id="vaults-name-error" text={nameMissing ? t('form.name_required') : null} />
      <label data-hint={t('hint.form.vaults.path')}>
        <span>{t('vaults.path')} <small>({t('vaults.path_hint')})</small></span>
        <span class="path-row">
          <input spellcheck="false" type="text" bind:value={path} maxlength="1024" disabled={app.vaultBusy} {...attrs(pathMissing, 'vaults-path-error')} />
          <button
            type="button"
            class="pick"
            data-hint={t('hint.vaults.pick')}
            disabled={app.vaultBusy}
            onclick={() => void pick()}>{t('vaults.pick')}</button
          >
          <button type="button" class="pick" data-hint={t('hint.form.setup.github')} disabled={app.vaultBusy} onclick={() => (github = true)}
            >{t('setup.page.github')}</button
          >
        </span>
      </label>
      <FieldError id="vaults-path-error" text={pathMissing ? t('form.folder_required') : null} />
      <label class="check" data-hint={t('hint.form.vaults.create')}>
        <input type="checkbox" bind:checked={create} disabled={app.vaultBusy} />
        <span>{t('vaults.create')} <small>({t('vaults.create_hint')})</small></span>
      </label>
      {#if create}
        <label data-hint={t('hint.form.vaults.area')}>
          <span>{t('vaults.area')} <small>({t('vaults.name_hint')})</small></span>
          <input spellcheck="false" type="text" bind:value={area} maxlength="128" disabled={app.vaultBusy} {...attrs(areaMissing, 'vaults-area-error')} />
        </label>
        <FieldError id="vaults-area-error" text={areaMissing ? t('form.area_required') : null} />
      {/if}
      <p class="warn">{t('vaults.warn')}</p>
    </div>
  {/if}
  <div class="actions">
    <button type="button" onclick={() => app.closeVaults()}>{t('vaults.close')}</button>
    {#if app.onMachine('folders')}
      <button
        type="button"
        class="primary"
        disabled={app.vaultBusy}
        onclick={() => void add()}>{create ? t('vaults.create_button') : t('vaults.add')}</button
      >
    {/if}
  </div>
  <!-- The dialog is modal: what a step here says (added, moved, the hub's refusal) stands inside it (App draws the toast
       otherwise). -->
  <Toast {app} />
</dialog>
<!-- Beside the dialog, not in it: a modal of its own over it. -->
<GithubVault {app} open={github} onchosen={fromGithub} onclose={() => (github = false)} />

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
  .title-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
  }
  h3 {
    margin: 1rem 0 0.4rem;
    font-size: 0.95rem;
  }
  .muted {
    color: var(--muted);
  }
  .path-row {
    display: flex;
    gap: 0.4rem;
    align-items: stretch;
  }
  .path-row input {
    flex: 1;
    min-width: 0;
  }
  .pick {
    flex: none;
  }
  .vaults {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.4rem;
  }
  .vaults li {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .what {
    flex: 1 1 auto;
    overflow-wrap: anywhere;
  }
  .move-form {
    flex: 1;
    display: grid;
    gap: 0.4rem;
    padding: 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .move label {
    display: grid;
    gap: 0.15rem;
    font-size: 0.8rem;
    color: var(--muted);
  }
  .move-actions {
    display: flex;
    gap: 0.5rem;
    justify-content: flex-end;
  }
  .add {
    display: grid;
    gap: 0.5rem;
  }
  .add label {
    display: grid;
    gap: 0.15rem;
    font-size: 0.8rem;
    color: var(--muted);
  }
  .add label.check {
    display: flex;
    gap: 0.4rem;
    align-items: flex-start;
  }
  .add label.check input {
    padding: 0;
    margin-top: 0.15rem;
  }
  .warn {
    margin: 0;
    color: var(--warn);
    font-size: 0.85rem;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 1rem;
  }
  button,
  input {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font-size: 1rem;
  }
  button {
    cursor: pointer;
  }
  .primary {
    border-color: var(--accent);
  }
  :disabled {
    opacity: 0.6;
    cursor: default;
  }
</style>
