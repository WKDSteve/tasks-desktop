// What every browser test asks of the page: no accessibility violation (axe, rule WEB-23) and no policy it broke
// (CSP). Shared by the specs, so that a new spec cannot forget the two.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** Everything the page reports about a policy it broke, from the start. */
export async function watchViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: string[] };
    w.__violations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__violations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
}

export async function violations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __violations: string[] }).__violations);
}

/**
 * No accessibility violation on the page as it is now (axe; rule WEB-23), once what comes in or goes stands: colours read
 * in the middle of a fade are none the page has. An animation without an end is not waited for.
 */
export async function expectAccessible(page: Page, what: string, without: string[] = []): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime))
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const result = await new AxeBuilder({ page }).disableRules(without).analyze();
  expect(result.violations, `${what}: ${JSON.stringify(result.violations, null, 1)}`).toEqual([]);
}
