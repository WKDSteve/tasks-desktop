import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectAccessible } from './a11y';
import { STATE } from './global';

// The model a task recommends: set and emptied in the detail, shown among its facts, and kept by the filter.

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

/** Where the pictures also go, when a folder is named (`MODEL_SHOTS`). */
const shot = (name: string): string | undefined => (process.env.MODEL_SHOTS ? `${process.env.MODEL_SHOTS}/${name}.png` : undefined);

/** A step that sends one write, and its answer. */
async function written(page: Page, step: () => Promise<unknown>): Promise<void> {
  const answer = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops');
  await step();
  expect((await answer).ok()).toBe(true);
}

async function open(page: Page): Promise<void> {
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  await expect(page.locator('button.row').first()).toBeVisible();
}

test('a recommended model is set and emptied in the detail', async ({ page }, info) => {
  await open(page);
  await page.locator('button.row').first().click();
  const field = page.locator('[data-field="model"]');
  const fact = page.getByTestId('prop-model');
  await expect(fact).toHaveCount(0);
  await written(page, async () => {
    await field.fill('opus');
    await field.press('Tab');
  });
  await expect(fact).toHaveText('opus');
  await expectAccessible(page, 'the detail with a recommended model');
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 1100 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await field.scrollIntoViewIfNeeded();
      await info.attach(`model-field-${width}-${colorScheme}`, { body: await page.screenshot({ path: shot(`field-${width}-${colorScheme}`) }), contentType: 'image/png' });
      await fact.scrollIntoViewIfNeeded();
      await info.attach(`model-fact-${width}-${colorScheme}`, { body: await page.screenshot({ path: shot(`fact-${width}-${colorScheme}`) }), contentType: 'image/png' });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await written(page, async () => {
    await field.fill('');
    await field.press('Tab');
  });
  await expect(fact).toHaveCount(0);
});
