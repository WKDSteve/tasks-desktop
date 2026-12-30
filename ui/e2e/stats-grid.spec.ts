// The cards "Effort and value" and "Age of the open tasks" of the statistics on the real hub: a number opens its tasks
// with the keyboard, both cards fit a phone's width with targets for a finger, and both looks pass axe.
import { expectAccessible, violations, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { readFileSync } from 'node:fs';
import { STATE } from './global';

for (const scheme of ['light', 'dark'] as const)
  test(`effort by value and the age of the open tasks open what they count (${scheme})`, async ({ newContext }) => {
    const { token } = JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };
    const context = await newContext({ hasTouch: true, colorScheme: scheme, viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token);
    await watchViolations(page);
    for (const [card, control] of [
      ['worth', '[data-cell]'],
      ['age', '[data-age]'],
    ] as const) {
      await page.goto('/#view=statsfigures');
      const button = page.locator(`[data-card="${card}"] ${control}`).first();
      const n = Number(/(\d+)$/.exec((await button.getAttribute('aria-label')) ?? '')?.[1]);
      expect(n).toBeGreaterThan(0);
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/view=list/);
      await expect(page.locator('.rows .line')).toHaveCount(n);
      await page.getByRole('button', { name: 'Clear all filters' }).click();
    }

    await page.goto('/#view=statsfigures');
    await expect(page.locator('[data-cell]').nth(1)).toBeVisible();
    // The drawing of each as a file of its own: its numbers and its colours, no token of the page.
    for (const card of ['worth', 'age']) {
      const box = page.locator(`[data-card="${card}"]`);
      await box.locator('[data-tool="menu"]').click();
      // by the keyboard: the word that the file before was saved may lie over the menu
      const [file] = await Promise.all([page.waitForEvent('download'), box.locator('[data-out="svg"]').press('Enter')]);
      const svg = readFileSync(await file.path(), 'utf8');
      const drawn = await box.locator('.body button').count();
      expect(svg.match(/<rect x=/g)).toHaveLength(drawn);
      expect(svg).not.toContain('var(');
      expect(svg).toContain(card === 'worth' ? '>XS</text>' : '>up to 1 week</text>');
    }
    await expectAccessible(page, `the figures, ${scheme}`);
    await page.setViewportSize({ width: 390, height: 800 });
    for (const card of ['worth', 'age']) {
      const box = page.locator(`[data-card="${card}"]`);
      await box.scrollIntoViewIfNeeded();
      const seen = await box.evaluate((el) => ({
        out: [...el.querySelectorAll('.body *')].filter((x) => x.getBoundingClientRect().right > el.getBoundingClientRect().right).length,
        low: Math.min(...[...el.querySelectorAll('.body button')].map((x) => x.getBoundingClientRect().height)),
        wide: document.documentElement.scrollWidth <= innerWidth,
      }));
      expect(seen).toEqual({ out: 0, low: expect.any(Number), wide: true });
      expect(seen.low).toBeGreaterThanOrEqual(44);
    }
    await expectAccessible(page, `the figures on a phone's width, ${scheme}`);
    expect(await violations(page)).toEqual([]);
  });
