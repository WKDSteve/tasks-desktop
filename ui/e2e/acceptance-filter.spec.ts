import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { chooseFromMenu } from './menu';

// The switch "Hide acceptance lists" of the filter bar against the real hub and engine: the tasks tagged
// needs-live-test go and come back, the chip names what is hidden, the address keeps it, and a saved view made from
// the filter keeps it (select.no_tags, capability view_no_tags). The tasks are this file's own (titles no other test
// searches for).

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const STAMP = Date.now().toString(36);
const TITLE = `Accfilter ${STAMP}`;
const files: string[] = [];

test.beforeEach(() => {
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks');
  for (const [name, tags] of [
    ['check', '[needs-live-test, ui]'],
    ['plain', '[ui]'],
  ] as const) {
    const file = join(dir, `accfilter-${STAMP}-${name}.md`);
    writeFileSync(file, `---\ntitle: ${TITLE} ${name}\nstatus: open\nkind: task\ntags: ${tags}\n---\n\nbody\n`);
    files.push(file);
  }
});

test.afterEach(() => {
  for (const file of files.splice(0)) removeFile(file);
});

async function pair(page: Page): Promise<void> {
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/');
  await expect(page.getByRole('menubar')).toBeVisible();
  await chooseFromMenu(page, 'View', 'List');
  await page.getByRole('searchbox', { name: /search/i }).first().fill(TITLE);
}

test('the switch hides the acceptance lists and shows them again, named by a chip and kept in the address', async ({ page }) => {
  await pair(page);
  const rows = page.locator('button.row .title');
  await expect(rows).toHaveCount(2);
  const toggle = page.getByRole('checkbox', { name: 'Hide acceptance lists' });
  // Off by default: nothing is hidden unless asked for.
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText('without needs-live-test')).toHaveCount(0);

  await toggle.check();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveText(`${TITLE} plain`);
  // Nothing goes unnoticed: the chip says what is hidden.
  const chips = page.getByRole('list', { name: 'Filters that are on' });
  await expect(chips.getByText('without needs-live-test')).toBeVisible();
  await expectAccessible(page, 'the list with the acceptance lists hidden');

  // The address keeps it: a reload shows the list as it was left.
  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Hide acceptance lists' })).toBeChecked();
  await expect(page.locator('button.row .title')).toHaveCount(1);

  // The chip takes it off again, and the switch follows.
  await page.getByRole('button', { name: 'Switch off: without needs-live-test' }).click();
  await expect(page.getByRole('checkbox', { name: 'Hide acceptance lists' })).not.toBeChecked();
  await expect(page.locator('button.row .title')).toHaveCount(2);
});

/** The file of the saved view titled `title` in `area` of the test vault, or null when there is none. */
function viewFile(area: string, title: string): string | null {
  const dir = join(state().vault, area, 'ROADMAP', 'views');
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    const text = readFileSync(join(dir, name), 'utf8');
    if (text.includes(`title: ${title}\n`) || text.includes(`title: "${title}"`)) return join(dir, name);
  }
  return null;
}

test('a saved view made from a filter that hides a tag keeps it: the form names it, the view leaves those tasks out', async ({ page }) => {
  await pair(page);
  await page.getByRole('checkbox', { name: 'Hide acceptance lists' }).check();
  await expect(page.locator('button.row .title')).toHaveCount(1);
  await chooseFromMenu(page, 'View', 'Saved views');
  const make = page.getByRole('button', { name: 'New view' });
  await expect(make).toBeEnabled();
  await make.click();
  const form = page.getByRole('form', { name: 'New view' });
  // The engine reads the tags left out: the form names them as part of the selection, and nothing is said lost.
  await expect(form.getByText('Without tag needs-live-test')).toBeVisible();
  await expect(form.getByText(/Part of the filter cannot be kept in a view/)).toHaveCount(0);
  await expectAccessible(page, 'the form of a new view with a hidden tag');
  const name = `Accfilter view ${STAMP}`;
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Kept in area').selectOption('lib.nvim');
  await form.getByLabel('Show as').selectOption({ label: 'List' });
  await form.getByRole('button', { name: 'Create view' }).click();
  // The file is the engine's, with the tags left out; the view shows the plain task and not the acceptance list.
  await expect.poll(() => viewFile('lib.nvim', name), { timeout: 15_000 }).not.toBeNull();
  expect(readFileSync(viewFile('lib.nvim', name)!, 'utf8')).toMatch(/sel_no_tags:.*needs-live-test/);
  const open = page.getByRole('region', { name });
  await expect(open.getByText(`${TITLE} plain`)).toBeVisible({ timeout: 15_000 });
  await expect(open.getByText(`${TITLE} check`)).toHaveCount(0);
});
