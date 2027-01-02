// The short report in the web variant: no hub and no checkouts, so what it shows comes from the texts of the folder
// (`ALL/ROADMAP/kurzberichte/`).

import type { Page } from '@playwright/test';
import { setOption } from '../e2e/options';
import { goTo } from '../e2e/menu';
import { expect, test } from './load-guard';
import { openVault, vaultFiles, violations, watchPage } from './page';

const two = (n: number) => String(n).padStart(2, '0');

/** A report file of the hour before last, in UTC, so it falls into "the last 8 hours" whatever zone the browser is in. */
function report(): [string, string] {
  const at = new Date(Date.now() - 2 * 3_600_000);
  const day = `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
  const hour = at.getUTCHours();
  const text = `tz: +00:00\n\n## ${two(hour)}:00 bis ${two((hour + 1) % 24)}:00\nZahlen: commits=7 done=3\n\nWhat the **web** page read.\n`;
  return [`ALL/ROADMAP/kurzberichte/${day}.md`, text];
}

const figure = (page: Page, name: string) => page.locator('.figure', { has: page.locator('dt', { hasText: name }) }).first().locator('dd');

test('shows the texts of the folder and counts from them, with no commits of repositories', async ({ page }) => {
  const watch = await watchPage(page);
  const [path, text] = report();
  await openVault(page, { ...vaultFiles(), [path]: text });
  await setOption(page, 'look', 'Short report (experimental)');
  await goTo(page, 'Short report (experimental)');
  await expect(page.getByText('What the web page read.')).toBeVisible();
  await expect(figure(page, 'Commits')).toHaveText('7');
  await expect(page.getByText('Counted from the texts in the vault')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'By repository' })).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  expect(watch.requests ?? []).toEqual([]);
});
