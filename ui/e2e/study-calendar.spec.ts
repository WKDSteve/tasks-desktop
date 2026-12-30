import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { withEnd } from './time-form';

// The private study time as a layer of the calendar, against the real hub and the real engine (capabilities `time_study`
// and `time_path`): off at first, switched on beside the work time with its hours apart; the filter of all further
// training; study time entered on a point of a learning path, written to `<area>/STUDY/<date>.md` and never to the work
// time; a file of study time written outside the hub is seen. Light and dark, no finding of axe. Every name is invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** How long a write may take to be answered (the engine's 5 s for a call, and a call it may wait behind). */
const WRITE_BUDGET = 15_000;
const AREA = 'lib.nvim';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const work = (): string => join(state().vault, AREA, 'TIME', `${today()}.md`);
const study = (): string => join(state().vault, AREA, 'STUDY', `${today()}.md`);
const path = (): string => join(state().vault, AREA, 'ROADMAP', 'paths', 'study-e2e-os.md');

function put(file: string, lines: string[]): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.join('\n'));
}
const day = (lines: string[]): string[] => ['---', `date: ${today()}`, '---', '', ...lines, ''];

async function pair(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=calendar');
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

test.afterEach(() => {
  for (const file of [work(), study(), path()]) if (existsSync(file)) removeFile(file);
});

for (const theme of ['light', 'dark'] as const) {
  test(`study time: a layer of its own, apart from the work, and entered on a learning path (${theme})`, async ({ page }) => {
    test.slow();
    put(work(), day(['- 09:00-10:00 work: Study e2e case', '- 10:00-11:00 training: Study e2e course', '- 11:00-11:30 online_training: Study e2e webinar']));
    put(study(), day(['- 18:00-19:30 training: Study e2e reading']));
    put(path(), ['---', 'title: Study e2e OS', 'status: doing', 'created: 2026-11-20', 'updated: 2026-11-20', '---', '', '## Lernpunkte', '', '- [ ] Study processes {#proc}', '- [ ] Study fork {#fork}', '']);
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page);

    // off at first: the calendar is what it was
    await page.getByRole('combobox', { name: 'Show' }).selectOption('week');
    const grid = page.locator('[data-timegrid="week"]');
    const sums = grid.locator(`[data-time-sums="${today()}"]`);
    const reading = grid.locator('.entry[data-time-entry]', { hasText: 'Study e2e reading' });
    await expect(sums).toHaveText('Work: 2:30 h');
    await expect(page.locator('[data-calendar-study]')).not.toBeChecked();
    await expect(reading).toHaveCount(0);

    // on: beside the work, its hours apart
    await page.locator('[data-calendar-study]').check();
    await expect(reading).toBeVisible();
    await expect(reading).toHaveClass(/tc-study/);
    await expect(reading).toContainText('ST ');
    await expect(sums).toHaveText('Work: 2:30 h · Study time: 1:30 h');
    await page.locator('[data-time-legend] summary').click();
    await expect(page.locator('[data-time-legend-study]')).toBeVisible();
    await expectAccessible(page, `the week with the study time (${theme})`);

    // the filter of all further training: both types of the work time and the study time
    await page.locator('[data-calendar-time-type]').selectOption('+learning');
    await expect(sums).toHaveText('Work: 1:30 h · Study time: 1:30 h');
    await expect(grid.locator('.entry[data-time-entry]', { hasText: 'Study e2e case' })).toHaveCount(0);
    await expect(grid.locator('.entry[data-time-entry]', { hasText: 'Study e2e webinar' })).toBeVisible();
    await expect(reading).toBeVisible();
    await expectAccessible(page, `the filter of further training (${theme})`);
    await page.locator('[data-calendar-time-type]').selectOption('');

    // the month names both sums on lines of their own
    await page.getByRole('combobox', { name: 'Show' }).selectOption('month');
    await expect(page.locator(`[data-time-sum="${today()}"]`)).toHaveText('Work: 2:30 h');
    await expect(page.locator(`[data-study-sum="${today()}"]`)).toContainText('Study time: 1:30 h');
    await expectAccessible(page, `the month with the study time (${theme})`);

    // entered in the study time, on a point of a path
    const before = readFileSync(work(), 'utf8');
    await page.locator('[data-time-new]').click();
    const form = page.getByRole('dialog', { name: 'Calendar entry' });
    await expect(form).toBeVisible();
    await form.locator('[data-time-area]').selectOption(AREA);
    await form.locator('[data-time-calendar]').selectOption('study');
    await expect(form.locator('[data-time-study-note]')).toContainText('does not count as work time');
    await form.locator('[data-time-start]').fill('20:00');
    await withEnd(form);
    await form.locator('[data-time-end]').fill('20:45');
    await form.locator('[data-time-title]').fill('Study e2e exercise');
    await form.locator('[data-time-path]').selectOption(`${AREA}/study-e2e-os`);
    await form.locator('[data-time-point]').selectOption('fork');
    await expectAccessible(page, `the form of study time on a learning path (${theme})`);
    await form.locator('[data-time-save]').click();
    await expect(form).toBeHidden({ timeout: WRITE_BUDGET });
    await expect.poll(() => readFileSync(study(), 'utf8'), { timeout: WRITE_BUDGET }).toContain(`20:00-20:45 training: Study e2e exercise {path=${AREA}/study-e2e-os#fork}`);
    expect(readFileSync(work(), 'utf8')).toBe(before);
    await expect(page.locator(`[data-study-sum="${today()}"]`)).toContainText('2:15 h', { timeout: WRITE_BUDGET });
    await expect(page.locator(`[data-time-sum="${today()}"]`)).toHaveText('Work: 2:30 h');

    // changed outside the hub: read again (the hub watches the files of the study time as those of the work time)
    put(study(), day(['- 18:00-18:30 training: Study e2e reading']));
    await expect(async () => {
      await page.reload();
      await expect(page.locator(`[data-study-sum="${today()}"]`)).toContainText('0:30 h', { timeout: 2_000 });
    }).toPass({ timeout: WRITE_BUDGET });
    // the switch was kept over the reload
    await expect(page.locator('[data-calendar-study]')).toBeChecked();

    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}
