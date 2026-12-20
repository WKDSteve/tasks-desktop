// All-day ones from the row of whole days in the single-file page (Stefan's wish of 2026-12-14: all-day meetings and
// calendar entries can be made everywhere): a double click on an empty place of the row opens the form of a meeting
// (the calendar) or of a calendar entry (the plan of a day in Worktime) with "all day" ticked, and the file has it.
// The titles are invented.

import { expect, isMachineFault, test } from './load-guard';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('a double click on the row of whole days makes an all-day meeting, and the file has no time', async ({ page }) => {
  const seen = await watchPage(page);
  await page.setViewportSize({ width: 1400, height: 900 });
  await openVault(page, vaultFiles());
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Calendar|Kalender)$/ }).or(page.getByRole('menuitem', { name: /^(Calendar|Kalender)$/ })).first().click();
  await page.locator('select').filter({ has: page.locator('option[value="week"]') }).first().selectOption('week');
  const row = page.locator(`[data-timegrid="week"] ul[data-allday="${today()}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.dblclick({ position: { x: 5, y: 3 } });

  const form = page.getByRole('dialog', { name: 'New meeting' });
  await expect(form.getByRole('checkbox', { name: /All day/ })).toBeChecked();
  await form.locator('[data-meeting-title]').fill('Allday a001');
  expect(await violations(page)).toEqual([]);
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });
  const made = new RegExp(`/MEETINGS/allday-a001-${today()}\\.md$`);
  await expect.poll(async () => Object.keys(await disk(page)).find((f) => made.test(f)), { timeout: 15_000 }).toBeTruthy();
  const file = (await disk(page))[Object.keys(await disk(page)).find((f) => made.test(f))!]!;
  expect(file).toContain(`date: ${today()}`);
  expect(file).not.toMatch(/^time:/m);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('a double click on the row of whole days in the plan of a day makes an all-day calendar entry', async ({ page }) => {
  const seen = await watchPage(page);
  await openVault(page, vaultFiles());
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();
  await page.locator(`td[data-day="${today()}"]`).click();
  const row = page.locator(`[data-worktime-plan="${today()}"] ul[data-allday="${today()}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.dblclick({ position: { x: 5, y: 3 } });

  const form = page.locator('[data-time-dialog]');
  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-allday]')).toBeChecked();
  await form.locator('[data-time-title]').fill('Allday t001');
  expect(await violations(page)).toEqual([]);
  await form.locator('[data-time-save]').click();
  await expect(form).toBeHidden({ timeout: 30_000 });
  await expect
    .poll(async () => Object.entries(await disk(page)).find(([f, text]) => f.endsWith(`/TIME/${today()}.md`) && text.includes('Allday t001'))?.[1] ?? '', { timeout: 30_000 })
    .toMatch(/^- (?!\d\d:\d\d-)[^\n]*Allday t001/m);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
