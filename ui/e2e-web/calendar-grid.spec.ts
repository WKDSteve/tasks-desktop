// The grid of the hour grid in the single-file page (Stefan's wish of 2026-12-14): chosen beside "Show", it is what a
// drag over empty time and a drag of a meeting snap to (the form of the new meeting and the file on the fake disk show
// it), the lines follow it, and it stays for the folder. The grid of whole days makes a day-long meeting and offers no
// edge. And the meetings are written at all: made with a participant, moved by a key and by the mouse. The titles are
// invented.

import { expect, isMachineFault, test } from './load-guard';
import type { Locator, Page } from '@playwright/test';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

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


/** The pixels of a minute in each grid (the zoom: `gridStep.pxPerHour`). */
const PX = { minute: 3.2, quarter: 0.8, half: 40 / 60, hour: 32 / 60, day: 0.4 } as const;

/** Drag over the empty time of today's column from `from` to `to` (minutes of the day), at `px` pixels a minute. */
async function sketch(page: Page, grid: Locator, from: number, to: number, px: number = PX.quarter): Promise<void> {
  const col = grid.locator(`[data-col="${day()}"]`);
  // the minute `from` in view first (the grid scrolls inside itself)
  await grid.locator('.scroll').evaluate((el, y) => (el.scrollTop = y), Math.max(0, from * px - 100));
  const box = (await col.boundingBox())!;
  // the right part of the column: the meeting stands at 10:00, the drag goes beside nothing
  const x = box.x + box.width * 0.5;
  await page.mouse.move(x, box.y + from * px);
  await page.mouse.down();
  await page.mouse.move(x, box.y + ((from + to) / 2) * px, { steps: 4 });
  await page.mouse.move(x, box.y + to * px, { steps: 4 });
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
  await expect(grid.locator(`[data-col="${day()}"]`)).toHaveCSS('--row', '32px');
  await sketch(page, grid, 13 * 60 + 20, 14 * 60 + 10, PX.hour);
  await expect(form).toBeVisible();
  await expect(form.locator('[data-meeting-time]')).toHaveValue('13:00');
  await expect(form.locator('input[placeholder="60m"]')).toHaveValue('2h');
  await close();

  // a minute: the middle of 13:07 to that of 13:49 is 13:07 to 13:50
  await step.selectOption('minute');
  await sketch(page, grid, 13 * 60 + 7.5, 13 * 60 + 49.5, PX.minute);
  await expect(form.locator('[data-meeting-time]')).toHaveValue('13:07');
  await expect(form.locator('input[placeholder="60m"]')).toHaveValue('43m');
  await close();

  // whole days: the meeting lasts all day; a meeting in the grid offers no edge to pull
  await step.selectOption('day');
  await expect(grid.locator('.block[data-meeting="lib.nvim/grid-g001"] [data-resize]')).toHaveCount(0);
  await sketch(page, grid, 13 * 60, 14 * 60, PX.day);
  await expect(form.getByRole('checkbox', { name: /All day/ })).toBeChecked();
  expect(await violations(page)).toEqual([]);
  await close();

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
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

/** Press the mouse near the top of `from`, move it by `dy` in steps, let go. */
async function dragBy(page: Page, from: Locator, dy: number): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  const box = (await from.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + Math.min(box.height / 2, 8);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy / 2, { steps: 5 });
  await page.mouse.move(x, y + dy, { steps: 5 });
  await page.mouse.up();
}

const timeOf = async (page: Page, file: string): Promise<string | undefined> => /^time: "?(\d\d:\d\d)"?$/m.exec((await disk(page))[file] ?? '')?.[1];

test('a meeting is made with a participant, moved by a key and dragged to the next full hour', async ({ page }) => {
  const seen = await watchPage(page);
  // noon of today: the meeting of 15:00 is still to come, so its page opens on its preparation with the participants
  // (after 16:00 it would open on its result, without them)
  const [y, m, d] = day().split('-').map(Number) as [number, number, number];
  await page.clock.setFixedTime(new Date(y, m - 1, d, 12, 0));
  await page.setViewportSize({ width: 1400, height: 900 });
  await openVault(page, { ...vaultFiles(), [FILE]: MEETING });
  const grid = await week(page);

  // made: the form from a drag over empty time, a participant, the file with its section of participants
  await sketch(page, grid, 15 * 60, 16 * 60);
  const form = page.getByRole('dialog', { name: 'New meeting' });
  await form.locator('[data-meeting-title]').fill('Grid g002');
  await form.getByRole('button', { name: 'Add a participant' }).click();
  await form.getByPlaceholder('Name').fill('Rick');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });
  // the area the form offers first; the file of the meeting is below its MEETINGS
  const made = new RegExp(`/MEETINGS/grid-g002-${day()}\\.md$`);
  await expect.poll(async () => Object.keys(await disk(page)).find((f) => made.test(f)), { timeout: 15_000 }).toBeTruthy();
  const file = Object.keys(await disk(page)).find((f) => made.test(f))!;
  await expect.poll(async () => (await disk(page))[file], { timeout: 15_000 }).toContain('Rick');
  // its page opens; the participant is there (written with `set_section`)
  const meetingPage = page.getByRole('dialog', { name: /Grid g002/ });
  await expect(meetingPage.getByText('Rick')).toBeVisible();
  await meetingPage.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(meetingPage).toHaveCount(0);

  // moved by a key: a quarter hour
  const open = grid.locator('.block[data-meeting="lib.nvim/grid-g001"] .open');
  await open.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => timeOf(page, FILE), { timeout: 15_000 }).toBe('10:15');
  // the page takes a drag only when the write of the key is over: the grid says it is busy until then
  await expect(grid).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });

  // dragged with the grid of an hour: 40 minutes down is the next full hour
  await page.locator('[data-calendar-step]').selectOption('hour');
  await expect(grid.locator('.block[data-meeting="lib.nvim/grid-g001"]')).toHaveCSS('top', `${615 * PX.hour}px`, { timeout: 15_000 });
  await dragBy(page, open, 40 * PX.hour);
  await expect.poll(() => timeOf(page, FILE), { timeout: 15_000 }).toBe('11:00');

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
