import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The task calendar against the real hub and the real engine: an open task and a finished one (a file of the Backlog,
// named by the day it was finished) stand on their days by the date chosen, the year counts them, the keys reach the
// list of a day, and axe finds nothing. The days come from the engine (`tasks-export/1`, `tasks.finished`).

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const OPEN = 'Taskcal e2e open one';
const DONE = 'Taskcal e2e finished one';
const openFile = (): string => join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'taskcal-e2e-open.md');
const doneFile = (): string => join(state().vault, 'lib.nvim', 'Backlog', 'TASKS', `${today()}_taskcal-e2e-done.md`);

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

test.beforeEach(() => {
  const front = (title: string, status: string, more: string[] = []) =>
    ['---', `title: ${title}`, `status: ${status}`, 'kind: bug', 'prio: 2', `created: ${today()}`, `updated: ${today()}`, ...more, '---', '', 'Body.', ''].join('\n');
  writeFileSync(openFile(), front(OPEN, 'open'));
  // The finished one carries a due day and the day it was begun (`finished_dates`, `started` of the engine).
  writeFileSync(doneFile(), front(DONE, 'done', [`due: ${today()}`, `started: ${today()}`]));
});

test.afterEach(() => {
  removeFile(openFile());
  removeFile(doneFile());
});

test('task calendar: open and finished tasks on their days by the date chosen, the year as a density, the list of a day by the keys', async ({ page }) => {
  const problems = await pair(page, '/#view=taskcalendar');
  const region = page.getByRole('region', { name: 'Task calendar' });
  await expect(region.getByRole('heading', { name: 'Task calendar', level: 2 })).toBeVisible();
  const day = region.locator(`[data-taskcal-grid] td[data-day="${today()}"]`);

  // By "finished" (the default): the finished task, not the open one.
  await region.locator('[data-taskcal-field]').selectOption('done');
  await expect(day.locator('[data-task][data-done]', { hasText: DONE })).toBeVisible();
  await expect(day.getByText(OPEN)).toHaveCount(0);

  // By "made": both, the open one first.
  await region.locator('[data-taskcal-field]').selectOption('created');
  await expect(day.locator('[data-task]', { hasText: OPEN })).toBeVisible();
  await expect(day.locator('[data-task][data-done]', { hasText: DONE })).toBeVisible();
  await expectAccessible(page, 'the task calendar, a month');

  // By "due": the finished one stands on its due day too (the engine sends the dates of finished tasks).
  await region.locator('[data-taskcal-field]').selectOption('due');
  await expect(day.locator('[data-task][data-done]', { hasText: DONE })).toBeVisible();
  await expect(region.locator('[data-taskcal-open-only]')).toHaveCount(0);
  await region.locator('[data-taskcal-field]').selectOption('created');

  // The keys: the grid is one stop, Enter lists the day beside it, and Tab reaches its tasks.
  await day.focus();
  await page.keyboard.press('Enter');
  const side = region.locator('[data-taskcal-side]');
  await expect(side.locator('[data-task]', { hasText: OPEN })).toBeVisible();
  await side.locator('[data-task]', { hasText: DONE }).click();
  await expect(page.getByRole('dialog').filter({ hasText: DONE })).toBeVisible();
  await page.keyboard.press('Escape');

  // The year: the number of the day, among the others of the vault made today.
  await region.locator('[data-taskcal-span]').selectOption('year');
  const cell = region.locator(`[data-taskcal-year] td[data-day="${today()}"]`);
  await expect(cell).toHaveAttribute('data-count', /^[1-9]\d*$/);
  expect(Number(await cell.getAttribute('data-count'))).toBeGreaterThanOrEqual(2);
  await expectAccessible(page, 'the task calendar, a year');

  // The choice is kept: a new visit opens on the year by "made".
  await page.reload();
  await expect(page.getByRole('region', { name: 'Task calendar' }).locator('[data-taskcal-span]')).toHaveValue('year');
  await expect(page.getByRole('region', { name: 'Task calendar' }).locator('[data-taskcal-field]')).toHaveValue('created');
  expect(problems).toEqual([]);
});

test('timeline actual: a finished task from made to finished and an open one to today, with their days, read only', async ({ page }) => {
  const problems = await pair(page, '/#view=timeline');
  const region = page.getByRole('region', { name: 'Timeline' });
  await region.locator('[data-timeline-mode]').selectOption('actual');
  const actual = region.locator('[data-timeline-actual]');
  // Both made today: the finished one is finished today (0 days), the open one runs to today (0 days).
  await expect(actual.locator('[data-actual]', { hasText: DONE })).toBeVisible();
  await expect(actual.locator('[data-actual]', { hasText: OPEN })).toBeVisible();
  await expect(actual.locator('[data-actual]', { hasText: DONE })).toHaveAttribute('aria-label', new RegExp(`${DONE}: made .*, finished .*, 0 days`));
  await expect(actual.locator('[draggable="true"]')).toHaveCount(0);
  await expectAccessible(page, 'the timeline, actual');
  // From the day begun: the finished one was begun today, the open one never was (counted, not drawn).
  await actual.locator('[data-timeline-actual-start]').selectOption('started');
  await expect(actual.locator('[data-actual]', { hasText: DONE })).toHaveAttribute('aria-label', new RegExp(`${DONE}: begun .*, finished .*, 0 days`));
  await expect(actual.locator('[data-actual]', { hasText: OPEN })).toHaveCount(0);
  await expect(actual.locator('[data-timeline-actual-unstarted]')).toBeVisible();
  await expectAccessible(page, 'the timeline, actual from the day begun');
  await actual.locator('[data-timeline-actual-start]').selectOption('created');
  await actual.locator('[data-actual]', { hasText: OPEN }).click();
  await expect(page.locator('[data-task-detail]').getByLabel('Title', { exact: true })).toHaveValue(OPEN);
  expect(problems).toEqual([]);
});
