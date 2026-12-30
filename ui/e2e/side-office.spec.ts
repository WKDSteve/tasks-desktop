// The side bar of the area Office on the real hub: nothing of it sticks out of it, a day of the small month takes the
// calendar there, also from the drawer of a narrow window, and both looks pass axe.
import { expectAccessible, violations, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { readFileSync } from 'node:fs';
import { STATE } from './global';
import { openSide, sideSection } from './menu';

for (const scheme of ['light', 'dark'] as const)
  test(`the side bar of the calendar holds its choices, and its small month leads (${scheme})`, async ({ page }) => {
    const { token } = JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };
    await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token);
    await watchViolations(page);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#view=calendar');
    await openSide(page, 'show');
    await expect(page.locator('[data-calendar-time-type]')).toBeVisible();
    const out = await page.evaluate(() => {
      const side = document.querySelector('[data-surface="side"]')!.getBoundingClientRect();
      return [...document.querySelectorAll('[data-surface="side"] :is(select, input, button)')].filter((el) => el.getBoundingClientRect().right > side.right + 0.5).map((el) => el.outerHTML.slice(0, 80));
    });
    expect(out).toEqual([]);

    // The month after the one shown, its tenth day.
    const month = sideSection(page, 'month');
    const heading = page.locator('[data-calendar-heading]');
    const before = (await heading.textContent()) ?? '';
    await month.getByRole('button', { name: 'Next month' }).click();
    await expect(heading).toHaveText(before);
    const tenth = `${await month.locator('[data-small-month]').getAttribute('data-small-month')}-10`;
    await month.locator(`[data-small-day="${tenth}"]`).click();
    await expect(heading).not.toHaveText(before);
    await expect(page.locator(`td[data-day="${tenth}"]`)).toBeVisible();
    await expectAccessible(page, `the calendar with its side bar, ${scheme}`);

    // Narrow: the side bar is a drawer, and a day pressed there closes it. It fades in slowly here: the colours are
    // judged once it stands (`expectAccessible`).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
    await page.setViewportSize({ width: 420, height: 800 });
    await openSide(page, 'month');
    // The page behind an open drawer is inert, its main landmark and its heading with it.
    await expectAccessible(page, `the drawer of the calendar, ${scheme}`, ['landmark-one-main', 'page-has-heading-one']);
    await month.getByRole('button', { name: 'Month before' }).click();
    await month.locator('[aria-current="date"]').click();
    await expect(month).toBeHidden();
    await expect(heading).toHaveText(before);
    expect(await violations(page)).toEqual([]);
  });
