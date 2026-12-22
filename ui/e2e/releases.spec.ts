import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The release targets of plans against the real hub and engine, with a checkout of the run below `REPOS_DIR` of the
// hub: a finished plan whose tag is missing stands first in the plan view (it is in no list of open plans), an open
// plan shows its own targets with the tag to make next, and a repository without a checkout is said to be unchecked.

test.use({ locale: 'en-US' });

interface State {
  token: string;
  vault: string;
  config: string;
}
const state = (): State => JSON.parse(readFileSync(STATE, 'utf8')) as State;

/** A checkout with the one tag `v1.2.0`, made with plumbing: no commit of the person's settings, nothing signed. */
function checkout(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const who = { GIT_AUTHOR_NAME: 'e2e', GIT_AUTHOR_EMAIL: 'e2e@example.invalid', GIT_COMMITTER_NAME: 'e2e', GIT_COMMITTER_EMAIL: 'e2e@example.invalid' };
  const git = (args: string[], input?: string): string =>
    execFileSync('git', ['-C', dir, ...args], { env: { ...process.env, ...who }, encoding: 'utf8', input: input ?? '' }).trim();
  git(['init', '-q']);
  const tree = git(['mktree']);
  const commit = git(['commit-tree', tree, '-m', 'first']);
  git(['update-ref', 'refs/tags/v1.2.0', commit]);
}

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

test('releases: a finished plan without its tag is due and stands first, an open plan shows its targets and the next tag', async ({ page }) => {
  const info = test.info();
  const tag = `r${String(info.repeatEachIndex).padStart(3, '0')}t${info.retry}`;
  const repo = `release-repo-${tag}`;
  const dir = join(state().config, '..', 'repos', repo);
  const open = join(state().vault, 'lib.nvim', 'ROADMAP', 'plans', `e2e-relopen-${tag}.md`);
  const done = join(state().vault, 'lib.nvim', 'Backlog', 'FEATURES', `2026-11-02_e2e-reldone-${tag}.md`);
  try {
    checkout(dir);
    mkdirSync(join(open, '..'), { recursive: true });
    mkdirSync(join(done, '..'), { recursive: true });
    writeFileSync(
      done,
      `---\ntitle: Reldone ${tag}\nstatus: done\nclosed_kind: plan\nareas: [lib.nvim]\nrelease: ["${repo}@v2.0.0"]\ncreated: 2026-11-01\nupdated: 2026-11-02\n---\n\nFinished, never tagged.\n`,
    );
    writeFileSync(
      open,
      `---\ntitle: Relopen ${tag}\nstatus: doing\nareas: [lib.nvim]\nphase_order: []\nrelease: ["${repo}@minor", "gone-${tag}@patch"]\ncreated: 2026-11-01\nupdated: 2026-11-01\n---\n\nStill open.\n`,
    );
    const problems = await pair(page, '/#view=plan');

    const all = page.locator('[data-releases=""]');
    const due = all.locator(`[data-release="${repo}@v2.0.0"]`);
    await expect(due).toHaveAttribute('data-state', 'due');
    await expect(due).toContainText(`Reldone ${tag}`);
    await expect(due).toContainText('next tag v2.0.0');
    await expect(all.locator('li').first()).toHaveAttribute('data-state', 'due');
    await expect(all.locator('[data-releases-due]')).toHaveText('1 due');

    // The open plan by its name in the list: its own targets.
    await all.locator(`[data-release="${repo}@minor"]`).getByRole('button', { name: `Relopen ${tag}` }).click();
    const own = page.locator(`[data-releases="lib.nvim/e2e-relopen-${tag}"]`);
    await expect(own.locator('li')).toHaveCount(2);
    await expect(own.locator('li').first()).toHaveAttribute('data-state', 'open');
    await expect(own.locator('li').first()).toContainText('next tag v1.3.0');
    await expect(all).toHaveCount(0);
    await expectAccessible(page, 'the releases of a plan');
    expect(problems).toEqual([]);
  } finally {
    removeFile(open);
    removeFile(done);
    removeFile(dir);
  }
});
