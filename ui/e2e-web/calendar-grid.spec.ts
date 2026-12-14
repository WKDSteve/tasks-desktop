// The grid of the hour grid in the single-file page (Stefan's wish of 2026-12-14): chosen beside "Show", it is what a
// drag over empty time snaps to (the form of the new meeting shows it), the lines follow it, and it stays for the folder.
// The grid of whole days makes a day-long meeting and offers no edge. Moving a meeting is the DOM tests' (the keys) and
// the hub's browser tests'. The titles are invented.

import { expect, test, type Locator, type Page } from '@playwright/test';
import { openVault, vaultFiles, violations, watchPage } from './page';

/** A day on the wall of this machine, `YYYY-MM-DD`, `n` days from today. */
function day(n = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const FILE = 'lib.nvim/MEETINGS/grid-g001.md';
const MEETING = ['---', 'title: Grid g001', 'status: planned', `date: ${day()}`, 'time: "10:00"', 'duration: 1h', '---', '', '# Grid g001', ''].join('\n');

async function week(page: Page): Promise<Locator> {
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Calendar|Kalender)$/ }).or(page.getByRole('menuitem', { name: /^(Calendar|Kalender)$/ })).first().click();
  await page.locator('select').filter({ has: page.locator('option[value="week"]') }).first().selectOption('week');
  const grid = page.locator('[data-timegrid="week"]');
  await expect(grid.locator('[data-meeting="lib.nvim/grid-g001"]')).toBeVisible({ timeout: 30_000 });
  return grid;
}


/** Drag over the empty time of today's column from `from` to `to` (minutes of the day). */
async function sketch(page: Page, grid: Locator, from: number, to: number): Promise<void> {
  const col = grid.locator(`[data-col="${day()}"]`);
  await grid.locator('[data-meeting="lib.nvim/grid-g001"]').scrollIntoViewIfNeeded();
  const box = (await col.boundingBox())!;
  // the right part of the column: the meeting stands at 10:00, the drag goes beside nothing
  const x = box.x + box.width * 0.5;
  await page.mouse.move(x, box.y + from * 0.8);
  await page.mouse.down();
  await page.mouse.move(x, box.y + ((from + to) / 2) * 0.8, { steps: 4 });
  await page.mouse.move(x, box.y + to * 0.8, { steps: 4 });
  await page.mouse.up();
}

test('a drag over empty time snaps to the grid chosen: an hour, a minute, and whole days make a day-long meeting', async ({ page }) => {
  const seen = await watchPage(page);
  await page.setViewportSize({ width: 1400, height: 900 });
  await openVault(page, { ...vaultFiles(), [FILE]: MEETING });
  const grid = await week(page);
  const step = page.locator('[data-calendar-step]');
  await expect(step).toHaveValue('quarter');
  const form = page.getByRole('dialog', { name: 'New meeting' });
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(form).toHaveCount(0);
  };

  // an hour: 13:20 to 14:10 is 13:00 to 15:00
  await step.selectOption('hour');
  await expect(grid.locator(`[data-col="${day()}"]`)).toHaveCSS('--row', '48px');
  await sketch(page, grid, 13 * 60 + 20, 14 * 60 + 10);
  await expect(form).toBeVisible();
  await expect(form.locator('[data-meeting-time]')).toHaveValue('13:00');
  await expect(form.locator('input[placeholder="60m"]')).toHaveValue('2h');
  await close();

  // a minute: the middle of 13:07 to that of 13:49 is 13:07 to 13:50
  await step.selectOption('minute');
  await sketch(page, grid, 13 * 60 + 7.5, 13 * 60 + 49.5);
  await expect(form.locator('[data-meeting-time]')).toHaveValue('13:07');
  await expect(form.locator('input[placeholder="60m"]')).toHaveValue('43m');
  await close();

  // whole days: the meeting lasts all day; a meeting in the grid offers no edge to pull
  await step.selectOption('day');
  await expect(grid.locator('.block[data-meeting="lib.nvim/grid-g001"] [data-resize]')).toHaveCount(0);
  await sketch(page, grid, 13 * 60, 14 * 60);
  await expect(form.getByRole('checkbox', { name: /All day/ })).toBeChecked();
  expect(await violations(page)).toEqual([]);
  await close();

  expect(seen.errors).toEqual([]);
});

test('the choice stays for the folder when the page is opened again', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await openVault(page, { ...vaultFiles(), [FILE]: MEETING });
  await week(page);
  await page.locator('[data-calendar-step]').selectOption('half');
  await page.reload();
  await page.getByRole('button', { name: /Choose folder/ }).click();
  await page.getByText('Eta tests').first().waitFor({ timeout: 30_000 });
  await week(page);
  await expect(page.locator('[data-calendar-step]')).toHaveValue('half');
});
