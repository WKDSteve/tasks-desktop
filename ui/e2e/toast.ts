// The message at the bottom right (Toast.svelte): it stays until closed in the tests (fixtures.ts, keepToasts), and it
// lies over what is at the bottom right of the page (the choices at the end of a row). A step that clicks there closes
// it first, as a person would.
import { expect, type Page } from '@playwright/test';

/** Close the message shown, if one is, and wait until it is gone. */
export async function closeToast(page: Page): Promise<void> {
  const toast = page.locator('.toast');
  if ((await toast.count()) > 0) await toast.getByRole('button', { name: /^(Close|Schließen)$/ }).first().click();
  await expect(toast).toHaveCount(0);
}
