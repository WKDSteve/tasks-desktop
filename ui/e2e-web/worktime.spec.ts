// The view Worktime in the single-file page, opened from disk in Chrome, with the engine in the page: a day file of
// calendar entries on the fake disk gives the hours of the day in the month (`time_stats` of the engine in the page),
// a day opens its plan, a click there makes an entry of a quarter hour through the form, and the day file on the disk
// has it. The entries take the whole width of a day in the plan, and a partly covered one says in its block what counts.
// The case numbers and titles are invented.

import { expect, isMachineFault, test } from './load-guard';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The height of a minute in the hour grid (24 px a half hour). */
const PX_PER_MIN = 24 / 30;

test('the hours of a day file stand on its day in the month, and a click in its plan writes a quarter hour', async ({ page }) => {
  const seen = await watchPage(page);
  const file = `lib.nvim/TIME/${today()}.md`;
  await openVault(page, {
    ...vaultFiles(),
    [file]: ['---', `date: ${today()}`, '---', '', '- 09:00-10:30 work: SAP 400004 #sap-400004', ''].join('\n'),
  });
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();

  const tile = page.locator(`td[data-day="${today()}"]`);
  await expect(tile.locator('.hours')).toHaveText('1:30', { timeout: 30_000 });

  await tile.click();
  const plan = page.locator(`[data-worktime-plan="${today()}"]`);
  const entry = plan.locator(`.entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(entry).toBeVisible({ timeout: 30_000 });
  // the entry at the top, so that the hours below it that the test clicks are on the screen: the plan opens
  // at 08:00 (`WorktimeView`), and in a short window "if needed" would leave the 09:00 entry at the bottom edge, with
  // 11:05 below it
  await entry.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const e = (await entry.boundingBox())!;
  const c = (await plan.locator(`[data-col="${today()}"]`).boundingBox())!;
  // the entry takes the whole width of the day: a click far right on it opens it
  expect(e.width).toBeGreaterThan(c.width * 0.95);
  const form = page.locator('[data-time-dialog]');
  await page.mouse.click(c.x + c.width * 0.8, e.y + 30 * PX_PER_MIN);
  await expect(form.locator('[data-time-title]')).toHaveValue('SAP 400004');
  await form.locator('[data-time-cancel]').click();
  await expect(form).toBeHidden();
  // 11:05, a time without an entry, at the left where a lane was before: the quarter hour 11:00-11:15
  await page.mouse.click(c.x + c.width * 0.1, e.y + (2 * 60 + 5) * PX_PER_MIN + 2);

  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-start]')).toHaveValue('11:00');
  await expect(form.locator('[data-time-end]')).toHaveValue('11:15');
  await form.locator('[data-time-area]').selectOption('lib.nvim');
  await form.locator('[data-time-title]').fill('SAP 400004 call');
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await disk(page))[file]).toContain('- 11:00-11:15 work: SAP 400004 call');
  await expect(tile.locator('.hours')).toHaveText('1:45', { timeout: 30_000 });

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('a partly covered entry says what counts of it, in the day and in the week over the whole width of its column', async ({ page }) => {
  const seen = await watchPage(page);
  const day = today();
  await openVault(page, {
    ...vaultFiles(),
    [`lib.nvim/TIME/${day}.md`]: [
      '---',
      `date: ${day}`,
      '---',
      '',
      '- 09:00-10:00 work: Covering review',
      '- 09:30-11:00 work: Imported overlap {source=casedesk key=web:1 certainty=likely}',
      '- 12:00-13:00 work: Alone',
      '',
    ].join('\n'),
  });
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();
  await page.locator(`td[data-day="${day}"]`).click();
  const plan = page.locator('[data-worktime-plan]');
  const block = (n: number) => plan.locator(`.entry[data-time-entry="lib.nvim/${day}#${n}"]`);

  await expect(block(2).locator('[data-span]')).toHaveText(/^09:30→11:00\s*1:00\/1:30$/, { timeout: 30_000 });
  await expect(block(1).locator('[data-span]')).toHaveText(/^09:00→10:00\s*1:00$/);
  for (const span of ['day', 'week'] as const) {
    if (span === 'week') await plan.locator('[data-worktime-plan-span-choice="week"]').check();
    await expect(plan.locator(`[data-timegrid="${span}"]`)).toBeVisible({ timeout: 30_000 });
    await expect(block(2).locator('[data-span]')).toContainText('1:00/1:30');
    const c = (await plan.locator(`[data-col="${day}"]`).boundingBox())!;
    const [first, second, alone] = [(await block(1).boundingBox())!, (await block(2).boundingBox())!, (await block(3).boundingBox())!];
    // one alone has the column, two at the same time share it
    expect(alone.width, span).toBeGreaterThan(c.width - 6);
    expect(first.width + second.width, span).toBeGreaterThan(c.width - 10);
  }

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('the plan of today opens at 08:00 also after midnight, and the table of the days stands below the plan', async ({ page }) => {
  // half past midnight: the calendar's grid would open an hour before now, that is at 00:00
  const night = new Date();
  night.setHours(0, 30, 0, 0);
  await page.clock.setFixedTime(night);
  const seen = await watchPage(page);
  await openVault(page, vaultFiles());
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();

  await page.locator(`td[data-day="${today()}"]`).click();
  const plan = page.locator(`[data-worktime-plan="${today()}"]`);
  const scroll = plan.locator('.scroll');
  await expect(scroll).toBeVisible({ timeout: 30_000 });
  expect(await scroll.evaluate((el) => el.scrollTop)).toBe(8 * 60 * PX_PER_MIN);
  // the plan comes right after the days, the table after the plan
  const order = await page.evaluate(() => {
    const p = document.querySelector('[data-worktime-plan]')!;
    const t = document.querySelector('[data-worktime-table]')!;
    return p.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING;
  });
  expect(order).toBeTruthy();

  // a click at the top of the plan: the form of a new entry, its time buttons from the start to the end
  // (the bar above the days takes room: bring the plan into the window, the pointer goes by its coordinates)
  await scroll.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const c = (await plan.locator(`[data-col="${today()}"]`).boundingBox())!;
  const s = (await scroll.boundingBox())!;
  await page.mouse.click(c.x + c.width * 0.8, s.y + 10);
  const form = page.locator('[data-time-dialog]');
  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-start]')).toHaveValue('08:00');
  const buttons = await form.locator('.row.ends button').evaluateAll((all) => all.map((b) => Object.keys((b as HTMLElement).dataset).find((k) => k.startsWith('time'))));
  expect(buttons).toEqual(['timeStartPrev', 'timeStartNow', 'timeStartOpen', 'timeEndNow', 'timeEndOpen', 'timeEndNext']);
  await form.locator('[data-time-cancel]').click();

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
