import { expect, type Page } from '@playwright/test';

/** The places of the phone page's menu these tests go to (`data-nav` in tasks-mobile, src/views/Menu.svelte). */
export type PhonePlace = 'list' | 'taskcalendar' | 'decide' | 'meetings' | 'clock' | 'next' | 'read';

/** Goes to a place of the phone page through its menu; the group that holds the place is opened when it is folded. */
export async function phoneGo(page: Page, place: PhonePlace): Promise<void> {
  await page.getByTestId('menu').click();
  const drawer = page.getByTestId('menu-drawer');
  const entry = drawer.locator(`[data-nav="${place}"]`);
  await expect(entry).toHaveCount(1);
  if (!(await entry.isVisible())) await drawer.locator('details[data-area]').filter({ has: page.locator(`[data-nav="${place}"]`) }).locator('summary').click();
  await entry.click();
  await expect(drawer).toHaveCount(0);
}

/** Opens what waits for the PC: the count in the strip at the foot of the phone page. */
export async function phoneQueue(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^\d+ waiting$/ }).click();
}
