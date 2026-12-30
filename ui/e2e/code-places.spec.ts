import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { taskStands } from './open-task';

// The section "Betrifft" of the detail against the real hub and engine: a task that names places in code (`code:`)
// shows them grouped by repo, the repo with its address on GitHub from commit-links.json of the vault, the file below
// it; the field `code` writes a new place and the section reads it again. axe finds nothing. Each test writes its own
// task (a name only this file uses) and removes it.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const SLUG = 'e2e-code-places-task';
const taskFile = (): string => join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${SLUG}.md`);
const commitLinks = (): string => join(state().vault, 'commit-links.json');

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

test('Betrifft: the places of a task by repo with GitHub, a new place written through the field; axe', async ({ page }) => {
  mkdirSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks'), { recursive: true });
  writeFileSync(commitLinks(), '{ "version": 1, "github": { "octo-e2e": ["lib.nvim"] } }\n');
  writeFileSync(
    taskFile(),
    '---\ntitle: E2e code places task\nstatus: open\ncode: [lua/x.lua#M.read, other-e2e-code:src/a.rs]\n---\n\nThe places.\n',
  );
  try {
    const problems = await pair(page, '/#view=list');
    // the row comes with the hub's event of the new file: open the task from it
    await page.getByRole('button', { name: new RegExp(String.raw`^lib\.nvim/${SLUG} `) }).click();
    const section = page.locator('[data-code-places]');
    await expect(section.locator('[data-code-repo]')).toHaveCount(2);
    const lib = section.locator('[data-code-repo="lib.nvim"]');
    await expect(lib.locator('[data-code-github]')).toHaveAttribute('href', 'https://github.com/octo-e2e/lib.nvim');
    await expect(lib.locator('[data-code-github]')).toHaveAttribute('target', '_blank');
    await expect(lib.locator('[data-code-place="lua/x.lua#M.read"] code')).toHaveText('lua/x.lua#M.read');
    await expect(lib.locator('[data-code-place="lua/x.lua#M.read"] [data-code-file]')).toHaveAttribute(
      'href',
      'https://github.com/octo-e2e/lib.nvim/blob/HEAD/lua/x.lua',
    );
    // a repo commit-links.json does not name and no map knows: the place, no link
    const other = section.locator('[data-code-repo="other-e2e-code"]');
    await expect(other.locator('[data-code-place="other-e2e-code:src/a.rs"]')).toBeVisible();
    await expect(other.locator('a')).toHaveCount(0);
    await expectAccessible(page, 'the section Betrifft of the detail');

    // the field writes a new list; the engine keeps it, the section reads it again
    const field = page.locator('input[data-field="code"]');
    await field.fill('lua/x.lua#M.read, lua/y.lua');
    await field.press('Enter');
    await field.blur();
    await expect.poll(() => readFileSync(taskFile(), 'utf8'), { timeout: 15_000 }).toMatch(/code:.*lua\/y\.lua/);
    await expect(lib.locator('[data-code-place="lua/y.lua"]')).toBeVisible({ timeout: 15_000 });
    await expect(section.locator('[data-code-repo="other-e2e-code"]')).toHaveCount(0);
    expect(problems).toEqual([]);
  } finally {
    removeFile(taskFile());
    removeFile(commitLinks());
  }
});

test('Betrifft at the width of a phone: a long path wraps, the page does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  mkdirSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks'), { recursive: true });
  writeFileSync(commitLinks(), '{ "version": 1, "github": { "octo-e2e": ["lib.nvim"] } }\n');
  const long = 'lua/a-rather-long-folder-name-of-the-repo/and-a-second-long-folder-name/with-a-long-file-name-too.lua';
  writeFileSync(taskFile(), `---\ntitle: E2e code places task\nstatus: open\ncode: [${long}#M.read]\n---\n\nThe places.\n`);
  try {
    const problems = await pair(page, '/#view=list');
    await page.getByRole('button', { name: new RegExp(String.raw`^lib\.nvim/${SLUG} `) }).click();
    const place = page.locator(`[data-code-places] [data-code-place="${long}#M.read"]`);
    await expect(place.locator('[data-code-file]')).toBeVisible();
    await expect(place.locator('code')).toHaveText(`${long}#M.read`);
    await taskStands(page);
    const sideways = await page.evaluate(() => document.scrollingElement!.scrollWidth - document.scrollingElement!.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
    const box = await page.locator('[data-code-places]').boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(375);
    expect(problems).toEqual([]);
  } finally {
    removeFile(taskFile());
    removeFile(commitLinks());
  }
});
