// The short report against the real hub and real git checkouts: switched on in the settings, it counts the commits of
// the repos of the tiles and shows what was written into the vault about the hours, with everything invented.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { removeTree, tempDir } from '../web/tmp.mjs';
import { expectAccessible, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const GROUP = 'e2ebrief';

async function hub(page: Page, path: string, body?: unknown): Promise<Record<string, unknown>> {
  return page.evaluate(
    async ([url, token, sent]) => {
      const answer = await fetch(url as string, {
        method: sent === null ? 'GET' : 'POST',
        headers: { authorization: `Bearer ${token as string}`, ...(sent === null ? {} : { 'content-type': 'application/json' }) },
        body: sent as string | null,
      });
      return (await answer.json()) as Record<string, unknown>;
    },
    [path, state().token, body === undefined ? null : JSON.stringify(body)],
  );
}

function repoWith(folder: string, subjects: string[]): void {
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=no-hooks', ...args], { cwd: folder, stdio: 'pipe' });
  execFileSync('git', ['init', '-q', '-b', 'main', folder], { stdio: 'pipe' });
  git('config', 'user.email', 'me@example.org');
  git('config', 'user.name', 'Me');
  for (const subject of subjects) git('commit', '-q', '--allow-empty', '-m', subject);
}

const two = (n: number) => String(n).padStart(2, '0');

test('the short report is switched on in the settings and tells the commits and the texts of a range', async ({ page }) => {
  const root = tempDir('brief');
  const garden = join(root, 'garden-planner');
  const weather = join(root, 'weather-station');
  repoWith(garden, ['feat: beds can be dragged into place', 'feat: a watering calendar', 'fix: the frost warning came a day late', 'docs: how to add a bed']);
  repoWith(weather, ['fix(sensor): a gap in the night readings', 'perf: the month chart opens at once', 'chore: tidy']);
  const now = new Date();
  const hour = (back: number) => {
    const at = new Date(now.getTime() - back * 3_600_000);
    return `${two(at.getUTCHours())}:00`;
  };
  const day = new Date(now.getTime() - 3_600_000).toISOString().slice(0, 10);
  const dir = join(state().vault, 'ALL', 'ROADMAP', 'kurzberichte');
  const file = join(dir, `${day}.md`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    file,
    `# Reports ${day}\n\ntz: +00:00\n\n## ${hour(1)} bis ${hour(0)}\n\nZahlen: ci_green=14 ci_red=1 releases=1 chats_sonnet=3 waiting=2\n\n**The garden planner got its calendar.** Watering days now show per bed.\n\n- **Fixed:** the frost warning, the gap in the night readings.\n- **Waiting for you:** choose the colours of the beds.\n`,
  );
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/');
  await expect(page.getByRole('menubar')).toBeVisible();
  const before = (await hub(page, '/api/tasks/repos')) as unknown as { rev: string; groups: unknown[] };
  try {
    await hub(page, '/api/tasks/repos/save', { rev: before.rev, groups: [...before.groups, { id: GROUP, title: 'Brief', tiles: [] }], names: {} });
    await hub(page, '/api/tasks/repos/add', { path: garden, group: GROUP });
    await hub(page, '/api/tasks/repos/add', { path: weather, group: GROUP });
    await page.goto('/#view=brief');
    await expect(page.getByText('The short report is switched off.')).toBeVisible();
    await page.evaluate(() => {
      for (const key of Object.keys(localStorage)) if (key === 'tasks-desktop.brief') localStorage.removeItem(key);
      localStorage.setItem('tasks-desktop.brief', 'on');
    });
    await page.reload();
    const view = page.locator('section.brief');
    await expect(view.getByText('garden-planner: 4 Commits')).toBeVisible();
    await view.getByText('garden-planner: 4 Commits').click();
    await expect(view.getByText('a watering calendar')).toBeVisible();
    await expect(view.getByText('The garden planner got its calendar.')).toBeVisible();
    await view.getByRole('button', { name: '24 h' }).click();
    await expect(view.getByRole('button', { name: '24 h' })).toHaveAttribute('aria-pressed', 'true');
    await expectAccessible(page, 'the short report');
    if (process.env['BRIEF_SHOT']) await page.screenshot({ path: process.env['BRIEF_SHOT'], fullPage: true });
  } finally {
    removeFile(file);
    const after = (await hub(page, '/api/tasks/repos')) as unknown as { rev: string; groups: { id: string }[] };
    await hub(page, '/api/tasks/repos/save', { rev: after.rev, groups: after.groups.filter((g) => g.id !== GROUP), names: {} });
    removeTree(root);
  }
});
