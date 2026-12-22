// The view Learning time in the single-file page, opened from disk in Chrome, with the engine in the page: the time the
// day files on the fake disk record for a learning path, work and private study apart, beside the planned hours and the
// ones noted by hand. The counterpart of e2e/learn-steps.spec.ts (hub); no hub is involved.

import { expect, isMachineFault, test } from './load-guard';
import { openVault, vaultFiles, violations, watchPage } from './page';

/** Yesterday on the wall of this machine, `YYYY-MM-DD`: a day whose entries do not change with the clock. */
function yesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('web variant: the recorded time of a path, work and private apart, beside the plan and the hours done', async ({ page }) => {
  const seen = await watchPage(page);
  const date = yesterday();
  const day = (line: string) => ['---', `date: ${date}`, '---', '', line, ''].join('\n');
  await openVault(page, {
    ...vaultFiles(),
    'lib.nvim/ROADMAP/paths/web-time.md': '---\ntitle: Web time\nstatus: doing\ncreated: 2026-11-20\nupdated: 2026-11-20\n---\n\n## Lernpunkte\n\n- [ ] Basics {h=4} {done_h=1} {#basics}\n',
    [`lib.nvim/TIME/${date}.md`]: day('- 09:00-10:00 training: Course {path=lib.nvim/web-time#basics}'),
    [`lib.nvim/STUDY/${date}.md`]: day('- 20:00-20:45 work: Reading {path=lib.nvim/web-time}'),
  });
  await page.evaluate(() => {
    location.hash = '#view=learntime';
  });
  const row = page.locator('tr[data-path="lib.nvim/web-time"]');
  await expect(row.locator('[data-recorded-work]')).toHaveText('1:00 h', { timeout: 30_000 });
  await expect(row.locator('[data-recorded-study]')).toHaveText('0:45 h');
  await expect(row.locator('[data-recorded-total]')).toHaveText('1:45 h');
  await expect(row.locator('td').nth(0)).toHaveText('4 h');
  await expect(row.locator('td').nth(1)).toHaveText('1 h');

  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
