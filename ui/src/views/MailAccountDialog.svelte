<script lang="ts">
  // Options, "Mail account": the SMTP server the hub sends the reminders through. Host, port, the kind of TLS (there is
  // no plain kind), the user name and the sender go into the hub's settings; the password goes only to the hub, which
  // keeps it in the keyring of its system. It is never shown again: the dialog says whether one is set, and an empty
  // password field keeps the one there is. The hub checks every field again and says why when it does not take one.
  import Info from 'appkit-ui/Info.svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { DEFAULT_PORT, problemOf, sameLogin, type AccountSettings, type Security } from '../lib/mailAccount';

  let { app, open, onclose }: { app: App; open: boolean; onclose: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let host = $state('');
  let port = $state(String(DEFAULT_PORT.starttls));
  let security = $state<Security>('starttls');
  let user = $state('');
  let from = $state('');
  let password = $state('');
  let reveal = $state(false);
  let problem = $state<string | null>(null);
  let failed = $state<string | null>(null);
  let busy = $state(false);

  const current = $derived(app.mailAccount);
  const noKeyring = $derived(current?.keyring === 'not_supported');

  // the account of the hub when the dialog opens (not again while it is open: a late read would throw the changes away)
  let shown = false;
  $effect(() => {
    if (open && !shown) {
      void untrack(async () => {
        await app.readMailAccount();
        const a = app.mailAccount?.account;
        host = a?.host ?? '';
        security = a?.security ?? 'starttls';
        port = String(a?.port ?? DEFAULT_PORT[security]);
        user = a?.user ?? '';
        from = a?.from ?? '';
      });
      password = '';
      reveal = false;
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

  /** The instant of a failure in the person's words, or as the hub wrote it when it is none. */
  function failedAt(at: string): string {
    const when = new Date(at);
    return Number.isNaN(when.getTime()) ? at : when.toLocaleString(app.lang, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function chooseSecurity(next: Security): void {
    // the usual port of the other kind, unless a port of one's own was given
    if (port === String(DEFAULT_PORT[security])) port = String(DEFAULT_PORT[next]);
    security = next;
  }

  async function save(): Promise<void> {
    const settings: AccountSettings = { host: host.trim(), port: Number(port), security, user, from: from.trim() };
    const wrong = problemOf(settings);
    if (wrong !== null) {
      problem = t(`mail_account.bad.${wrong}` as Key);
      return;
    }
    // a new server or user: the hub deletes the password it has, so this one is needed now
    const moved = current?.account != null && !sameLogin(current.account, settings);
    if (password === '' && !noKeyring && (moved || !(current?.passwordSet ?? false))) {
      problem = t(moved && (current?.passwordSet ?? false) ? 'mail_account.bad.password_moved' : 'mail_account.bad.password');
      return;
    }
    problem = null;
    busy = true;
    failed = null;
    const why = await app.saveMailAccount(settings, password);
    busy = false;
    // the password leaves the page's memory at once, whatever the hub said
    password = '';
    if (why === null) onclose();
    else failed = why;
  }

  async function remove(what: 'password' | 'account'): Promise<void> {
    busy = true;
    failed = null;
    const why = await app.removeMailAccount(what);
    busy = false;
    if (why !== null) failed = why;
    else if (what === 'account') onclose();
  }
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'mail-account', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="mail-account-title"
  data-mail-account
  onclose={() => {
    password = '';
    if (open) onclose();
  }}
>
  <div class="dialog-head">
    <h2 id="mail-account-title">{t('mail_account.title')}</h2>
    <Info hint={t('hint.dialog.mail_account')} label={t('hint.about', { what: t('mail_account.title') })} />
  </div>
  <p class="muted">{t('mail_account.intro', { n: current?.maxPerHour ?? 60 })}</p>
  {#if current?.lastFailure}
    <p class="warn" data-mail-account-last-failure>
      {t('mail_account.last_failure', { at: failedAt(current.lastFailure.at), why: current.lastFailure.why })}
    </p>
  {/if}
  <p data-mail-account-state={current?.ready ? 'ready' : 'not-ready'} role="status">
    {#if noKeyring}
      {t('mail_account.state.no_keyring')}
    {:else if current?.keyring === 'no_access'}
      {t('mail_account.state.no_access')}
    {:else if current?.ready}
      {t('mail_account.state.ready')}
    {:else if current?.account}
      {t('mail_account.state.no_password')}
    {:else}
      {t('mail_account.state.none')}
    {/if}
  </p>
  <form
    onsubmit={(event) => {
      event.preventDefault();
      void save();
    }}
    aria-describedby={problem !== null ? 'mail-account-problem' : undefined}
  >
    <label data-hint={t('hint.form.mail_account.host')}>
      <span>{t('mail_account.host')}</span>
      <input bind:value={host} data-mail-field="host" spellcheck="false" autocomplete="off" translate="no" maxlength="253" />
    </label>
    <fieldset data-hint={t('hint.form.mail_account.security')}>
      <legend>{t('mail_account.security')}</legend>
      {#each ['starttls', 'tls'] as const as kind (kind)}
        <label class="choice">
          <input
            type="radio"
            name="mail-security"
            value={kind}
            checked={security === kind}
            data-mail-security={kind}
            onchange={() => chooseSecurity(kind)}
          />
          <span>{t(`mail_account.security.${kind}`)}</span>
        </label>
      {/each}
    </fieldset>
    <label data-hint={t('hint.form.mail_account.port')}>
      <span>{t('mail_account.port')}</span>
      <input bind:value={port} data-mail-field="port" inputmode="numeric" spellcheck="false" autocomplete="off" maxlength="5" />
    </label>
    <label data-hint={t('hint.form.mail_account.user')}>
      <span>{t('mail_account.user')}</span>
      <input bind:value={user} data-mail-field="user" spellcheck="false" autocomplete="off" translate="no" maxlength="256" />
    </label>
    <label data-hint={t('hint.form.mail_account.from')}>
      <span>{t('mail_account.from')}</span>
      <input bind:value={from} data-mail-field="from" type="email" spellcheck="false" autocomplete="off" translate="no" maxlength="254" />
    </label>
    <label data-hint={t('hint.form.mail_account.password')}>
      <span>{t('mail_account.password')}</span>
      <span class="secret">
        <input
          bind:value={password}
          data-mail-field="password"
          type={reveal ? 'text' : 'password'}
          autocomplete="new-password"
          spellcheck="false"
          maxlength="1024"
          disabled={noKeyring}
          aria-describedby="mail-account-password-note"
        />
        <button type="button" aria-pressed={reveal} data-mail-reveal disabled={noKeyring} onclick={() => (reveal = !reveal)}
          >{t('mail_account.reveal')}</button
        >
      </span>
    </label>
    <p id="mail-account-password-note" class="muted">
      {current?.passwordSet ? t('mail_account.password.set') : t('mail_account.password.unset')}
    </p>
    {#if problem !== null}
      <p id="mail-account-problem" class="warn" role="alert" data-mail-account-problem>{problem}</p>
    {/if}
    {#if failed !== null}
      <p class="warn" role="alert" data-mail-account-failed>{failed}</p>
    {/if}
    <div class="actions">
      {#if current?.passwordSet}
        <button type="button" data-mail-remove-password disabled={busy} onclick={() => void remove('password')}
          >{t('mail_account.remove_password')}</button
        >
      {/if}
      {#if current?.account}
        <button type="button" data-mail-remove disabled={busy} onclick={() => void remove('account')}
          >{t('mail_account.remove')}</button
        >
      {/if}
      <span class="spacer"></span>
      <button type="button" data-mail-account-cancel onclick={onclose}>{t('mail_account.cancel')}</button>
      <button type="submit" class="primary" data-mail-account-save disabled={busy}>{t('mail_account.save')}</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(32rem, calc(100vw - 2rem));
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
  form {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  fieldset {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    padding: 0.4rem 0.6rem;
  }
  .choice {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  .secret {
    display: flex;
    gap: 0.5rem;
  }
  .secret input {
    flex: 1;
  }
  input:not([type='radio']) {
    font: inherit;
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
    margin-top: 0.5rem;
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
