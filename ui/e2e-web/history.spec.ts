// The history of a figure in the single-file page (no hub), in Chromium with a folder it may write: "Start the history
// today" writes the month of the series (`_Telemetry/history/<month>.jsonl`) into the folder, and a fresh start of the
// page on that folder reads it again. A month that is too large is named, and the tasks are written all the same.

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { closeFloat, disk, openVault, vaultFiles, violations, watchPage } from './page';

test.use({ locale: 'en-US' });

const MONTH = /^_Telemetry\/history\/\d{4}-\d{2}\.jsonl$/;

async function openHistory(page: Page) {
  await closeFloat(page);
  await page.evaluate(() => {
    location.hash = '#view=statshistory';
  });
  const section = page.getByRole('region', { name: 'History' });
  await expect(section).toBeVisible({ timeout: 30_000 });
  return section;
}

test('the history is started in the folder, and a new start of the page reads it again', async ({ page }) => {
  const seen = await watchPage(page);
  const files = vaultFiles();
  expect(Object.keys(files).filter((p) => p.startsWith('_Telemetry/'))).toEqual([]);
  await openVault(page, files);
  let section = await openHistory(page);
  await expect(section.locator('[data-history-empty="no-series"]')).toContainText('keeps no history');
  await section.getByRole('button', { name: 'Start the history today' }).click();
  await expect(section.getByRole('img')).toBeVisible({ timeout: 30_000 });

  const after = await disk(page);
  const months = Object.keys(after).filter((p) => MONTH.test(p));
  expect(months).toHaveLength(1);
  const rows = (after[months[0] as string] as string).trim().split('\n').map((line) => JSON.parse(line) as { area: string });
  expect(rows.map((r) => r.area)).toContain('lib.nvim');
  // nothing but the series was written
  expect(Object.keys(after).filter((p) => after[p] !== files[p] && !p.startsWith('_Telemetry/history/'))).toEqual([]);

  // the page anew, on the folder as it is now (it opens on the view it was left on: the list, which `openVault` waits for)
  await page.evaluate(() => {
    location.hash = '#view=list';
  });
  await expect(page.getByText('Eta tests').first()).toBeVisible();
  await page.goto('about:blank');
  await openVault(page, after);
  section = await openHistory(page);
  await expect(section.getByRole('img')).toBeVisible({ timeout: 30_000 });
  await expect(section.locator('[data-history-empty], [data-history-unread]')).toHaveCount(0);

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
});

test('a month that is too large is named and left as it is', async ({ page }) => {
  const month = '_Telemetry/history/2026-01.jsonl';
  const large = 'x'.repeat(1024 * 1024 + 1);
  await openVault(page, { ...vaultFiles(), [month]: large });
  const section = await openHistory(page);
  await expect(section.locator('[data-history-unread]')).toContainText('2026-01.jsonl', { timeout: 30_000 });
  await expect(section.getByRole('button', { name: 'Start the history today' })).toHaveCount(0);
  expect((await disk(page))[month] === large).toBe(true);
});

test('a number of the overview and one of the statistics open the history with their figure', async ({ page }) => {
  const seen = await watchPage(page);
  await openVault(page, vaultFiles());
  const section = page.getByRole('region', { name: 'History' });
  for (const [view, chosen] of [
    ['today', '[data-history="estimated"]'],
    ['stats', '[data-history="effort"]'],
  ] as const) {
    await closeFloat(page);
    await page.evaluate((v) => {
      location.hash = `#view=${v}`;
    }, view);
    const number = page.locator(chosen).first();
    await expect(number).toBeVisible({ timeout: 30_000 });
    await number.click();
    await expect(section).toBeVisible();
    await expect(section.locator('[data-history-metric]')).toHaveValue(view === 'today' ? 'withValue' : 'effortDays');
    // the way back is the overview's: inside the statistics the history is one of their views
    const back = section.getByRole('button', { name: 'Back to the overview' });
    if (view === 'stats') {
      await expect(back).toHaveCount(0);
      continue;
    }
    await back.click();
    await expect(section).toHaveCount(0);
    await expect(number).toBeVisible();
  }
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
});
