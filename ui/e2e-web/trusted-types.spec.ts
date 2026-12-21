// The single file demands Trusted Types of the browser and runs under it: no string reaches a sink that takes markup or a
// script, the page still opens a vault (its engine is a worker from a blob) and nothing is reported.

import { expect, test } from '@playwright/test';
import { openVault, vaultFiles, violations, watchPage } from './page';

test('the page runs under require-trusted-types-for, and a string sink is refused', async ({ page }) => {
  const seen = await watchPage(page);
  await openVault(page, vaultFiles());
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("require-trusted-types-for 'script'");
  expect(policy).toContain('trusted-types svelte-trusted-html tasks-web');
  expect(await violations(page)).toEqual([]);
  expect(seen.errors).toEqual([]);

  const refused = await page.evaluate(() => {
    const tried = (write: () => void) => {
      try {
        write();
        return 'taken';
      } catch (error) {
        return error instanceof TypeError ? 'refused' : String(error);
      }
    };
    return {
      markup: tried(() => void (document.createElement('div').innerHTML = '<b>x</b>')),
      worker: tried(() => void new Worker('blob:null/none')),
      policy: tried(() => void (window as unknown as { trustedTypes: { createPolicy(name: string, rules: object): unknown } }).trustedTypes.createPolicy('other', {})),
    };
  });
  expect(refused).toEqual({ markup: 'refused', worker: 'refused', policy: 'refused' });
});
