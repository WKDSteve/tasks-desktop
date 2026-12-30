// A phone zooms the page in when a field with a font under 16 px gets the focus (iOS Safari does, Chrome on Android
// for small fonts too), and the page stays zoomed after the field is left. The page served by the hub is used on a
// phone or a tablet too: on a touch screen every field of the detail of a task and of the vaults dialog has a font of
// 16 px or more, and so have the palette and the search of the documentation (fields of the kit). The zoom itself only a real iOS shows; this test checks its cause, the computed font of the fields.

import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { CLOSE_TASK, OPEN_TASK } from './open-task';

test.use({ locale: 'en-US', hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page): Promise<void> {
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.locator('button.row').first()).toBeVisible();
}

/** The fields under `root` a person types into, with their computed font size, the small ones first. */
async function fieldFonts(root: Locator): Promise<{ field: string; px: number }[]> {
  const fonts = await root
    .locator('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]), textarea, select, [contenteditable="true"]')
    .evaluateAll((els) =>
      els
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => ({
          field: `${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}${el.id ? `#${el.id}` : ''}${(el as HTMLInputElement).name ? `(${(el as HTMLInputElement).name})` : ''}`,
          px: parseFloat(getComputedStyle(el).fontSize),
        })),
    );
  return fonts.sort((a, b) => a.px - b.px);
}

test('on a touch screen the fields of the detail and of the vaults dialog have a font of 16 px or more', async ({ page }) => {
  await pair(page);
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);

  // The detail of a task, in its float.
  await page.locator('button.row').first().tap();
  const detail = page.locator('[data-task-detail]');
  await expect(detail).toBeVisible();
  const inDetail = await fieldFonts(detail);
  expect(inDetail.length).toBeGreaterThan(0);
  expect(inDetail.filter((f) => f.px < 16)).toEqual([]);
  await page.locator(CLOSE_TASK).tap();
  await expect(page.locator(OPEN_TASK)).toHaveCount(0);

  // The vaults dialog.
  await page.getByRole('menuitem', { name: 'Project', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'Manage vaults ...' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Vaults' });
  await expect(dialog).toBeVisible();
  const inVaults = await fieldFonts(dialog);
  expect(inVaults.length).toBeGreaterThan(0);
  expect(inVaults.filter((f) => f.px < 16)).toEqual([]);

  // Escape until it is gone: the first one may close the hint of the field with the focus.
  await expect(async () => {
    if ((await dialog.count()) > 0) await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 10_000 });

  // The palette (Ctrl+K) and the search of the documentation: fields of the kit.
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  const inPalette = await fieldFonts(palette);
  expect(inPalette.length).toBeGreaterThan(0);
  expect(inPalette.filter((f) => f.px < 16)).toEqual([]);
  await expect(async () => {
    if ((await palette.count()) > 0) await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.getByRole('menuitem', { name: 'Help', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'Releasing', exact: true }).tap();
  const docs = page.getByRole('dialog', { name: 'Documentation' });
  await expect(docs).toBeVisible();
  const inDocs = await fieldFonts(docs);
  expect(inDocs.length).toBeGreaterThan(0);
  expect(inDocs.filter((f) => f.px < 16)).toEqual([]);

  // The counter-check: a field made small on purpose is found, so an empty list above means something.
  await docs.locator('input').first().evaluate((el) => ((el as HTMLElement).style.fontSize = '13px'));
  expect((await fieldFonts(docs)).filter((f) => f.px < 16)).toHaveLength(1);
});
