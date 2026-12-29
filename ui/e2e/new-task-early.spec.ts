import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';
import { viewTab, viewTabs } from './menu';

// New task is a chunk of its own: what is typed after `c` while it is on its way goes to the title, not to the shortcuts.

test.use({ locale: 'en-US' });

/** Pairs, with the chunk of the dialog held until the returned function is called. */
async function pairHeld(page: Page): Promise<{ release: () => void; problems: string[]; asked: () => number }> {
  const { token } = JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  const gate = Promise.withResolvers<void>();
  let asked = 0;
  await page.route(/\/assets\/Capture-[^/]*\.js$/, async (route) => {
    asked += 1;
    await gate.promise;
    await route.continue().catch(() => undefined);
  });
  await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token);
  await page.goto('/');
  await expect(viewTabs(page)).toBeVisible();
  return { release: () => gate.resolve(), problems, asked: () => asked };
}

test('what is typed after c before the dialog is there stands in its title, and more goes behind it', async ({ page }) => {
  const { release, problems, asked } = await pairHeld(page);
  await page.keyboard.press('c');
  await expect.poll(asked).toBe(1);
  // g and l are the shortcut to the list, j moves the selection, Enter would send the form.
  await page.keyboard.type('gl jx');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await expect(viewTab(page, 'Today')).toHaveAttribute('aria-selected', 'true');
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog).toHaveCount(0);
  release();
  await expect(dialog).toBeVisible();
  const title = dialog.getByRole('textbox', { name: 'Title' });
  await expect(title).toHaveValue('gl j');
  await expect(title).toBeFocused();
  await page.keyboard.type('k');
  await expect(title).toHaveValue('gl jk');
  expect(problems).toEqual([]);
});

test('Escape before the dialog is there takes the wish back', async ({ page }) => {
  const { release, problems, asked } = await pairHeld(page);
  await page.keyboard.press('c');
  await expect.poll(asked).toBe(1);
  await page.keyboard.press('Escape');
  const came = page.waitForResponse(/\/assets\/Capture-[^/]*\.js$/);
  release();
  await came;
  // The keys belong to the page again.
  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(viewTab(page, 'List')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('dialog', { name: 'New task' })).toHaveCount(0);
  expect(problems).toEqual([]);
});
