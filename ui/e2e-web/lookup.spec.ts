// The page Look up (Help > Look up) in the single-file page opened from disk: its texts are the build's, so it needs no
// vault folder to read and asks the page for no request; a command is copied with one click, a document is drawn as
// Markdown and shown as written on the switch. The engine's list of commands is a frozen copy (ui/src/reference).

import { expect, test } from './load-guard';
import { openVault, vaultFiles, violations, watchPage } from './page';

test.use({ locale: 'en-US' });

test('Look up: the commands of the engine, a search, a command copied, a document as written', async ({ page }) => {
  const seen = await watchPage(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void w.__copied.push(text) },
    });
  });
  await openVault(page, vaultFiles());
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Look up', exact: true }).click();
  await expect(page.locator('[data-lookup-item="commands:claim"]')).toBeVisible({ timeout: 30_000 });

  await page.locator('[data-lookup-search]').fill('claim');
  await page.locator('[data-lookup-item="commands:claim"]').click();
  await expect(page.locator('[data-lookup-text="commands:claim"]')).toHaveAttribute('translate', 'no');
  await page.locator('[data-lookup-copy=command]').click();
  await expect(page.locator('[data-lookup-said]')).toHaveText('Copied');
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual(['tasks claim']);

  await page.locator('[data-lookup-search]').fill('');
  await page.locator('[data-lookup-source=workflows]').click();
  await page.locator('[data-lookup-item]').nth(1).click();
  expect(await page.locator('[data-lookup-reader] [data-lookup-text]').evaluate((el) => el.tagName)).toBe('DIV');
  await page.locator('[data-lookup-mode=plain]').click();
  expect(await page.locator('[data-lookup-reader] [data-lookup-text]').evaluate((el) => el.tagName)).toBe('PRE');

  expect(await violations(page)).toEqual([]);
  expect(seen.requests).toEqual([]);
});
