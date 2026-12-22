// The layer "time" of the calendar in the single-file page, opened from disk in Chrome, with the engine in the page: a
// day file of calendar entries on the fake disk stands in the lane of the week with the work of the day, an entry opened
// is changed through the form and the day file on the disk has the change. The case numbers and titles are invented.

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function calendar(page: Page): Promise<void> {
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Calendar|Kalender)$/ }).or(page.getByRole('menuitem', { name: /^(Calendar|Kalender)$/ })).first().click();
  await expect(page.locator('[data-calendar-time]')).toBeVisible({ timeout: 30_000 });
}

test('a day file of calendar entries stands in the lane of the week, and a change through the form is written', async ({ page }) => {
  const seen = await watchPage(page);
  const file = `lib.nvim/TIME/${today()}.md`;
  await openVault(page, {
    ...vaultFiles(),
    [file]: [
      '---',
      `date: ${today()}`,
      '---',
      '',
      '- 09:00-10:30 work: SAP 100001 #sap-100001 {source=casedesk key=m:1 certainty=likely}',
      '- 12:00-12:30 lunch_break',
      '',
    ].join('\n'),
  });
  await calendar(page);
  await page.locator('select').filter({ has: page.locator('option[value="week"]') }).first().selectOption('week');
  const grid = page.locator('[data-timegrid="week"]');
  await expect(grid).toBeVisible({ timeout: 30_000 });
  const work = grid.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(work).toBeVisible({ timeout: 30_000 });
  await expect(grid.locator(`.entry[data-time-entry="lib.nvim/${today()}#2"]`)).toHaveClass(/faint/);
  await expect(grid.locator(`[data-time-sums="${today()}"]`)).toContainText('1:30');
  // the end and the length stand next to the beginning, not only in the tooltip
  await expect(work.locator('[data-span]')).toHaveText('09:00 1:30');

  await work.click();
  const form = page.locator('[data-time-dialog]');
  await expect(form).toBeVisible();
  await form.locator('[data-time-title]').fill('SAP 100001 checked');
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await disk(page))[file]).toContain('work: SAP 100001 checked #sap-100001 {source=casedesk key=m:1');

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('the private study time of the disk is a layer of its own, and what is entered in it is written beside the work', async ({ page }) => {
  const seen = await watchPage(page);
  const work = `lib.nvim/TIME/${today()}.md`;
  const study = `lib.nvim/STUDY/${today()}.md`;
  const day = (line: string) => ['---', `date: ${today()}`, '---', '', line, ''].join('\n');
  await openVault(page, {
    ...vaultFiles(),
    'lib.nvim/ROADMAP/paths/web-study.md': '---\ntitle: Web study\nstatus: doing\ncreated: 2026-11-20\nupdated: 2026-11-20\n---\n\n## Lernpunkte\n\n- [ ] Basics {#basics}\n',
    [work]: day('- 09:00-10:00 training: Course'),
    [study]: day('- 18:00-19:30 training: Reading'),
  });
  await calendar(page);
  await expect(page.locator(`[data-time-sum="${today()}"]`)).toContainText('1:00', { timeout: 30_000 });
  await expect(page.locator('[data-study-sum]')).toHaveCount(0);
  await page.locator('[data-calendar-study]').check();
  await expect(page.locator(`[data-study-sum="${today()}"]`)).toContainText('1:30', { timeout: 30_000 });
  await expect(page.locator(`[data-time-sum="${today()}"]`)).toContainText('1:00');

  const before = (await disk(page))[work];
  await page.locator('[data-study-new]').click();
  const form = page.locator('[data-time-dialog]');
  await expect(form.locator('[data-time-calendar]')).toHaveValue('study');
  await form.locator('[data-time-area]').selectOption('lib.nvim');
  await form.locator('[data-time-start]').fill('20:00');
  await form.locator('[data-time-end]').fill('20:45');
  await form.locator('[data-time-title]').fill('Exercise');
  await form.locator('[data-time-path]').selectOption('lib.nvim/web-study');
  await form.locator('[data-time-point]').selectOption('basics');
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await disk(page))[study]).toContain('20:00-20:45 training: Exercise {path=lib.nvim/web-study#basics}');
  expect((await disk(page))[work]).toBe(before);
  await expect(page.locator(`[data-study-sum="${today()}"]`)).toContainText('2:15', { timeout: 30_000 });

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
