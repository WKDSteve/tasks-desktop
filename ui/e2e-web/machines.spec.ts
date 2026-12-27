// The machines in the single-file page (no hub): the page of the machines, the choice above the finished tasks and the
// period of the statistics, computed by the engine in the page from the files of a made-up folder. With
// TASKS_E2E_SHOTS the pictures for the look.

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { closeFloat, openVault, vaultFiles, violations, watchPage } from './page';

test.use({ locale: 'en-US' });

const shots = process.env.TASKS_E2E_SHOTS;

/** Today as the page counts it (the local day of this machine), `YYYY-MM-DD`. */
function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Two tasks finished today on two made-up machines and one that names none. */
function finished(): Record<string, string> {
  const day = localDay();
  return Object.fromEntries(
    [
      ['web-machine-a', 'Machine task alpha', 'worked_on: [web-box-a]\n'],
      ['web-machine-b', 'Machine task bravo', 'finished_on: web-box-b\n'],
      ['web-machine-n', 'Machine task nowhere', ''],
    ].map(([slug, title, extra]) => [
      `lib.nvim/Backlog/TASKS/${day}_${slug}.md`,
      `---\ntitle: ${title}\nstatus: done\nkind: task\ncreated: ${day}\nupdated: ${day}\n${extra}---\n\nDone.\n`,
    ]),
  );
}

async function look(page: Page, name: string): Promise<void> {
  if (!shots) return;
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${shots}/web-${name}-${scheme}.png`, fullPage: true });
  }
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${shots}/web-${name}-375.png`, fullPage: true });
  if (size) await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: 'light' });
}

const go = (page: Page, view: string) =>
  page.evaluate((v) => {
    location.hash = `#view=${v}`;
  }, view);

test('the machines of a folder: their page, the finished tasks of one, the period of one', async ({ page }) => {
  const seen = await watchPage(page);
  await openVault(page, { ...vaultFiles(), ...finished() });
  await closeFloat(page);

  await go(page, 'machines');
  const box = page.locator('.card[data-machine="web-box-a"]');
  await expect(box).toContainText('Machine task alpha', { timeout: 30_000 });
  await expect(page.locator('.card[data-machine="web-box-b"]')).toContainText('Machine task bravo');
  await expect(page.locator('.card[data-machine="none"]')).toBeVisible();
  await look(page, 'machines');

  await go(page, 'done');
  const choice = page.getByRole('group', { name: 'Finished on' });
  await choice.locator('summary').click();
  await choice.getByRole('button', { name: 'web-box-b' }).click();
  await expect(page.getByText('Machine task bravo')).toBeVisible();
  await expect(page.getByText('Machine task alpha')).toBeHidden();
  await look(page, 'finished-of-one-machine');

  await go(page, 'stats');
  const section = page.getByRole('region', { name: 'Period and sessions' });
  await expect(section).toBeVisible({ timeout: 30_000 });
  await section.locator('[data-activity-mode]').selectOption('day');
  await expect(section.locator('[data-activity-figure="finished"] .num')).toHaveText('1', { timeout: 30_000 });
  await expect(section.locator('[data-activity-figure="balance"]')).toHaveCount(0);
  await expect(section.locator('[data-activity-machine]')).toContainText('web-box-b');
  await look(page, 'period-of-one-machine');

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
});
