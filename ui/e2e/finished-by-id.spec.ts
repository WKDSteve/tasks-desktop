import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// A finished task named by the address (a reference of a report opened in a new tab): the engine reads it by its id
// from the Backlog of its area (`task` with `finished`, capability `task_finished`), in one question, however many
// finished tasks are newer than it. The page does not page through the finished tasks of the area for it.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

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

test('a finished task named by the address is read by its id, not looked up page by page', async ({ page }) => {
  const { vault } = state();
  const slug = 'e2e-byid-old001';
  // The oldest of all: the last page of the finished tasks of its area, were they paged.
  const file = join(vault, 'lib.nvim', 'Backlog', 'TASKS', `2000-01-02_${slug}.md`);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `---\ntitle: Byid old001\nstatus: done\nkind: bug\nprio: 2\ncommits: [lib.nvim@abc1234]\ncreated: 1999-12-30\nupdated: 2000-01-02\n---\n\nFinished long ago.\n`);
  try {
    const asked: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      // The walk of the look-up asks for the finished tasks of the area (`area=`); the tiles count theirs without one.
      const walk = url.pathname === '/api/tasks/finished' && url.searchParams.has('area');
      if (walk || url.pathname === '/api/tasks/task') asked.push(`${url.pathname}${url.search}`);
    });
    const problems = await pair(page, `/#task=${encodeURIComponent(`lib.nvim/${slug}`)}`);
    const dialog = page.locator('dialog.finished-peek');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Byid old001' })).toBeVisible();
    await expect(dialog.locator('dd.id').first()).toHaveText(`lib.nvim/${slug}`);
    // The day it was finished, from the name of its file in the Backlog.
    await expect(dialog.locator('dd').nth(1)).toHaveText('2000-01-02');
    await expect(dialog).toContainText('lib.nvim@abc1234');
    expect(asked).toEqual([`/api/tasks/task?id=lib.nvim/${slug}&finished=1`]);
    await expectAccessible(page, 'the details of a finished task read by its id');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});
