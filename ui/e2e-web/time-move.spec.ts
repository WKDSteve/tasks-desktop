// Calendar entries move in the hour grid of the single-file page (Stefan's wish of 2026-12-14, "az im Kalender
// ziehen"): dragged by the body an hour later, pulled at the lower edge half an hour longer, moved to the next day with
// Shift+right; the day files on the disk have each change, and Undo of the toast takes each back. The titles are
// invented.

import { expect, isMachineFault, test } from './load-guard';
import type { Locator, Page } from '@playwright/test';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';
import { goTo } from '../e2e/menu';

function day(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function drag(page: Page, from: Locator, dy: number): Promise<void> {
  const box = (await from.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + Math.min(box.height / 2, box.height - 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy / 2, { steps: 4 });
  await page.mouse.move(x, y + dy, { steps: 4 });
  await page.mouse.up();
}

test('a calendar entry is dragged, made longer, moved to the next day, and Undo takes it back', async ({ page }) => {
  test.slow();
  const seen = await watchPage(page);
  // noon of today: the grid shows the morning a scroll away, and now is outside the entries
  const [y, m, d] = day().split('-').map(Number) as [number, number, number];
  await page.clock.setFixedTime(new Date(y, m - 1, d, 12, 0));
  const file = `lib.nvim/TIME/${day()}.md`;
  await openVault(page, {
    ...vaultFiles(),
    [file]: ['---', `date: ${day()}`, '---', '', '- 09:00-10:00 work: Move t001', ''].join('\n'),
  });
  await goTo(page, 'Time');
  await page.locator('select').filter({ has: page.locator('option[value="day"]') }).first().selectOption('day');
  const grid = page.locator('[data-timegrid="day"]');
  const entry = grid.locator(`.entry[data-time-entry="lib.nvim/${day()}#1"]`);
  await expect(entry).toBeVisible({ timeout: 30_000 });
  await grid.locator('.scroll').evaluate((el) => (el.scrollTop = 8 * 48));
  // the pointer goes by position: the entry in the middle of the page, not under the status bar
  await entry.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  // the day file can show a write before its answer is back; until then the entry takes no drag and no key (not
  // `movable`, `app.locked`): each step waits for the write before it to be done
  const ready = () => expect(entry).toHaveClass(/\bmovable\b/, { timeout: 15_000 });

  await ready();
  // the body an hour down (48 px an hour in the grid of a quarter hour)
  await drag(page, entry.locator('[data-span]'), 48);
  await expect.poll(async () => (await disk(page))[file], { timeout: 15_000 }).toContain('- 10:00-11:00 work: Move t001');

  await ready();
  // the lower edge half an hour down
  await drag(page, entry.locator('[data-time-resize]'), 24);
  await expect.poll(async () => (await disk(page))[file], { timeout: 15_000 }).toContain('- 10:00-11:30 work: Move t001');

  // Undo of the toast: the length before
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await disk(page))[file], { timeout: 15_000 }).toContain('- 10:00-11:00 work: Move t001');

  await ready();
  // Shift+right: to the next day's file
  await entry.focus();
  await page.keyboard.press('Shift+ArrowRight');
  const next = `lib.nvim/TIME/${day(1)}.md`;
  await expect.poll(async () => (await disk(page))[next] ?? '', { timeout: 15_000 }).toContain('- 10:00-11:00 work: Move t001');
  await expect.poll(async () => (await disk(page))[file] ?? '', { timeout: 15_000 }).not.toContain('Move t001');

  // Undo: back on its day (added again there, taken from the next)
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await disk(page))[file] ?? '', { timeout: 15_000 }).toContain('- 10:00-11:00 work: Move t001');
  await expect.poll(async () => (await disk(page))[next] ?? '', { timeout: 15_000 }).not.toContain('Move t001');

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
