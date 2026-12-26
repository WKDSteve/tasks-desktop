// The commits of the repos of the tiles, against the real hub and a real git checkout: the section "Period and
// sessions" shows their number and says what they were counted from.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { removeTree, tempDir } from '../web/tmp.mjs';
import { expectAccessible, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };
const GROUP = 'e2ecommt';

/** A route of the hub, asked by the page itself (its origin, the session of the run). */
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

test('the statistics count the commits of the person in the repos of the tiles', async ({ page }) => {
  const root = tempDir('repo-commits');
  const repo = join(root, 'counted');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=no-hooks', ...args], { cwd: repo, stdio: 'pipe' });
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { stdio: 'pipe' });
  git('config', 'user.email', 'me@example.org');
  git('config', 'user.name', 'Me');
  git('commit', '-q', '--allow-empty', '-m', 'one');
  git('commit', '-q', '--allow-empty', '-m', 'two');
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=stats');
  await expect(page.getByRole('menubar')).toBeVisible();
  const before = (await hub(page, '/api/tasks/repos')) as unknown as { rev: string; groups: unknown[] };
  try {
    const grouped = (await hub(page, '/api/tasks/repos/save', {
      rev: before.rev,
      groups: [...before.groups, { id: GROUP, title: 'Counted', tiles: [] }],
      names: {},
    })) as unknown as { groups: unknown[] };
    expect(grouped.groups).toHaveLength(before.groups.length + 1);
    await hub(page, '/api/tasks/repos/add', { path: repo, group: GROUP });
    await page.reload();
    const section = page.locator('[data-activity]');
    await section.locator('select[data-activity-mode]').selectOption('week');
    const commits = section.locator('[data-repo-commits]');
    await expect(commits.locator('[data-repo-commits-figure] strong')).toHaveText(/^(≥ )?[1-9]\d*$/);
    await expect(commits).toContainText('Your commits on all local branches');
    await commits.getByText('Choose repos').click();
    await expect(commits.getByLabel('counted: 2')).toBeChecked();
    // The box and its text stand on one line, middle to middle.
    const apart = await commits.locator('li label').first().evaluate((label) => {
      const box = label.querySelector('input')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(label);
      range.setStartAfter(label.querySelector('input')!);
      const text = range.getBoundingClientRect();
      return Math.abs(box.top + box.height / 2 - (text.top + text.height / 2));
    });
    expect(apart).toBeLessThan(2);
    await expectAccessible(page, 'the commits of the repos');
    // The sessions take the same commits, where the pinned engine takes commit times. The vault of this run is no git
    // repository, so there is no session to see: what is checked is that the engine takes the question.
    const sessions = page.locator('[data-activity] [data-sessions-repos]');
    if ((await sessions.count()) > 0) {
      await expect(sessions).toContainText('commits of the counted repos');
      await expect(page.locator('[data-activity] [data-sessions-empty="failed"]')).toHaveCount(0);
    }
  } finally {
    const now = (await hub(page, '/api/tasks/repos')) as unknown as { rev: string };
    await hub(page, '/api/tasks/repos/save', { rev: now.rev, groups: before.groups, names: {} });
    removeTree(root);
  }
});
