// The quick entry of Worktime in the single-file page: its own engine says what the line does, the day file on the disk
// has the entry that begins and the one that ends there, and Undo gives both back.

import { expect, isMachineFault, test } from './load-guard';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

test('a line says what it does, then begins an entry and ends the running one on the disk; Undo gives both back', async ({ page }) => {
  const seen = await watchPage(page);
  await page.clock.setFixedTime(new Date(2026, 10, 20, 12, 7));
  await openVault(page, vaultFiles());
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Worktime|Arbeitszeit)$/ }).click();
  const quick = page.locator('[data-worktime-quick]');
  const text = quick.locator('[data-worktime-quick-text]');
  const said = quick.locator('[data-worktime-quick-said]');
  /** The lines of entries of the day on the disk. */
  const lines = async (): Promise<string[]> =>
    Object.entries(await disk(page))
      .filter(([path]) => path.endsWith('/TIME/2026-11-20.md'))
      .flatMap(([, body]) => body.split('\n').filter((line) => line.startsWith('- ')));

  await quick.locator('[data-worktime-quick-end]').fill('12:00');
  await text.fill('09:00 Fall 300020');
  await expect(said).toContainText('09:00–12:00', { timeout: 30_000 });
  await text.press('Enter');
  await expect.poll(lines, { timeout: 30_000 }).toEqual(['- 09:00-12:00 work: Fall 300020']);
  await expect(text).toHaveValue('');

  await text.fill('10:32 Fall 300021 beginnen #sap-300021');
  await expect(said).toContainText('Fall 300020', { timeout: 30_000 });
  await expect(said).toContainText('10:30');
  expect(await lines()).toEqual(['- 09:00-12:00 work: Fall 300020']);
  await text.press('Enter');
  await expect.poll(lines, { timeout: 30_000 }).toHaveLength(2);
  expect((await lines())[0]).toBe('- 09:00-10:30 work: Fall 300020');
  expect((await lines())[1]).toMatch(/^- 10:30-.* work: Fall 300021 #sap-300021$/);
  await page.getByRole('button', { name: /^(Undo|Rückgängig)$/ }).click();
  await expect.poll(lines, { timeout: 30_000 }).toEqual(['- 09:00-12:00 work: Fall 300020']);

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
