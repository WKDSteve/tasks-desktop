import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';

// Two open pages of the same browser and the settings kept per vault in one list (lib/keptChoice.svelte.ts): the second
// shows at once what the first chose, and its own next choice takes nothing back, neither of this vault nor of another.

test.use({ locale: 'en-US' });

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;
const LAYER = 'tasks-desktop.calendar-time';

async function open(page: Page, problems: string[]): Promise<void> {
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token());
  await page.goto('/#view=calendar');
  await expect(page.locator('[data-calendar-time]')).toBeVisible();
  await page.getByRole('combobox', { name: 'Show' }).selectOption('day');
  await expect(page.locator('[data-timegrid="day"]')).toBeVisible();
}

test('two open pages: a choice shows in the other one, and the choice there takes nothing back', async ({ page, context }) => {
  const problems: string[] = [];
  const second = await context.newPage();
  await open(page, problems);
  await open(second, problems);

  // the grid, and the layer: shown in the second page without a reload
  await page.locator('[data-calendar-step]').selectOption('half');
  await page.locator('[data-calendar-time-type]').selectOption('break');
  await expect.soft(second.locator('[data-calendar-step]')).toHaveValue('half');
  await expect.soft(second.locator('[data-calendar-time-type]')).toHaveValue('break');

  // what a page of another vault keeps in the same list, written without this page's doing
  const other = ['another vault', { on: true, shown: false, type: 'work' }];
  await page.evaluate(
    ([key, pair]) => localStorage.setItem(key as string, JSON.stringify([...(JSON.parse(localStorage.getItem(key as string) ?? '[]') as unknown[]), pair])),
    [LAYER, other] as const,
  );
  await second.locator('[data-calendar-time]').uncheck();
  const kept = await second.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]') as [string, unknown][], LAYER);
  expect.soft(kept).toContainEqual(other);
  expect.soft(kept.filter(([vault]) => vault !== other[0]).map(([, layer]) => layer)).toEqual([{ on: true, shown: false, type: 'break' }]);
  await expect.soft(page.locator('[data-calendar-time]')).not.toBeChecked();

  expect(problems).toEqual([]);
});
