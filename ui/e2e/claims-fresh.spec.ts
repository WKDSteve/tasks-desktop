import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectAccessible } from './a11y';
import { STATE } from './global';
import { statusField } from './menu';

// How old the claims of other machines are, over the views and in the detail. The vault of the tests shares no claims,
// so the answer is given here; that the hub reads the vault again on it is a test of the hub.

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function open(page: Page, doc: Record<string, unknown>): Promise<() => number> {
  let asked = 0;
  await page.route('**/api/tasks/claims_refresh', async (route) => {
    asked += 1;
    await route.fulfill({ json: { schema: 'tasks-export/1', kind: 'tasks.claims_refresh', digest: 'sha256:0', ...doc } }).catch(() => undefined);
  });
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.locator('button.row').first()).toBeVisible();
  return () => asked;
}
const windowIsBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

test('claims that are old are said in the status bar, fresh ones only in the detail', async ({ page }, info) => {
  const asked = await open(page, { shared: true, reached: false, as_of: '2026-12-25T09:00:00Z', age: 1500, claims_rev: 'sha256:a' });
  const line = statusField(page, 'claims');
  await expect(async () => {
    await windowIsBack(page);
    await expect(line).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(line.locator('.kit-status-text')).toHaveText('claims 25 min old');
  await line.getByRole('button').click();
  await expect(line).toContainText('Claims of other machines: as of 25 min ago; origin does not answer.');
  expect(asked(), 'asked once, however often the window comes back').toBe(1);
  await info.attach('claims-old', { body: await page.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Escape');
  await page.locator('button.row').first().click();
  await expect(page.getByTestId('claims-fresh')).toHaveText('Claims of other machines: as of 25 min ago; origin does not answer.');
  await expectAccessible(page, 'the list with old claims');
  await page.getByTestId('claims-fresh').scrollIntoViewIfNeeded();
  await info.attach('claims-detail', { body: await page.screenshot(), contentType: 'image/png' });
});

test('a vault that shares no claims says nothing of them', async ({ page }) => {
  const asked = await open(page, { shared: false });
  await expect(async () => {
    await windowIsBack(page);
    expect(asked()).toBe(1);
  }).toPass();
  await page.locator('button.row').first().click();
  await expect(statusField(page, 'claims')).toHaveCount(0);
  await expect(page.getByTestId('claims-fresh')).toHaveCount(0);
});
