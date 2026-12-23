import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';

// The page Look up (Help > Look up) against the real hub: the commands of the engine from the build, the search, a command
// copied with one click, a document drawn from its Markdown and shown as written. The texts are the build's, so nothing
// here reads a file of the machine; a policy the page breaks (CSP) is red like an accessibility violation.

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function open(page: Page): Promise<void> {
  await watchViolations(page);
  // the page's own policy blocks reading the clipboard from a test: what the page writes is kept instead
  await page.addInitScript(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void w.__copied.push(text) },
    });
  });
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  await expect(page.getByRole('menubar')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Look up', exact: true }).click();
  await expect(page.locator('[data-lookup-item]').first()).toBeVisible();
}

test('Look up is in Help and lists the commands of the engine, then its documents', async ({ page }) => {
  await open(page);
  await expect(page).toHaveURL(/view=lookup/);
  await expect(page.locator('[data-lookup-item="commands:claim"]')).toHaveCount(1);
  await expect(page.locator('[data-lookup-source=workflows]')).toBeVisible();
  await expectAccessible(page, 'the page Look up');
  expect(await violations(page)).toEqual([]);
});

test('a search narrows the list, and a command is copied with one click', async ({ page }) => {
  await open(page);
  await page.locator('[data-lookup-search]').fill('claim');
  await expect(page.locator('[data-lookup-item="commands:claim"]')).toBeVisible();
  await page.locator('[data-lookup-item="commands:claim"]').click();
  const code = page.locator('[data-lookup-text="commands:claim"]');
  await expect(code).toContainText('claim');
  await expect(code).toHaveAttribute('translate', 'no');
  await page.locator('[data-lookup-copy=command]').click();
  await expect(page.locator('[data-lookup-said]')).toHaveText('Copied');
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual(['tasks claim']);
  await page.locator('[data-lookup-search]').fill('zzqxjv no such word');
  await expect(page.locator('[data-lookup-none]')).toBeVisible();
});

test('a document is drawn as Markdown and shown as written on the switch', async ({ page }) => {
  await open(page);
  await page.locator('[data-lookup-source=workflows]').click();
  await page.locator('[data-lookup-item]').nth(1).click();
  const reader = page.locator('[data-lookup-reader] [data-lookup-text]');
  await expect(reader).toBeVisible();
  expect(await reader.evaluate((el) => el.tagName)).toBe('DIV');
  await page.locator('[data-lookup-mode=plain]').click();
  expect(await page.locator('[data-lookup-reader] [data-lookup-text]').evaluate((el) => el.tagName)).toBe('PRE');
  await expectAccessible(page, 'a document shown as written');
});
