// The card "Course of the plan" on the real hub and engine (`plan_history`): a vault without git counts from the days the
// files were made. Then a long plan (its answer is given by the test), wide and at a phone's width, in both languages:
// drawn in the real width, the names of the lines inside and apart, targets for a finger, and both looks pass axe.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expectAccessible, violations, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { choosePlan } from './menu';

const PLAN = 'lib.nvim/the-plan';

/** Forty weeks in which the plan grows and is worked on, three figures wide at the end. */
const LONG = {
  start: '2026-01-05',
  basis: 'git',
  undated: 2,
  points: Array.from({ length: 40 }, (_, i) => ({
    day: new Date(Date.UTC(2026, 0, 5 + i * 7)).toISOString().slice(0, 10),
    total: 20 + i * 8,
    done: Math.max(0, i * 8 - 10),
  })),
  incomplete: [],
};

const card = (page: Page) => page.locator('[data-plan-history]');

async function measure(page: Page) {
  return card(page).evaluate((el) => {
    const svg = el.querySelector('svg')!;
    const box = svg.getBoundingClientRect();
    const texts = [...svg.querySelectorAll('text')].map((t) => t.getBoundingClientRect());
    const names = [...svg.querySelectorAll('[data-name]')].map((t) => t.getBoundingClientRect());
    return {
      scale: Math.round((box.width / svg.viewBox.baseVal.width) * 100) / 100,
      font: Math.min(...[...svg.querySelectorAll('text')].map((t) => Number.parseFloat(getComputedStyle(t).fontSize))),
      outside: texts.filter((t) => t.left < box.left - 0.5 || t.right > box.right + 0.5 || t.bottom > box.bottom + 0.5).length,
      overlap: names.filter((t, i) => i > 0 && t.top < names[i - 1]!.bottom - 3).length,
      page: document.documentElement.scrollWidth <= innerWidth,
      summary: el.querySelector('summary')!.getBoundingClientRect().height,
    };
  });
}

for (const scheme of ['light', 'dark'] as const)
  test(`a chosen plan shows how it grew (${scheme})`, async ({ newContext }) => {
    const { token } = JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };
    const context = await newContext({ hasTouch: true, colorScheme: scheme, viewport: { width: 1280, height: 900 }, locale: 'en-US' });
    const page = await context.newPage();
    await page.addInitScript((t) => sessionStorage.setItem('tasks-desktop.session', t), token);
    await watchViolations(page);

    await page.goto('/#view=plan');
    await choosePlan(page, PLAN);
    // a level line has no height, so Playwright calls it hidden
    await expect(card(page).locator('[data-line="total"]')).toHaveAttribute('d', /^M0 /, { timeout: 15_000 });
    await expect(card(page).locator('[data-basis="created"]')).toBeVisible();
    await expect(card(page).locator('[data-name="total"]')).toHaveText(/^Tasks [1-9]\d*$/);
    await expect(card(page).locator('[data-name="done"]')).toHaveText(/^Finished [1-9]\d*$/);

    await page.route(/\/api\/tasks\/plan_history\?/, async (route) => {
      const real = await (await route.fetch()).json();
      await route.fulfill({ json: { ...real, ...LONG } });
    });
    await page.reload();
    await expect(card(page).locator('[data-name="total"]')).toHaveText('Tasks 332', { timeout: 15_000 });
    await expect(card(page).locator('[data-undated]')).toContainText('2');
    await card(page).locator('[data-probe-keys]').focus();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await expect(card(page).locator('[data-probe-readout]')).toContainText('324');
    await page.keyboard.press('Escape');
    await card(page).locator('summary').click();
    await expect(card(page).locator('tbody tr')).toHaveCount(40);
    await expectAccessible(page, `the plan, ${scheme}`);
    const shot = async (name: string) => {
      if (process.env.SHOT_DIR) await card(page).screenshot({ path: join(process.env.SHOT_DIR, `plan-history-${name}-${scheme}.png`) });
    };
    await shot('wide');

    await page.setViewportSize({ width: 390, height: 800 });
    for (const lang of ['en', 'de'] as const) {
      if (lang === 'de') await page.evaluate(() => localStorage.setItem('tasks-desktop.lang', 'de')).then(() => page.reload());
      await expect(card(page).locator('[data-name="open"]')).toHaveText(lang === 'de' ? 'Offen 30' : 'Open 30', { timeout: 15_000 });
      await expect.poll(async () => (await measure(page)).scale).toBe(1);
      const seen = await measure(page);
      expect(seen).toEqual({ scale: 1, font: 12, outside: 0, overlap: 0, page: true, summary: expect.any(Number) });
      expect(seen.summary).toBeGreaterThanOrEqual(44);
      await shot(`phone-${lang}`);
      await expectAccessible(page, `the plan at a phone's width, ${lang}, ${scheme}`);
    }
    expect(await violations(page)).toEqual([]);
  });
