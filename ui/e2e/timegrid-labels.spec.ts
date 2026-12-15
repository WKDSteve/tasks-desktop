import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';

// The name of the row of whole days stands left of the hour grid, in the column of the hours (`TimeGrid.svelte`): in
// German ("Ganztägig / fällig") it is wider than that column and must break inside it, not run under the first day. The
// same grid is the day and the week of the calendar and the day plan of the work time; the step of the grid (its zoom)
// changes the height of an hour, never this column, and is tried at both ends.

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * How far the text of the name of the row of whole days reaches past its column, in pixels (0 or less: inside). The
 * column ends where the first day begins; the text is measured as it is laid out (a range over it), not its box,
 * which the grid keeps in the column while the letters run on.
 */
async function overhang(grid: Locator): Promise<{ past: number; text: string }> {
  await expect(grid.locator('.allday .rowname')).toBeVisible();
  return grid.locator('.allday').evaluate((row) => {
    const name = row.querySelector('.rowname')!;
    const firstDay = row.querySelector('ul')!;
    const range = document.createRange();
    range.selectNodeContents(name);
    const right = Math.max(...[...range.getClientRects()].map((r) => r.right));
    // The soft hyphen of the German word is no letter of it.
    return { past: right - firstDay.getBoundingClientRect().left, text: (name.textContent ?? '').replaceAll('\u00AD', '') };
  });
}

for (const [locale, lang, word] of [
  ['de-DE', 'de', 'Ganztägig'],
  ['en-US', 'en', 'All day'],
] as const) {
  test.describe(`in ${lang}`, () => {
    test.use({ locale });

    test(`the name of the row of whole days stays in the column of the hours: calendar day and week, both ends of the zoom, the day plan (${lang})`, async ({ page }) => {
      const problems = await pair(page, '/#view=calendar');
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      const mode = page.locator('select').filter({ has: page.locator('option[value="day"]') }).first();
      const step = page.locator('[data-calendar-step]');
      for (const shown of ['day', 'week'] as const) {
        await mode.selectOption(shown);
        const grid = page.locator(`[data-timegrid="${shown}"]`);
        for (const zoom of ['minute', 'day'] as const) {
          await step.selectOption(zoom);
          const { past, text } = await overhang(grid);
          expect(text).toContain(word);
          expect(past, `the name runs past its column in the ${shown} at the step ${zoom}`).toBeLessThanOrEqual(0.5);
        }
      }

      // The day plan of the work time: the same grid, in the column of one day.
      await page.goto('/#view=worktime');
      await page.locator(`td[data-day="${today()}"]`).click();
      const plan = page.locator(`[data-worktime-plan="${today()}"]`);
      const { past, text } = await overhang(plan);
      expect(text).toContain(word);
      expect(past, 'the name runs past its column in the day plan').toBeLessThanOrEqual(0.5);
      expect(problems).toEqual([]);
    });
  });
}
