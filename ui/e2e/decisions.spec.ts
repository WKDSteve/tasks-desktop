// The decisions of AI sessions against the real engine: written with `tasks decision add`, answered in the page with
// Fits and Other (with a follow-up task), changed afterwards, and one that another program answered in between. Light,
// dark and the width of a phone, each with axe.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { nvimEnv } from '../web/nvim-env.mjs';
import { expectAccessible, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

const state = () => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string; config: string };

function cli(...args: string[]): string {
  const engine = process.env['TASKS_ENGINE_DIR'];
  if (!engine) throw new Error('TASKS_ENGINE_DIR is not set');
  return execFileSync('nvim', ['-n', '-i', 'NONE', '--headless', '-u', 'NONE', '-l', join(engine, 'scripts', 'tasks.lua'), ...args, `--vault=${state().vault}`], {
    encoding: 'utf8',
    env: nvimEnv(state().config, { LIB_NVIM_DIR: process.env['LIB_NVIM_DIR'] ?? '' }),
  });
}

function add(title: string, more: string[] = []): string {
  const out = cli(
    'decision',
    'add',
    'lib.nvim',
    title,
    `--question=Which way for ${title}?`,
    '--option=Keep it small',
    '--option=Build the full thing',
    '--chosen=1',
    '--why=The small one can grow later.',
    '--by=e2e',
    ...more,
  );
  const id = /recorded\t(\S+)/.exec(out)?.[1];
  if (!id) throw new Error(out);
  return id;
}

const fileOf = (id: string) => join(state().vault, 'lib.nvim', 'ROADMAP', 'decisions', `${id.split('/').pop()}.md`);

async function open(page: Page): Promise<void> {
  await page.addInitScript((t) => {
    sessionStorage.setItem('tasks-desktop.session', t);
    localStorage.setItem('tasks-desktop.view', 'decisions');
  }, state().token);
  await page.goto('/');
}

test.use({ locale: 'en-US' });

test('decisions: fits, another answer with a follow-up, change, and one answered elsewhere', async ({ page }, info) => {
  await watchViolations(page);
  const before = new Set(readdirSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks')));
  const ids = [add('E2E decision cache', ['--weight=important']), add('E2E decision names'), add('E2E decision layout'), add('E2E decision gone')];
  try {
    await open(page);
    const card = page.locator('article');
    const heading = card.getByRole('heading', { level: 3 });
    await expect(heading).toHaveText('E2E decision cache');
    await expect(card).toContainText('Chosen by the session');
    await expectAccessible(page, 'a decision, light');
    await page.screenshot({ path: info.outputPath('light.png'), fullPage: true });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectAccessible(page, 'a decision, dark');
    await page.screenshot({ path: info.outputPath('dark.png'), fullPage: true });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.screenshot({ path: info.outputPath('phone.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    // Fits, with the key.
    await page.keyboard.press('p');
    await expect(heading).not.toHaveText('E2E decision cache');
    await expect.poll(() => readFileSync(fileOf(ids[0]!), 'utf8')).toMatch(/^status: ok$/m);

    // Another answer with a follow-up task, the digit on the radios, at the width of a phone.
    const second = (await heading.textContent())!;
    await page.keyboard.press('a');
    await expect(card.getByRole('radio').first()).toBeFocused();
    await page.keyboard.press('2');
    await expect(card.getByRole('radio').nth(1)).toBeChecked();
    await card.locator('textarea').fill('With a limit, please.');
    await card.locator('.change input[type="text"]').fill(`E2E follow-up of ${second}`);
    await expectAccessible(page, 'the answer form at 375 px');
    await page.screenshot({ path: info.outputPath('phone-form.png'), fullPage: true });
    await card.getByRole('button', { name: 'Send answer' }).click();
    await expect(heading).not.toHaveText(second);
    await expect.poll(() => cli('list', 'lib.nvim')).toContain('e2e-follow-up-of');

    // Change the one just answered.
    await page.getByRole('button', { name: 'Change' }).click();
    await expect(heading).toHaveText(second);
    await page.keyboard.press('Escape');
    await page.keyboard.press('p');
    await expect(heading).not.toHaveText(second);

    // Answered by another program while it is on screen: nothing of the page is written over it.
    const third = (await heading.textContent())!;
    const thirdId = ids.find((id) => readFileSync(fileOf(id), 'utf8').includes(third))!;
    await page.keyboard.press('a');
    await card.locator('textarea').fill('my words stay');
    cli('decision', 'answer', thirdId, '--option=2');
    await expect.poll(() => readFileSync(fileOf(thirdId), 'utf8')).toMatch(/^status: other$/m);
    if (await card.getByRole('button', { name: 'Send answer' }).isVisible()) await card.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await page.screenshot({ path: info.outputPath('conflict.png'), fullPage: true });
    expect(readFileSync(fileOf(thirdId), 'utf8')).not.toContain('my words stay');
  } finally {
    for (const id of ids) if (existsSync(fileOf(id))) removeFile(fileOf(id));
    const tasks = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
    for (const name of readdirSync(tasks)) if (!before.has(name)) removeFile(join(tasks, name));
  }
});
