import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { freePort } from 'appkit-web/e2e-node';
import { expectAccessible, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { env, exe, prepareVault } from './hub';
import { endOwn, linkOf, startOwn } from './own-hub';
import { removeTree, tempDir } from '../web/tmp.mjs';

// The button "GitHub" where a vault is chosen, in the page of the real hub. GitHub is never asked in a test: the page's
// questions are answered here, in the form the hub answers them (crates/hub-testkit/tests/it/github_vault.rs).

test.use({ locale: 'en-US' });

const REPOS = [
  { name: 'me/notes-vault', private: true, description: 'My tasks and plans', pushed_at: '2026-12-30T10:00:00Z' },
  { name: 'me/garden', private: false, description: 'What grows where', pushed_at: '2026-11-02T10:00:00Z' },
  { name: 'club/newsletter', private: false, description: null, pushed_at: '2026-08-14T10:00:00Z' },
];

/** Answer the picker; `ends` are the ends of the choices, one after the other. What was asked is given back. */
async function answerGithub(page: Page, ends: object[]): Promise<string[]> {
  const asked: string[] = [];
  await page.route('**/api/tasks/github_*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    asked.push(`${name} ${route.request().postData() ?? ''}`);
    const answers: Record<string, () => object> = {
      github_account: () => ({ login: 'me', repos: REPOS, more: false }),
      github_choose: () => ({ job: 'j1' }),
      github_job: () => ends.shift() ?? { problem: 'failed' },
      github_stop: () => ({ ok: true }),
    };
    await route.fulfill({ json: answers[name]!() });
  });
  return asked;
}

/** A hub without a vault: it serves the first start. */
async function startEmpty(config: string, port: number): Promise<ChildProcess> {
  const child = spawn(exe, ['serve'], {
    env: { ...env(config), TASKS_DESKTOP_PORT: String(port), TASKS_DESKTOP_NO_SETUP: '1' },
    stdio: 'ignore',
  });
  await expect(async () => expect((await fetch(`http://127.0.0.1:${port}/api/tasks/hello`)).ok).toBe(true)).toPass({ timeout: 20_000 });
  return child;
}

test('the dialog Vaults takes the folder of a repository of GitHub into its form; axe', async ({ page }) => {
  test.slow();
  const { root, config } = prepareVault();
  const port = await freePort();
  const hub = await startOwn(config, port);
  try {
    await watchViolations(page);
    const asked = await answerGithub(page, [
      { state: 'failed', problem: 'refused', reason: 'no_vault' },
      { state: 'existing', where: 'repos/notes-vault' },
      { state: 'done', path: join(root, 'notes-vault') },
    ]);
    await page.goto(linkOf(config, port));
    await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Manage vaults ...' }).click();
    const dialog = page.getByRole('dialog', { name: 'Vaults' });
    const open = dialog.getByRole('button', { name: 'GitHub …' });
    await expect(open).toBeVisible();
    expect(asked).toEqual([]);
    await open.click();
    const picker = page.getByRole('dialog', { name: 'Repository on GitHub' });
    await expect(picker.getByText('Signed in as me')).toBeVisible();
    await expectAccessible(page, 'the choice of a repository of GitHub over the dialog Vaults');

    await picker.getByRole('button', { name: /me\/garden/ }).click();
    await expect(picker.getByRole('alert')).toContainText('there is no vault in it');

    await picker.getByRole('searchbox').fill('tasks');
    await expect(picker.getByRole('button', { name: /me\/garden/ })).toHaveCount(0);
    await picker.getByRole('button', { name: /me\/notes-vault/ }).click();
    await expect(picker.getByText('repos/notes-vault')).toBeVisible();
    await picker.getByRole('button', { name: 'Use it' }).click();
    await expect(picker).toBeHidden();
    await expect(dialog.getByRole('textbox', { name: /^Folder/ })).toHaveValue(join(root, 'notes-vault'));
    await expect(dialog.getByRole('textbox', { name: /^Name/ })).toHaveValue('notes-vault');
    await expect(open).toBeFocused();
    expect(asked.filter((a) => a.startsWith('github_choose'))).toEqual([
      'github_choose {"repo":"me/garden","step":"choose"}',
      'github_choose {"repo":"me/notes-vault","step":"choose"}',
      'github_choose {"repo":"me/notes-vault","step":"existing"}',
    ]);

    // Escape closes the picker only.
    await open.click();
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(dialog).toBeVisible();
  } finally {
    await endOwn(hub);
    removeTree(root, { retries: 30, delay: 200 });
  }
});

test('while nobody is signed in, the picker signs in with a code for GitHub and then shows the repositories; axe', async ({ page }) => {
  test.slow();
  const root = tempDir('github-sign-in');
  const config = join(root, 'config');
  mkdirSync(config);
  const port = await freePort();
  const child = await startEmpty(config, port);
  try {
    await watchViolations(page);
    let signedIn = false;
    const asked: string[] = [];
    await page.route('**/api/tasks/github_*', async (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
      const step = (route.request().postDataJSON() as { step?: string }).step;
      asked.push(step ? `${name} ${step}` : name);
      if (name === 'github_account') return route.fulfill({ json: signedIn ? { login: 'me', repos: REPOS, more: false } : { problem: 'signed_out' } });
      if (step === 'start') return route.fulfill({ json: { job: 's1', code: '1A2B-3C4D' } });
      if (step === 'stop') return route.fulfill({ json: { ok: true } });
      // As the hub: the answer waits a while and then says that GitHub still waits.
      await new Promise((resolve) => setTimeout(resolve, 300));
      return route.fulfill({ json: { state: signedIn ? 'done' : 'working' } });
    });
    await page.goto(linkOf(config, port));
    await page.getByRole('button', { name: 'GitHub …' }).click({ timeout: 15_000 });
    const picker = page.getByRole('dialog', { name: 'Repository on GitHub' });
    await expect(picker.getByText('Nobody is signed in to GitHub')).toBeVisible();
    expect(asked).toEqual(['github_account']);
    await picker.getByRole('button', { name: 'Sign in to GitHub' }).click();
    await expect(picker.getByText('1A2B-3C4D')).toBeVisible();
    await expect(picker.getByRole('link', { name: 'Open github.com/login/device' })).toHaveAttribute('href', 'https://github.com/login/device');
    await expectAccessible(page, 'the one-time code for GitHub');

    // Stop ends it in the hub too, and the button is there again.
    await picker.getByRole('button', { name: 'Stop' }).click();
    await expect.poll(() => asked.at(-1)).toBe('github_sign_in stop');
    await picker.getByRole('button', { name: 'Sign in to GitHub' }).click();
    await expect(picker.getByText('1A2B-3C4D')).toBeVisible();
    signedIn = true;
    await expect(picker.getByRole('button', { name: /me\/notes-vault/ })).toBeVisible();
  } finally {
    await endOwn({ child, origin: '' });
    removeTree(root, { retries: 30, delay: 200 });
  }
});

test('the first start offers GitHub beside the folder dialog and loads again once the hub has the vault; axe', async ({ page }) => {
  test.slow();
  const root = tempDir('github-first');
  const config = join(root, 'config');
  mkdirSync(config);
  const port = await freePort();
  const child = await startEmpty(config, port);
  try {
    await watchViolations(page);
    await answerGithub(page, [{ state: 'done' }]);
    await page.goto(linkOf(config, port));
    const step = page.getByRole('region', { name: 'Choose your vault' });
    await expect(step.getByRole('button', { name: 'GitHub …' })).toBeVisible({ timeout: 15_000 });
    await step.getByRole('button', { name: 'GitHub …' }).click();
    const picker = page.getByRole('dialog', { name: 'Repository on GitHub' });
    await expect(picker.getByRole('button', { name: /me\/notes-vault/ })).toBeVisible();
    await expectAccessible(page, 'the choice of a repository of GitHub in the first start');
    const loaded = page.waitForEvent('load');
    await picker.getByRole('button', { name: /me\/notes-vault/ }).click();
    await loaded;
  } finally {
    await endOwn({ child, origin: '' });
    removeTree(root, { retries: 30, delay: 200 });
  }
});
