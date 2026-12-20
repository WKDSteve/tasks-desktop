// Meetings and calendar entries close to one another in the hour grid of the single-file page (Stefan's wish of
// 2026-12-14): short ones that follow each other within minutes are drawn one line high and stand side by side, never one
// over the other; in the week, in the day, and in a narrow window. The titles are invented.

import { expect, isMachineFault, test } from './load-guard';
import type { Locator, Page } from '@playwright/test';
import { openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const meeting = (title: string, time: string, duration: string): string =>
  ['---', `title: ${title}`, 'status: planned', `date: ${today()}`, `time: "${time}"`, `duration: ${duration}`, '---', '', `# ${title}`, ''].join('\n');

const FILES = {
  'lib.nvim/MEETINGS/near-n001.md': meeting('Near n001', '13:00', '5m'),
  'lib.nvim/MEETINGS/near-n002.md': meeting('Near n002', '13:05', '5m'),
  'lib.nvim/MEETINGS/near-n003.md': meeting('Near n003', '14:00', '15m'),
  'lib.nvim/MEETINGS/near-n004.md': meeting('Near n004', '14:15', '15m'),
};
const ENTRIES = ['- 08:00-08:10 work: Near e001', '- 08:10-08:20 work: Near e002'];

async function calendar(page: Page, view: 'week' | 'day'): Promise<Locator> {
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Calendar|Kalender)$/ }).or(page.getByRole('menuitem', { name: /^(Calendar|Kalender)$/ })).first().click();
  await expect(page.locator('[data-calendar-time]')).toBeVisible({ timeout: 30_000 });
  await page.locator('select').filter({ has: page.locator(`option[value="${view}"]`) }).first().selectOption(view);
  const grid = page.locator(`[data-timegrid="${view}"]`);
  await expect(grid.locator('[data-meeting="lib.nvim/near-n004"]')).toBeVisible({ timeout: 30_000 });
  return grid;
}

/** The boxes of the blocks drawn, by id. */
async function boxes(grid: Locator): Promise<{ id: string; x: number; y: number; w: number; h: number }[]> {
  return grid.locator('[data-meeting], [data-time-entry]').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      const el = e as HTMLElement;
      return { id: el.dataset.meeting ?? el.dataset.timeEntry ?? '', x: r.x, y: r.y, w: r.width, h: r.height };
    }),
  );
}

/** Every pair of blocks that covers one another by more than a pixel. */
function covering(list: { id: string; x: number; y: number; w: number; h: number }[]): string[] {
  const out: string[] = [];
  for (const [i, a] of list.entries()) {
    for (const b of list.slice(i + 1)) {
      const dx = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const dy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (dx > 1 && dy > 1) out.push(`${a.id} / ${b.id}`);
    }
  }
  return out;
}

async function checkGrid(page: Page, view: 'week' | 'day'): Promise<void> {
  const grid = await calendar(page, view);
  const drawn = await boxes(grid);
  expect(drawn.map((b) => b.id).toSorted()).toEqual(
    [`lib.nvim/${today()}#1`, `lib.nvim/${today()}#2`, 'lib.nvim/near-n001', 'lib.nvim/near-n002', 'lib.nvim/near-n003', 'lib.nvim/near-n004'].toSorted(),
  );
  expect(covering(drawn)).toEqual([]);
  // one line of text at least
  for (const b of drawn) expect(b.h, b.id).toBeGreaterThanOrEqual(18);
  // close ones stand side by side, not one below the other
  const at = (id: string) => drawn.find((b) => b.id === id)!;
  expect(at('lib.nvim/near-n002').x).toBeGreaterThan(at('lib.nvim/near-n001').x);
  expect(at(`lib.nvim/${today()}#2`).x).toBeGreaterThan(at(`lib.nvim/${today()}#1`).x);
}

async function open(page: Page): Promise<void> {
  await openVault(page, {
    ...vaultFiles(),
    ...FILES,
    [`lib.nvim/TIME/${today()}.md`]: ['---', `date: ${today()}`, '---', '', ...ENTRIES, ''].join('\n'),
  });
}

test('short meetings and entries close to one another stand side by side in the week, readable', async ({ page }) => {
  const seen = await watchPage(page);
  await page.setViewportSize({ width: 1400, height: 900 });
  await open(page);
  await checkGrid(page, 'week');
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('and in the day, in a narrow window', async ({ page }) => {
  const seen = await watchPage(page);
  await page.setViewportSize({ width: 480, height: 900 });
  await open(page);
  await checkGrid(page, 'day');
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
