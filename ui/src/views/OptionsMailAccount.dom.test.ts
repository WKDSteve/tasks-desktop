// @vitest-environment jsdom
// Options, "Mail account", in a DOM: the account of the hub in the fields (never a password), a field that is not one
// said before anything is sent, the password sent to the hub once and gone from the field afterwards, an empty password
// field that keeps the one there is, deleting the password and removing the account, and the hub's refusal shown.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import { translate } from '../lib/i18n';
import type { MailAccount } from '../lib/mailAccount';
import OptionsMailAccount from './OptionsMailAccount.svelte';

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

const SET_UP: MailAccount = {
  account: { host: 'smtp.example.org', port: 465, security: 'tls', user: 'me', from: 'me@example.org' },
  passwordSet: true,
  keyring: 'ok',
  ready: true,
  maxPerHour: 60,
  lastFailure: null,
};

async function tab(doc: MailAccount | null): Promise<{ m: Made; root: HTMLElement; kept: () => boolean }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.mailAccountDoc = doc ?? { account: null, passwordSet: false, keyring: 'ok', ready: false, maxPerHour: 60, lastFailure: null };
  await m.app.start(null);
  await settle();
  m.app.options.open('mail_account');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(OptionsMailAccount, { target: root, props: { app: m.app } });
  await settle();
  // The way out of the options: held back while something entered is not saved.
  const kept = (): boolean => {
    m.app.options.go(null);
    const held = m.app.options.section !== null;
    m.app.options.asked = null;
    m.app.options.section = 'mail_account';
    return held;
  };
  return { m, root, kept };
}

const field = (root: HTMLElement, name: string) => root.querySelector<HTMLInputElement>(`[data-mail-field="${name}"]`)!;

function type(root: HTMLElement, name: string, value: string): void {
  const input = field(root, name);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function save(root: HTMLElement): Promise<void> {
  root.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
}

describe('the tab of the mail account', () => {
  it('shows the account of the hub and that a password is set, never one', async () => {
    const { root } = await tab(SET_UP);
    expect(field(root, 'host').value).toBe('smtp.example.org');
    expect(field(root, 'port').value).toBe('465');
    expect(root.querySelector<HTMLInputElement>('[data-mail-security="tls"]')!.checked).toBe(true);
    expect(field(root, 'password').value).toBe('');
    expect(field(root, 'password').type).toBe('password');
    expect(field(root, 'password').autocomplete).toBe('new-password');
    expect(root.querySelector<HTMLElement>('[data-mail-account-state]')!.dataset.mailAccountState).toBe('ready');
  });

  it('sets an account up: the settings, then the password once, and the field is empty again', async () => {
    const { m, root, kept } = await tab(null);
    expect(root.querySelector('[data-mail-remove]')).toBeNull();
    type(root, 'host', ' smtp.example.org ');
    type(root, 'user', 'me');
    type(root, 'from', 'me@example.org');
    type(root, 'password', 'secret 1');
    await save(root);
    expect(m.hub.mailAccountDoc?.account).toEqual({
      host: 'smtp.example.org',
      port: 587,
      security: 'starttls',
      user: 'me',
      from: 'me@example.org',
    });
    expect(m.hub.mailPasswords).toEqual(['secret 1']);
    expect(m.app.mailAccount?.ready).toBe(true);
    expect(field(root, 'password').value).toBe('');
    expect(kept()).toBe(false);
  });

  it('says a wrong field and a missing password before anything is sent', async () => {
    const { m, root, kept } = await tab(null);
    type(root, 'host', 'smtp.example.org:25');
    type(root, 'user', 'me');
    type(root, 'from', 'me@example.org');
    type(root, 'password', 'x');
    await save(root);
    expect(root.querySelector('[data-mail-account-problem]')?.textContent).toBe(translate(m.app.lang, 'mail_account.bad.host'));
    type(root, 'host', 'smtp.example.org');
    type(root, 'password', '');
    await save(root);
    expect(root.querySelector('[data-mail-account-problem]')?.textContent).toBe(translate(m.app.lang, 'mail_account.bad.password'));
    expect(m.hub.mailAccountDoc?.account).toBeNull();
    expect(m.hub.mailPasswords).toEqual([]);
    expect(kept()).toBe(true);
  });

  it('keeps the password there is when only the sender changes and the field stays empty', async () => {
    const { m, root } = await tab(SET_UP);
    type(root, 'from', 'other@example.org');
    await save(root);
    expect(m.hub.mailAccountDoc?.account?.from).toBe('other@example.org');
    expect(m.hub.mailPasswords).toEqual([]);
    expect(m.app.mailAccount?.passwordSet).toBe(true);
  });

  it('asks for the password again for another kind of TLS, server or user, and moves the port with the kind', async () => {
    const { m, root, kept } = await tab(SET_UP);
    root.querySelector<HTMLInputElement>('[data-mail-security="starttls"]')!.click();
    await settle();
    expect(field(root, 'port').value).toBe('587');
    await save(root);
    expect(root.querySelector('[data-mail-account-problem]')?.textContent).toBe(
      translate(m.app.lang, 'mail_account.bad.password_moved'),
    );
    expect(m.hub.mailAccountDoc?.account?.security).toBe('tls');
    expect(kept()).toBe(true);
    type(root, 'host', 'SMTP.example.org');
    root.querySelector<HTMLInputElement>('[data-mail-security="tls"]')!.click();
    await settle();
    type(root, 'user', 'someone-else');
    await save(root);
    expect(root.querySelector('[data-mail-account-problem]')?.textContent).toBe(
      translate(m.app.lang, 'mail_account.bad.password_moved'),
    );
    type(root, 'password', 'the-new-one');
    await save(root);
    expect(m.hub.mailAccountDoc?.account?.user).toBe('someone-else');
    expect(m.hub.mailPasswords).toEqual(['the-new-one']);
    expect(m.app.mailAccount?.passwordSet).toBe(true);
  });

  it('counts the user name in bytes of UTF-8, as the hub does', async () => {
    const { m, root } = await tab(null);
    type(root, 'host', 'smtp.example.org');
    type(root, 'user', 'ä'.repeat(129));
    type(root, 'from', 'me@example.org');
    type(root, 'password', 'x');
    await save(root);
    expect(root.querySelector('[data-mail-account-problem]')?.textContent).toBe(translate(m.app.lang, 'mail_account.bad.user'));
    expect(m.hub.mailAccountDoc?.account).toBeNull();
  });

  it('deletes the password, and removes the account', async () => {
    const { m, root, kept } = await tab(SET_UP);
    root.querySelector<HTMLButtonElement>('[data-mail-remove-password]')!.click();
    await settle();
    expect(m.hub.mailPasswords).toEqual([null]);
    expect(root.querySelector('[data-mail-remove-password]')).toBeNull();
    expect(root.querySelector<HTMLElement>('[data-mail-account-state]')!.dataset.mailAccountState).toBe('not-ready');
    root.querySelector<HTMLButtonElement>('[data-mail-remove]')!.click();
    await settle();
    expect(m.hub.mailAccountDoc?.account).toBeNull();
    expect(field(root, 'host').value).toBe('');
    expect(document.activeElement).toBe(field(root, 'host'));
    expect(kept()).toBe(false);
  });

  it('shows the last mail that failed, with its time and the line of the hub', async () => {
    const { root } = await tab({ ...SET_UP, lastFailure: { at: '2026-11-24T07:15:00Z', why: 'the mail server refused the login' } });
    const line = root.querySelector('[data-mail-account-last-failure]');
    expect(line?.textContent).toMatch(/the mail server refused the login/);
    expect(line?.textContent).toMatch(/2026|24/);
    const { root: quiet } = await tab(SET_UP);
    expect(quiet.querySelector('[data-mail-account-last-failure]')).toBeNull();
  });

  it('shows the refusal of the hub and keeps what was entered', async () => {
    const { root, kept } = await tab(SET_UP);
    type(root, 'host', 'fails.example.org');
    type(root, 'password', 'x');
    await save(root);
    expect(root.querySelector('[data-mail-account-failed]')?.textContent).toMatch(/host name/);
    expect(kept()).toBe(true);
  });
});
