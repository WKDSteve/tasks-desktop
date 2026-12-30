import type { Locator } from '@playwright/test';

/**
 * The form of a new entry gets an end to fill in. For today it opens with its end open (an entry that runs), from the
 * hour grid only at a time gone by, so whether it does here depends on the hour the test runs at.
 */
export async function withEnd(form: Locator): Promise<void> {
  const open = form.locator('[data-time-end-open]');
  if ((await open.getAttribute('aria-pressed')) === 'true') await open.click();
}
