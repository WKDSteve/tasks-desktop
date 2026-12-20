// The plan of Worktime as a week and a month (Stefan's wish of 2026-12-18), in the single-file page with the engine in
// the page: the day plan switches to the seven columns of its week with the entries of every day, then to the cells of
// its month with the entries listed and "+n" past three; a day there opens its day plan. Light and dark without axe
// violations. With WORKTIME_SHOTS set to a folder, the views are also saved there as pictures (for a look by hand). The
// titles are invented.

import { join } from 'node:path';
import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { openVault, vaultFiles, violations, watchPage } from './page';

/** Friday 2026-11-20, 10:00 on the wall of this machine. */
const NOW = new Date('2026-11-20T10:00:00');
const TODAY = '2026-11-20';
const TUESDAY = '2026-11-17';

const dayFile = (date: string, lines: string[]): string => ['---', `date: ${date}`, '---', '', ...lines, ''].join('\n');

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.WORKTIME_SHOTS;
  if (!dir) return;
  // tall enough for the whole plan: a picture of an element is cut at the edge of the window
  const size = page.viewportSize();
  await page.setViewportSize({ width: size?.width ?? 1280, height: 1600 });
  await page.locator('[data-worktime-plan]').screenshot({ path: join(dir, `${name}.png`) });
  if (size) await page.setViewportSize(size);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the plan switches to its week and its month and back to a day (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.clock.setFixedTime(NOW);
    const seen = await watchPage(page);
    await openVault(page, {
      ...vaultFiles(),
      [`lib.nvim/TIME/${TUESDAY}.md`]: dayFile(TUESDAY, ['- 08:30-12:00 work: Planwoche review', '- 12:00-12:30 break: Lunch']),
      [`lib.nvim/TIME/${TODAY}.md`]: dayFile(TODAY, [
        '- 08:00-09:00 work: Planwoche one',
        '- 09:00-09:30 travel: Planwoche two',
        '- 09:30-10:00 work: Planwoche three',
        '- 10:00-10:30 break: Planwoche four',
        '- 10:30-11:00 note: Planwoche five',
      ]),
    });
    await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
    await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();
    await page.locator(`td[data-day="${TODAY}"]`).click();
    const plan = page.locator('[data-worktime-plan]');
    await expect(plan).toHaveAttribute('data-worktime-plan-span', 'day', { timeout: 30_000 });

    // the week: seven columns, the entries of Tuesday and of today in theirs
    await plan.getByRole('radio', { name: /^(Week|Woche)$/ }).check();
    await expect(plan.locator('[data-col]')).toHaveCount(7, { timeout: 30_000 });
    await expect(plan.locator(`[data-col="${TUESDAY}"] .entry[data-time-entry="lib.nvim/${TUESDAY}#1"]`)).toBeVisible({ timeout: 30_000 });
    await expect(plan.locator(`[data-col="${TODAY}"] .entry`)).toHaveCount(5);
    expect(await violations(page)).toEqual([]);
    await shot(page, `week-${scheme}`);

    // the month: a cell per day, three entries of today and +2, the entries of Tuesday
    await plan.getByRole('radio', { name: /^(Month|Monat)$/ }).check();
    await expect(plan.locator('[data-month-cell]')).toHaveCount(30, { timeout: 30_000 });
    await expect(plan.locator(`[data-month-cell="${TODAY}"] [data-time-entry]`)).toHaveCount(3);
    await expect(plan.locator(`[data-month-more="${TODAY}"]`)).toHaveText('+2');
    await expect(plan.locator(`[data-month-cell="${TUESDAY}"] [data-time-entry]`)).toHaveCount(2);
    expect(await violations(page)).toEqual([]);
    await shot(page, `month-${scheme}`);

    // the keys: Tab reaches today, an arrow the day before, Enter opens its day plan
    await page.locator(`[data-month-day="${TODAY}"]`).focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator(`[data-month-day="2026-11-13"]`)).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(plan).toHaveAttribute('data-worktime-plan', '2026-11-14');
    await expect(plan).toHaveAttribute('data-worktime-plan-span', 'day');

    // +n opens the day too
    await plan.getByRole('radio', { name: /^(Month|Monat)$/ }).check();
    await plan.locator(`[data-month-more="${TODAY}"]`).click();
    await expect(plan).toHaveAttribute('data-worktime-plan', TODAY);
    await expect(plan.locator(`[data-col="${TODAY}"] .entry`)).toHaveCount(5, { timeout: 30_000 });
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  });
}
