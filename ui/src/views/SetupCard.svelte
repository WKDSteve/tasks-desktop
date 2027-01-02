<script lang="ts">
  import Info from 'appkit-ui/Info.svelte';
  // The first start in the page: the step for what the hub misses (the vault, Neovim) and the installation it offers.
  // Every choice is made in the dialog of the system that the hub shows on its machine; the page names no path.
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import FieldError from 'appkit-ui/FieldError.svelte';
  import GithubVault from './GithubVault.svelte';
  import { Incomplete, invalidAttrs } from '../lib/incomplete.svelte';

  // `only: 'install'`: the installation alone (the dialog of the Help menu of a hub that is set up).
  let { app, only }: { app: App; only?: 'install' } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const setup = $derived(app.setupState);
  const program = $derived(setup.info?.program ?? 'nvim');
  let newVault = $state(false);
  let area = $state('');
  let github = $state(false);
  // A new vault without the name of its first area says so at the field, with the focus there
  // (lib/incomplete.svelte.ts); the button is locked only while the hub is asked (`setup.busy`).
  const incomplete = new Incomplete<'area'>();
  const areaMissing = $derived(incomplete.missing('area', area));
  function createVault(root: Element | null): void {
    if (area.trim() === '') {
      void incomplete.show(root, 'area');
      return;
    }
    incomplete.reset();
    void setup.chooseVault(area.trim());
  }
  let autostart = $state(false);
  let shortcut = $state(true);
</script>

{#if setup.info}
  <div class="setup">
    {#if only === 'install'}
      <!-- the steps of what the hub misses are the card's, not the dialog's -->
    {:else if setup.vaultStep}
      <section aria-labelledby="setup-vault">
        <div class="dialog-head">
          <h2 id="setup-vault">{t('setup.page.vault_title')}</h2>
          <Info hint={t('hint.dialog.setup')} label={t('hint.about', { what: t('setup.page.vault_title') })} />
        </div>
        <p>{t('setup.page.vault_body')}</p>
        <div class="row">
          <button type="button" class="primary" disabled={setup.busy} onclick={() => void setup.chooseVault(null)}
            >{t('setup.page.vault_choose')}</button
          >
          <button type="button" disabled={setup.busy} data-hint={t('hint.form.setup.github')} onclick={() => (github = true)}
            >{t('setup.page.github')}</button
          >
          <label data-hint={t('hint.form.setup.vault_new')}><input type="checkbox" bind:checked={newVault} /> {t('setup.page.vault_new')}</label>
        </div>
        {#if newVault}
          <div class="row">
            <label data-hint={t('hint.form.vaults.area')}
              >{t('setup.page.vault_area')}
              <input id="setup-area" spellcheck="false" type="text" bind:value={area} maxlength="128" {...invalidAttrs(areaMissing, 'setup-area-error')} /></label
            >
            <button id="setup-vault-create" type="button" disabled={setup.busy} onclick={(e) => createVault(e.currentTarget.parentElement)}
              >{t('setup.page.vault_create')}</button
            >
            <FieldError id="setup-area-error" text={areaMissing ? t('form.area_required') : null} />
          </div>
        {/if}
        <GithubVault {app} open={github} onchosen={() => setup.githubChosen()} onclose={() => (github = false)} />
        {#if setup.info.example}
          <!-- The example the engine brings: copied into an empty folder of the person's choice, never opened where it lies. -->
          <div class="example" id="setup-example">
            <p>{t('setup.page.example_body', { areas: setup.info.example.areas.join(', '), files: setup.info.example.files })}</p>
            <button type="button" disabled={setup.busy} data-hint={t('hint.form.setup.example')} onclick={() => void setup.chooseExample()}
              >{t('setup.page.example_open')}</button
            >
          </div>
        {/if}
      </section>
    {:else if setup.nvimStep && setup.info.pickProgram}
      <section aria-labelledby="setup-nvim">
        <div class="dialog-head">
          <h2 id="setup-nvim">{t('setup.page.nvim_title')}</h2>
          <Info hint={t('hint.dialog.setup')} label={t('hint.about', { what: t('setup.page.nvim_title') })} />
        </div>
        <p>{t('setup.page.nvim_body', { program })}</p>
        <button type="button" class="primary" disabled={setup.busy} onclick={() => void setup.chooseNvim()}
          >{t('setup.page.nvim_choose', { program })}</button
        >
      </section>
    {/if}

    {#if setup.installing}
      <p role="status">{t('setup.page.installing')}</p>
    {:else if setup.installStep}
      <section aria-labelledby="setup-install">
        <div class="dialog-head">
          <h2 id="setup-install">{t('setup.page.install_title')}</h2>
          <Info hint={t('hint.dialog.setup')} label={t('hint.about', { what: t('setup.page.install_title') })} />
        </div>
        <p>{t(setup.info.install === 'replace' ? 'setup.page.replace_body' : 'setup.page.install_body')}</p>
        <label data-hint={t('hint.item.menu.autostart')}><input type="checkbox" bind:checked={autostart} /> {t('setup.page.install_autostart')}</label>
        <label data-hint={t('hint.form.setup.shortcut')}><input type="checkbox" bind:checked={shortcut} /> {t('setup.page.install_shortcut')}</label>
        <div class="row">
          <button type="button" disabled={setup.busy} onclick={() => void setup.install(autostart, shortcut)}
            >{t('setup.page.install')}</button
          >
          <button type="button" disabled={setup.busy} onclick={() => void setup.decline()}
            >{t('setup.page.install_decline')}</button
          >
        </div>
      </section>
    {/if}

    {#if setup.busy}
      <p role="status" class="muted">{t('setup.page.busy')}</p>
    {:else if setup.closed}
      <p role="status" class="muted">{t('setup.page.closed')}</p>
    {/if}
    {#if setup.refusal}
      <p role="alert">
        {t(setup.refusal.key)}
        {#if setup.refusal.detail}<span class="muted">({setup.refusal.detail})</span>{/if}
      </p>
    {/if}
  </div>
{/if}

<style>
  .setup {
    display: grid;
    gap: 1rem;
    margin-top: 1rem;
    text-align: start;
  }
  section {
    display: grid;
    gap: 0.5rem;
  }
  h2 {
    margin: 0;
    font-size: 1.05rem;
  }
  p {
    margin: 0;
  }
  .example {
    display: grid;
    gap: 0.5rem;
    justify-items: start;
    border-top: 1px solid var(--border);
    padding-top: 0.5rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
  /* What is missing stands on a line of its own below the field. */
  .row > :global(.field-error) {
    flex-basis: 100%;
  }
</style>
