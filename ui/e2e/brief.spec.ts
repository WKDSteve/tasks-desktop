// The short report against the real hub and real git checkouts: switched on in the settings, it counts the commits of
// the repos of the tiles and shows what was written into the vault about the hours, with everything invented.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { removeTree, tempDir } from '../web/tmp.mjs';
import { nvimEnv } from '../web/nvim-env.mjs';
import { expectAccessible, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

test.use({ locale: 'en-US' });

const state = () => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string; config: string };

function cli(...args: string[]): string {
  const engine = process.env['TASKS_ENGINE_DIR'];
  if (!engine) throw new Error('TASKS_ENGINE_DIR is not set');
  return execFileSync('nvim', ['-n', '-i', 'NONE', '--headless', '-u', 'NONE', '-l', join(engine, 'scripts', 'tasks.lua'), ...args, `--vault=${state().vault}`], {
    encoding: 'utf8',
    env: nvimEnv(state().config, { LIB_NVIM_DIR: process.env['LIB_NVIM_DIR'] ?? '' }),
  });
}

/** Invented: two tasks finished today on two machines, one claim on one of them and one decision. */
function vaultData(): { files: string[]; claimed: string } {
  const now = new Date();
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const done = join(state().vault, 'lib.nvim', 'Backlog', 'TASKS');
  const open = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  mkdirSync(done, { recursive: true });
  const files = [
    ['brief-beds', 'Beds can be dragged', 'garden-pc'],
    ['brief-calendar', 'Watering calendar', 'shed-laptop'],
  ].map(([slug, title, machine]) => {
    const file = join(done, `${day}_${slug}.md`);
    writeFileSync(file, `---\ntitle: ${title}\nstatus: done\nkind: task\ncreated: ${day}\nupdated: ${day}\nworked_on: [${machine}]\n---\n\nDone.\n`);
    return file;
  });
  const task = join(open, 'brief-frost.md');
  writeFileSync(task, `---\ntitle: Frost warning a day early\nstatus: open\nkind: task\nactor: cdx\ncreated: ${day}\nupdated: ${day}\n---\n\nOpen.\n`);
  cli('claim', 'lib.nvim/brief-frost', '--by=frost-chat', '--on=garden-pc');
  return { files: [...files, task], claimed: 'lib.nvim/brief-frost' };
}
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
  execFileSync('git', ['-c', 'tag.gpgsign=false', 'tag', '-a', '-m', 'release', 'v1.4.0'], { cwd: garden, stdio: 'pipe' });
  const data = vaultData();
  const decision = /recorded\t(\S+)/.exec(
    cli(
      'decision',
      'add',
      'lib.nvim',
      'Keep one bed per row',
      '--question=Which layout for the beds?',
      '--option=One per row',
      '--option=A free grid',
      '--chosen=1',
      '--why=The grid can come later.',
      '--by=beds-chat',
    ),
  )?.[1];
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
    const answered = page.waitForResponse((r) => r.url().includes('/api/tasks/brief?'));
    await view.getByRole('button', { name: '24 h' }).click();
    await answered;
    await expect(view.getByText('v1.4.0')).toBeVisible();
    await expect(view.getByRole('button', { name: '24 h' })).toHaveAttribute('aria-pressed', 'true');
    await expect(view.getByText('v1.4.0')).toBeVisible();
    await expect(view.getByText('garden-pc')).toBeVisible();
    await expect(view.getByText('shed-laptop')).toBeVisible();
    await expect(view.getByText('Frost warning a day early')).toBeVisible();
    await expect(view.getByText('Keep one bed per row')).toBeVisible();
    await expectAccessible(page, 'the short report');
    if (process.env['BRIEF_SHOT']) {
      await page.setViewportSize({ width: 1100, height: 1700 });
      await page.screenshot({ path: process.env['BRIEF_SHOT'] });
    }
  } finally {
    removeFile(file);
    cli('unclaim', data.claimed, '--by=frost-chat');
    for (const made of data.files) removeFile(made);
    if (decision) removeFile(join(state().vault, 'lib.nvim', 'ROADMAP', 'decisions', `${decision.split('/').pop()}.md`));
    const after = (await hub(page, '/api/tasks/repos')) as unknown as { rev: string; groups: { id: string }[] };
    await hub(page, '/api/tasks/repos/save', { rev: after.rev, groups: after.groups.filter((g) => g.id !== GROUP), names: {} });
    removeTree(root);
  }
});
