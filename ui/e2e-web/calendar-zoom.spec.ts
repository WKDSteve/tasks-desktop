// The zoom of the hour grid in the single-file page (Stefan's choice of 2026-12-14): the height of an hour follows the
// grid (192 px for a minute, 48 for a quarter hour, 24 for whole days); two short meetings close to one another never
// cover each other at any zoom; another zoom keeps the minute on top, and the line of now in view; in a wide and in a
// narrow window. The titles are invented.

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
  'lib.nvim/MEETINGS/zoom-z001.md': meeting('Zoom z001', '13:00', '5m'),
  'lib.nvim/MEETINGS/zoom-z002.md': meeting('Zoom z002', '13:05', '5m'),
  'lib.nvim/MEETINGS/zoom-z003.md': meeting('Zoom z003', '09:00', '1h'),
};

async function grid(page: Page, view: 'week' | 'day'): Promise<Locator> {
  // now is 03:00 today: out of view with 10:00 on top, so the minute on top is what stays there
  const [y, m, d] = today().split('-').map(Number) as [number, number, number];
  await page.clock.setFixedTime(new Date(y, m - 1, d, 3, 0));
  await openVault(page, { ...vaultFiles(), ...FILES });
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Calendar|Kalender)$/ }).or(page.getByRole('menuitem', { name: /^(Calendar|Kalender)$/ })).first().click();
  await page.locator('select').filter({ has: page.locator(`option[value="${view}"]`) }).first().selectOption(view);
  const g = page.locator(`[data-timegrid="${view}"]`);
  await expect(g.locator('[data-meeting="lib.nvim/zoom-z002"]')).toBeAttached({ timeout: 30_000 });
  return g;
}

/** Every pair of meetings that covers one another by more than a pixel. */
async function covering(g: Locator): Promise<string[]> {
  const list = await g.locator('.block[data-meeting]').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { id: (e as HTMLElement).dataset.meeting ?? '', x: r.x, y: r.y, w: r.width, h: r.height };
    }),
  );
  const out: string[] = [];
  for (const [i, a] of list.entries()) {
    for (const b of list.slice(i + 1)) {
      const dx = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const dy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (dx > 1 && dy > 1) out.push(`${a.id} / ${b.id}`);
    }
  }
  for (const b of list) if (b.h < 18) out.push(`${b.id} only ${b.h} px high`);
  return out;
}

const HOUR = { minute: 192, quarter: 48, half: 40, hour: 32, day: 24 } as const;

async function zoomWalk(page: Page, g: Locator, span: string): Promise<void> {
  const step = page.locator('[data-calendar-step]');
  const scroll = g.locator('.scroll');
  for (const grid of ['minute', 'quarter', 'half', 'hour', 'day'] as const) {
    await step.selectOption(grid);
    // an hour long, so it is as high as an hour
    await expect.poll(async () => Math.round((await g.locator('.block[data-meeting="lib.nvim/zoom-z003"]').boundingBox())?.height ?? 0)).toBe(HOUR[grid]);
    await g.locator('[data-meeting="lib.nvim/zoom-z001"]').scrollIntoViewIfNeeded();
    expect(await covering(g), grid).toEqual([]);
    await expect(g.locator('.block[data-meeting="lib.nvim/zoom-z003"] [data-span]')).toHaveText(span);
  }

  // the minute on top stays where it was: 10:00 in the grid of a quarter hour, still 10:00 in that of a minute
  await step.selectOption('quarter');
  await scroll.evaluate((el) => (el.scrollTop = 10 * 48));
  await step.selectOption('minute');
  await expect.poll(() => scroll.evaluate((el) => Math.round(el.scrollTop / 192 * 60))).toBe(10 * 60);

  // the line of now, in view before, is in view after a deeper zoom
  await step.selectOption('day');
  const now = g.locator('[data-now]');
  await now.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await step.selectOption('minute');
  const seen = async (): Promise<boolean> => {
    const n = (await now.boundingBox())!;
    const s = (await scroll.boundingBox())!;
    return n.y >= s.y - 1 && n.y <= s.y + s.height + 1;
  };
  await expect.poll(seen).toBe(true);
}

test('the grid zooms: an hour as high as the grid says, close meetings side by side at every zoom, the view held', async ({ page }) => {
  const seen = await watchPage(page);
  await page.setViewportSize({ width: 1400, height: 900 });
  const g = await grid(page, 'week');
  // the week: the beginning and the length behind the hourglass
  await zoomWalk(page, g, '09:00 1:00');
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('and in the day, in a narrow window', async ({ page }) => {
  const seen = await watchPage(page);
  await page.setViewportSize({ width: 480, height: 800 });
  const g = await grid(page, 'day');
  // the day: the end too, after an arrow
  await zoomWalk(page, g, '09:00→10:00 1:00');
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
