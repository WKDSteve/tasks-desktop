// The side bar of the areas Lists and Learning on the real hub: the areas ticked there are the ones the learning
// shows, the lists say when there are none, and both looks pass axe.
import { expectAccessible, violations, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { readFileSync } from 'node:fs';
import { STATE } from './global';
import { sideSection, tickAreas } from './menu';

for (const scheme of ['light', 'dark'] as const)
  test(`the side bars of the lists and of the learning (${scheme})`, async ({ page }) => {
    const { token } = JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };
    await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token);
    await watchViolations(page);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#view=lists');
    const lists = sideSection(page, 'lists');
    await expect(lists).toBeVisible();
    await expect(lists.locator('[data-side-row]').first().or(lists.getByText('No list yet.'))).toBeVisible();
    await expectAccessible(page, `the lists with their side bar, ${scheme}`);

    await page.goto('/#view=paths');
    await tickAreas(page, 'cascade.nvim');
    await expect(sideSection(page, 'areas').getByRole('checkbox', { name: 'cascade.nvim' })).toBeChecked();
    await expectAccessible(page, `the learning with its side bar, ${scheme}`);
    expect(await violations(page)).toEqual([]);
  });
