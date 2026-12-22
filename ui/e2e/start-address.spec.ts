// The address the page is drawn with is the one it opens on: a link opened in the tab, or Back, while the words of the
// page's language still load (main.ts) is not lost. The words are held here, so the time between the start of the
// script and the first paint is as long as the test needs it, not as long as the machine is busy.

import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';
import { pairingLink } from './hub';

test.use({ locale: 'en-US' });

const state = (): { config: string; token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { config: string; token: string };

/** Open the page at `path` with its words held: resolves once the page asked for them (its script ran). */
async function openHeld(page: Page, path: string, paired = true): Promise<{ release: () => void; problems: string[] }> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  if (paired) await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  const held = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  await page.route('**/assets/i18n-en-*.js', async (route) => {
    asked.resolve();
    await held.promise;
    await route.continue().catch(() => undefined);
  });
  await page.goto(path, { waitUntil: 'commit' });
  await asked.promise;
  await expect(page.getByRole('menubar')).toHaveCount(0);
  return { release: () => held.resolve(), problems };
}

const shown = (page: Page) => page.evaluate(() => location.hash);

test('a link opened in the tab before the page is drawn is where the page opens, with its task', async ({ page }) => {
  const { release, problems } = await openHeld(page, '/#view=plan');
  await page.evaluate(() => (location.hash = '#view=list&open=lib.nvim%2Fbeta'));
  release();
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.locator('button.row').first()).toBeVisible();
  await expect.poll(() => shown(page)).toContain('view=list&open=lib.nvim%2Fbeta');
  expect(problems).toEqual([]);
});

test('Back and Forward before the page is drawn: the page opens where they led', async ({ page }) => {
  const { release, problems } = await openHeld(page, '/#view=list');
  await page.evaluate(() => (location.hash = '#view=plan'));
  await page.goBack();
  expect(await shown(page)).toBe('#view=list');
  await page.goForward();
  expect(await shown(page)).toBe('#view=plan');
  release();
  await expect(page.locator('.stage-list').first()).toBeVisible();
  expect(await shown(page)).toContain('view=plan');
  // The place the page was started on is still the step before.
  await page.goBack();
  await expect(page.locator('button.row').first()).toBeVisible();
  expect(await shown(page)).toContain('view=list');
  expect(problems).toEqual([]);
});

test('a pairing link opened before the page is drawn still pairs the tab, and its code leaves the address', async ({ page }) => {
  const { release } = await openHeld(page, '/', false);
  const code = pairingLink(state().config).split('#pair=')[1] ?? '';
  await page.evaluate((c) => (location.hash = `#pair=${c}`), code);
  await expect.poll(() => shown(page)).not.toContain('pair');
  release();
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.getByRole('heading', { name: /not paired/i })).toHaveCount(0);
  expect(await shown(page)).not.toContain('pair');
});
