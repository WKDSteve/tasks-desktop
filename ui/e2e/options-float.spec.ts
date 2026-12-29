import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expectAccessible, violations, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { inViewOptions, menuTab } from './menu';
import { closeOptions, openOptions } from './options';

// The options as one float: the forms that were dialogs of their own are tabs of it, the page behind stays usable, what
// was entered is not lost without a question, and the focus is where the person is. The tiles of Today are chosen where
// they are shown. Nothing is saved to the hub here.

test.use({ locale: 'en-US', viewport: { width: 1280, height: 800 } });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page, start: string): Promise<void> {
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(start);
  await expect(page.getByRole('menubar')).toBeVisible();
}

const float = (page: Page) => page.locator('dialog.options');

for (const [tab, title, field] of [
  ['engine_vars', 'Engine variables', '[data-engine-vars-new]'],
  ['reading', 'Reading places', '[data-reading-new]'],
  ['mail_account', 'Mail account', '[data-mail-field="host"]'],
  ['calendar_address', 'Calendar address', '[data-time-feed]'],
  ['time_types', 'Time types', '[data-types-new="type"]'],
] as const) {
  test(`options: ${title} is a tab, with the focus on it, and Escape leads back`, async ({ page }) => {
    await pair(page, '/#view=list');
    await openOptions(page, tab);
    await expect(float(page).getByRole('tab', { name: title, exact: true })).toBeFocused();
    await expect(float(page).getByRole('tabpanel', { name: title, exact: true })).toBeVisible();
    await expect(float(page).locator(field).first()).toBeVisible();
    // No other dialog stands over the page.
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page, `options: ${title}, ${colorScheme}`);
      await page.screenshot({ path: test.info().outputPath(`options-${tab}-${colorScheme}.png`) });
    }
    // An open hint takes the first Escape.
    await page.keyboard.press('Escape');
    if (await float(page).isVisible()) await page.keyboard.press('Escape');
    await expect(float(page)).toBeHidden();
    await expect(menuTab(page, 'Options')).toBeFocused();
    expect(await violations(page)).toEqual([]);
  });
}

test('options: the page behind stays usable and shows a change at once', async ({ page }) => {
  await pair(page, '/#view=list');
  await openOptions(page, 'look');
  await float(page).getByRole('radio', { name: 'Dark' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // another view while they are open
  await page.getByRole('tab', { name: 'Board', exact: true }).click();
  await expect(page).toHaveURL(/view=board/);
  await expect(float(page)).toBeVisible();
  await float(page).getByRole('radio', { name: 'System' }).check();
  await closeOptions(page);
});

test('options: what was entered in a form is asked about on every way out', async ({ page }) => {
  await pair(page, '/#view=list');
  await openOptions(page, 'mail_account');
  const host = float(page).locator('[data-mail-field="host"]');
  const ask = float(page).locator('.leave-ask');
  await host.fill('smtp.example.org');
  await float(page).getByRole('tab', { name: 'Lists', exact: true }).click();
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Keep editing' })).toBeVisible();
  await expectAccessible(page, 'the question before what was entered is lost');
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(host).toHaveValue('smtp.example.org');
  await host.press('Escape');
  if (!(await ask.isVisible())) await page.keyboard.press('Escape');
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await ask.getByRole('button', { name: 'Discard' }).click();
  await expect(float(page)).toBeHidden();
  await openOptions(page, 'mail_account');
  await expect(host).toHaveValue('');
});

test('options: every tab is an entry of the palette', async ({ page }) => {
  await pair(page, '/#view=list');
  // the key counts once the list is there
  await expect(page.locator('button.row').first()).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Options: Mail account');
  await page.getByRole('option', { name: /Options: Mail account/ }).first().click();
  await expect(float(page).getByRole('tab', { name: 'Mail account' })).toHaveAttribute('aria-selected', 'true');
});

test('options: as narrow as a phone they are a sheet, and a message stands above it', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await pair(page, '/#view=list');
  await openOptions(page, 'hub');
  const box = (await float(page).boundingBox())!;
  expect(Math.round(box.width)).toBe(375);
  expect(Math.round(box.y + box.height)).toBe(760);
  // The notice of the system is refused in the test browser: the page says so.
  await openOptions(page, 'messages');
  // the row of the tabs scrolls: the open one is in sight
  await expect(float(page).getByRole('tab', { name: 'Messages' })).toBeInViewport({ ratio: 0.99 });
  await expect(float(page).getByRole('tab', { name: 'Messages' })).toBeFocused();
  await page.evaluate(() => {
    Object.defineProperty(Notification, 'requestPermission', { value: async () => 'denied' });
  });
  await float(page).getByRole('checkbox', { name: 'Notice on this PC for due reminders' }).click();
  const toast = page.locator('.toast');
  await expect(toast).toBeVisible();
  // On top: a click on its place reaches it, and it does not lie on the tabs.
  const at = (await toast.boundingBox())!;
  expect(at.y + at.height).toBeLessThanOrEqual((await float(page).boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await expectAccessible(page, 'the options as a sheet');
  await page.screenshot({ path: test.info().outputPath('options-sheet.png') });
});

test('today: its tiles are chosen in the view options', async ({ page }) => {
  await pair(page, '/#view=today');
  const next = page.locator('[data-tile="next"]');
  await expect(next).toBeVisible();
  await inViewOptions(page, async (o) => {
    const box = o.getByRole('checkbox', { name: 'Next task' });
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(next).toHaveCount(0);
    await expectAccessible(page, 'the choice of the tiles');
    await page.screenshot({ path: test.info().outputPath('tiles.png') });
  });
  await page.reload();
  await expect(page.getByRole('button', { name: /Hidden tiles \(1\)/ })).toBeVisible();
  await inViewOptions(page, async (o) => {
    await o.getByRole('checkbox', { name: 'Next task' }).check();
    await expect(next).toBeVisible();
  });
});
