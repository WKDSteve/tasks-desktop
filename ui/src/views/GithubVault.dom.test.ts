// @vitest-environment jsdom
// The button "GitHub" at the two places where a vault is chosen: nothing is asked before the click, the first start reads
// the page again after a choice, and the dialog Vaults gets the folder and a name in its form without adding anything.
import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import type { App } from '../lib/app.svelte';
import { translate } from '../lib/i18n';
import SetupCard from './SetupCard.svelte';
import VaultsDialog from './VaultsDialog.svelte';

beforeAll(() => {
  // jsdom draws no modal: open and close are all the views need of it.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

let end: (() => void) | null = null;
afterEach(() => {
  end?.();
  end = null;
});

function show(view: Component<{ app: App }>, app: App): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  const shown = mount(view, { target, props: { app } });
  flushSync();
  end = () => {
    void unmount(shown);
    target.remove();
    app.stop();
  };
  return target;
}

async function settled(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await tick();
  flushSync();
}

const button = (root: ParentNode, text: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error(`no button ${text}`);
  return found;
};

/** Open the picker and take the only repository of the list. */
async function takeTheRepository(root: HTMLElement): Promise<void> {
  button(root, 'GitHub …').click();
  await settled();
  const row = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('me/notes'));
  expect(row).toBeDefined();
  row!.click();
  await settled();
}

async function firstStart() {
  const made = make({ token: 'tok' });
  made.hub.setupInfo = { problem: 'no_vault', install: 'installed', pickProgram: true, program: 'nvim.exe' };
  await made.app.setupState.load();
  return made;
}

describe('a vault from GitHub', () => {
  it('first start: GitHub is asked only after the click, and the page loads again once the hub has the vault', async () => {
    const made = await firstStart();
    let reloads = 0;
    made.app.setupState['host'].reload = () => (reloads += 1);
    const root = show(SetupCard, made.app);
    await settled();
    expect(made.hub.githubCalls).toEqual([]);
    await takeTheRepository(root);
    expect(made.hub.githubCalls).toEqual([
      ['github_account', {}],
      ['github_choose', { repo: 'me/notes', step: 'choose' }],
      ['github_job', { job: 'j1' }],
    ]);
    expect(reloads).toBe(1);
  });

  it('first start: while nobody is signed in, a click lets the hub sign in, shows the code and then the list', async () => {
    const made = await firstStart();
    const { hub } = made;
    const account = hub.githubAnswers['github_account'];
    hub.githubAnswers['github_account'] = { problem: 'signed_out' };
    hub.githubAnswers['github_sign_in'] = { job: 's1', code: '1A2B-3C4D' };
    const asked = hub.github;
    let finish: (answer: object) => void = () => {};
    hub.github = async (route, body) => {
      const answer = await asked(route, body);
      if ((body as { step?: string }).step !== 'wait') return answer;
      return new Promise((resolve) => (finish = resolve));
    };
    const root = show(SetupCard, made.app);
    button(root, 'GitHub …').click();
    await settled();
    expect(hub.githubCalls).toEqual([['github_account', {}]]);

    button(root, translate('de', 'kit.github.sign_in')).click();
    await settled();
    expect(root.textContent).toContain('1A2B-3C4D');
    expect(root.querySelector<HTMLAnchorElement>('a[href="https://github.com/login/device"]')?.target).toBe('_blank');

    hub.githubAnswers['github_account'] = account;
    finish({ state: 'done' });
    await settled();
    expect(root.textContent).toContain('me/notes');
    expect(hub.githubCalls.map(([route, body]) => [route, (body as { step?: string }).step])).toEqual([
      ['github_account', undefined],
      ['github_sign_in', 'start'],
      ['github_sign_in', 'wait'],
      ['github_account', undefined],
    ]);
  });

  it('first start: a repository that is no vault is said in words, and the page stays', async () => {
    const made = await firstStart();
    made.hub.githubAnswers['github_job'] = { state: 'failed', problem: 'refused', reason: 'no_vault' };
    let reloads = 0;
    made.app.setupState['host'].reload = () => (reloads += 1);
    const root = show(SetupCard, made.app);
    await takeTheRepository(root);
    expect(root.textContent).toContain(translate('de', 'setup.page.github_no_vault'));
    expect(reloads).toBe(0);
  });

  it('the dialog Vaults: the folder and its name stand in the form, a name that is there stays, nothing is added', async () => {
    const made = make({ token: 'tok' });
    made.hub.githubAnswers['github_job'] = { state: 'done', path: 'C:\\repos\\notes' };
    made.app.vaultsState.list = { active: 'main', vaults: [{ name: 'main', label: 'v', main: true }] } as never;
    made.app.vaultsState.managing = true;
    const root = show(VaultsDialog, made.app);
    const [name, path] = [...root.querySelectorAll<HTMLInputElement>('.add input[type=text]')];
    await takeTheRepository(root);
    expect([name!.value, path!.value]).toEqual(['notes', 'C:\\repos\\notes']);
    made.hub.githubAnswers['github_job'] = { state: 'done', path: '/home/ann/work/other' };
    await takeTheRepository(root);
    expect([name!.value, path!.value]).toEqual(['notes', '/home/ann/work/other']);
    expect(made.app.managingVaults).toBe(true);
  });
});
