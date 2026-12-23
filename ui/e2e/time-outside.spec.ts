import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

// A day file of the calendar entries written outside the hub (an editor, Neovim, a sync) while the page is open: the
// hub tells it in the stream (`event: time`), and the page shows it without a reload, a step or a write of its own. The
// time limits are those of any `expect`. The titles are invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const dayFile = (folder: 'TIME' | 'STUDY'): string => join(state().vault, 'lib.nvim', folder, `${today()}.md`);
function put(folder: 'TIME' | 'STUDY', line: string): void {
  mkdirSync(dirname(dayFile(folder)), { recursive: true });
  writeFileSync(dayFile(folder), ['---', `date: ${today()}`, '---', '', line, ''].join('\n'));
}

async function open(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript((token) => {
    sessionStorage.setItem('tasks-desktop.session', token);
    localStorage.setItem('tasks-desktop.calendar-study', 'on');
  }, state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

test.afterEach(() => {
  for (const folder of ['TIME', 'STUDY'] as const) if (existsSync(dayFile(folder))) removeFile(dayFile(folder));
});

test('a day file changed outside the hub reaches the open Worktime: written, changed, removed', async ({ page }) => {
  put('TIME', '- 09:00-10:00 work: Outside one');
  const problems = await open(page, '/#view=worktime');
  const hours = page.locator(`td[data-day="${today()}"] .hours`);
  await expect(hours).toHaveText('1:00', { timeout: 15_000 });
  await page.locator(`td[data-day="${today()}"]`).click();
  const entry = page.locator(`[data-worktime-plan] .entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(entry).toHaveAccessibleName(/09:00–10:00/);

  put('TIME', '- 09:00-11:30 work: Outside two');
  await expect(hours).toHaveText('2:30');
  await expect(entry).toHaveAccessibleName(/09:00–11:30.*Outside two/);

  removeFile(dayFile('TIME'));
  await expect(entry).toHaveCount(0);
  await expect(hours).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a day file changed outside the hub reaches the open calendar, of the work time and of the study time', async ({ page }) => {
  put('TIME', '- 09:00-10:00 work: Outside three');
  const problems = await open(page, '/#view=calendar');
  await page.getByRole('combobox', { name: 'Show' }).selectOption('week');
  const work = page.locator('.entry[data-time-entry]', { hasText: 'Outside' });
  await expect(work).toHaveAccessibleName(/Outside three/, { timeout: 15_000 });

  put('TIME', '- 09:00-10:00 work: Outside four');
  await expect(work).toHaveAccessibleName(/Outside four/);
  put('STUDY', '- 19:00-20:00 training: Outside five');
  await expect(page.locator('.entry[data-time-entry]', { hasText: 'Outside five' })).toBeVisible();
  expect(problems).toEqual([]);
});
