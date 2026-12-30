import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { removeTree } from '../web/tmp.mjs';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { aiDesktopDoubleIn } from './ai-desktop';
import { STATE } from './global';
import { removeFile } from './hub';

// "With files of repositories": the real page, hub, engine and git against an ai-desktop that is a double. No model is
// asked anywhere.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string; config: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string; config: string };

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

/** One picture of `form` per width (wide, narrow) and colour scheme, attached as `<name>-<width>-<scheme>`. */
async function shots(page: Page, form: Locator, testInfo: TestInfo, name: string): Promise<void> {
  const before = page.viewportSize();
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 1400 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await form.scrollIntoViewIfNeeded();
      await testInfo.attach(`${name}-${width}-${colorScheme}`, { body: await form.screenshot(), contentType: 'image/png' });
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  if (before) await page.setViewportSize(before);
}

const SLUG = 'agent-code-e2e';
const REPO = 'agent-code-e2e-repo';
const JOB = '3f9c0a1b2c3d4e5f';

test('files a task names go to a local model only, and the job is deleted with its answer', async ({ page }, testInfo) => {
  const repo = join(state().config, '..', 'repos', REPO);
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${SLUG}.md`);
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src', 'reader.ts'), 'export const reader = 1;\n');
  writeFileSync(join(repo, 'src', 'other.ts'), 'export const other = 2;\n');
  writeFileSync(join(repo, '.env'), 'KEY=1\n');
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'add', '--force', '.']);
  writeFileSync(file, `---\ntitle: E2e agent code task\nstatus: open\nrefs: [${REPO}/src/reader.ts, ${REPO}/src/other.ts, ${REPO}/.env]\n---\n\nWhat does the reader do?\n`);
  const dropped: string[] = [];
  const ai = await aiDesktopDoubleIn(state().config, (_, path, method) => {
    if (path === '/models') {
      return {
        status: 200,
        body: {
          models: [
            { id: 'qwen3:8b', name: 'Qwen 3 (8B)', category: 'local', available: true },
            { id: 'cloud-x', name: 'A model of the cloud', category: 'cloud', available: true },
          ],
        },
      };
    }
    if (path === '/jobs') return { status: 201, body: { job_id: JOB, status: 'running', private: true } };
    if (method === 'DELETE') {
      dropped.push(path);
      return { status: 200, body: { ok: true } };
    }
    return { status: 200, body: { id: JOB, status: 'done', output: 'The reader is the number 1.\n<b>Nothing</b> else.' } };
  });
  try {
    const problems = await pair(page, '/#view=list');
    await page.locator('button.row', { hasText: 'E2e agent code task' }).first().click({ timeout: 15_000 });
    await page.locator('[data-task-detail]').getByRole('button', { name: 'Hand to an agent ...' }).click();
    const dialog = page.getByRole('dialog', { name: 'Hand to an agent' });
    await dialog.getByRole('button', { name: /With files of repositories/ }).click();
    const reader = dialog.getByRole('checkbox', { name: new RegExp(`${REPO}/src/reader.ts`) });
    await expect(reader).not.toBeChecked({ timeout: 15_000 });
    await expect(dialog.getByRole('checkbox')).toHaveCount(2);
    await expect(dialog.getByText(/\.env.*deny list/)).toBeVisible();
    await expect(dialog.getByRole('option')).toHaveText(['Qwen 3 (8B)']);
    await expectAccessible(page, 'the choice of files for a local model');
    await reader.check();
    await expect(dialog.getByText(/1 file\(s\), .* with the task to Qwen 3 \(8B\) on this machine/)).toBeVisible();
    await shots(page, dialog, testInfo, 'choice');
    await dialog.getByRole('button', { name: 'Give to the local model' }).click();
    const answer = dialog.getByRole('region', { name: 'Answer of the model' });
    await expect(answer).toHaveText('The reader is the number 1.\n<b>Nothing</b> else.', { timeout: 15_000 });
    await expect(answer).toBeFocused();
    await expectAccessible(page, 'the answer of a local model');
    await shots(page, dialog, testInfo, 'answer');
    const jobs = ai.seen.filter((r) => r.path === '/jobs');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.body).toMatchObject({ model: 'qwen3:8b', private: true, mode: 'run', kind: 'handoff' });
    const markdown = String(jobs[0]!.body['markdown']);
    expect(markdown).toContain('What does the reader do?');
    expect(markdown).toContain('export const reader = 1;');
    expect(markdown).not.toContain('export const other');
    expect(dropped).toEqual([`/jobs/${JOB}`]);
    expect(problems).toEqual([]);
  } finally {
    await ai.close();
    removeFile(file);
    removeTree(repo);
  }
});
