import { readFileSync } from 'node:fs';
import { expectAccessible, violations, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { statusField } from './menu';

// What the page does in the background stands in the status bar while it lasts (lib/work.svelte.ts).

test.use({ locale: 'en-US' });

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the status bar names what is loading while it lasts, and the page stays usable, in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await watchViolations(page);
    const { token } = JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };
    await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/tasks/reports?*', async (route) => {
      await held;
      await route.continue().catch(() => undefined);
    });
    await page.goto('/#view=list');
    await expect(page.locator('button.row').first()).toBeVisible({ timeout: 15_000 });
    const work = statusField(page, 'work');
    // Nothing is under way: no field.
    await expect(work).toHaveCount(0);
    const hub = await statusField(page, 'hub').boundingBox();
    await page.evaluate(() => (window.location.hash = '#view=reports'));
    await expect(work).toContainText('loading reports');
    expect(await statusField(page, 'hub').boundingBox()).toEqual(hub);
    await expectAccessible(page, 'the status bar while the reports are loading');
    await page.screenshot({ path: test.info().outputPath(`work-${colorScheme}.png`) });
    // Usable meanwhile: another view opens.
    await page.evaluate(() => (window.location.hash = '#view=list'));
    await expect(page.locator('button.row').first()).toBeVisible();
    release();
    await expect(work).toHaveCount(0);
    expect(await violations(page)).toEqual([]);
  });
}
