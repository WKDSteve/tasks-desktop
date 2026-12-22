import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// Imported time a hand-made entry covers, against the real hub and the real engine: a day file of yesterday holds a
// hand-made entry and two imported ones over it. The engine says how much of each counts (`counted`, `covered`); the
// page hatches the covered one and names what covers it, says how much of the partly covered one counts, and shows the
// engine's sum of the day. Yesterday, so that no test of today's day files (`time-calendar.spec.ts`) tidies it away. The
// titles are invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Yesterday on the wall of this machine, `YYYY-MM-DD`. */
function yesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const dayFile = (): string => join(state().vault, 'lib.nvim', 'TIME', `${yesterday()}.md`);

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

test.afterEach(() => {
  removeFile(dayFile());
});

for (const theme of ['light', 'dark'] as const) {
  test(`time: an import a hand-made entry covers is hatched and named, the sum is the engine's (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(
      dayFile(),
      [
        '- 09:00-12:00 work: Covering review',
        '- 10:00-11:00 work: Imported standup {source=casedesk key=cov:1 certainty=likely}',
        '- 11:30-13:00 work: Imported overlap {source=casedesk key=cov:2 certainty=likely}',
        '- 14:00-15:00 break: Lunch walk',
        '- 14:00-14:30 break: Imported lunch {source=casedesk key=cov:3 certainty=likely}',
        '',
      ].join('\n'),
    );
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=calendar');
    await page.getByRole('combobox', { name: 'Show' }).selectOption('day');
    await expect(page.locator('[data-timegrid="day"]')).toBeVisible();
    await page.getByRole('button', { name: 'Back' }).click();
    const id = (n: number): string => `.entry[data-time-entry="lib.nvim/${yesterday()}#${n}"]`;

    const covered = page.locator(id(2));
    await expect(covered).toHaveClass(/\bcovered\b/);
    await expect(covered).toHaveAttribute('data-hint', /covered by 09:00–12:00 Covering review: counts no minute$/);
    const partial = page.locator(id(3));
    await expect(partial).toHaveClass(/\bpartial\b/);
    await expect(partial).toHaveAttribute('aria-label', /counts 1:00 of 1:30 h, 09:00–12:00 Covering review lies over it/);
    await expect(partial.locator('[data-span]')).toHaveText(/^11:30→13:00\s*1:00\/1:30$/);
    await expect(covered.locator('[data-span]')).toHaveText(/^10:00→11:00\s*1:00$/);
    await expect(page.locator(id(1))).not.toHaveClass(/\b(covered|partial)\b/);
    // a covered break is faint and covered at once: its text still has to be readable
    await expect(page.locator(id(5))).toHaveClass(/\bcovered\b/);
    await expect(page.locator(id(5))).toHaveClass(/\bfaint\b/);
    // muted text at 0.75 opacity on the stripes falls to 3.2:1 (light); axe does not see it, the text is aria-hidden
    expect(await page.locator(id(5)).evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    // 3 h by hand and the hour of the last one after noon: what the engine counts, not the 5:30 of the blocks
    await expect(page.locator(`[data-time-sums="${yesterday()}"]`)).toContainText('4:00');

    await expectAccessible(page, `covered imported time (${theme})`);
    await covered.scrollIntoViewIfNeeded();
    await page.locator('[data-timegrid="day"]').screenshot({ path: test.info().outputPath(`covered-${theme}.png`) });
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });

  test(`time: the month of Worktime hatches the covered import too, readable (${theme})`, async ({ page }) => {
    mkdirSync(dirname(dayFile()), { recursive: true });
    writeFileSync(
      dayFile(),
      ['- 09:00-12:00 work: Covering review', '- 10:00-11:00 work: Imported standup {source=casedesk key=cov:1 certainty=likely}', ''].join('\n'),
    );
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=worktime');
    await page.locator('[data-worktime-span]').selectOption('week');
    await page.locator(`td[data-day="${today()}"]`).click();
    const plan = page.locator('[data-worktime-plan]');
    await expect(plan).toHaveAttribute('data-worktime-plan', today());
    await plan.locator('[data-worktime-plan-prev]').click();
    await expect(plan).toHaveAttribute('data-worktime-plan', yesterday());
    await page.locator('[data-worktime-plan-span-choice="month"]').check();
    const covered = page.locator(`[data-month-cell="${yesterday()}"] [data-time-entry="lib.nvim/${yesterday()}#2"]`);
    await expect(covered).toHaveClass(/\bcovered\b/);
    await expect(covered).toHaveAttribute('data-hint', /covered by 09:00–12:00 Covering review: counts no minute$/);
    // the text of a month entry is not aria-hidden: axe measures its contrast on the stripes
    await expectAccessible(page, `covered imported time in the month (${theme})`);
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}
