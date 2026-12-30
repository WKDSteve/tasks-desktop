// The helper that opens the side bar (menu.ts), on a page of its own: while a window gets wide again, the button of the
// narrow page can still be there for a moment. The helper must not wait for a button that went away meanwhile.
import { expect, test } from '@playwright/test';
import { openSide } from './menu';

test('the button to open the side bar may go away while it is about to be pressed', async ({ page }) => {
  await page.setContent(`
    <button data-shell-open="side" disabled>Open</button>
    <aside data-surface="side" hidden><details open data-section="plans"><summary>Plans</summary>all</details></aside>`);
  await page.evaluate(() => {
    setTimeout(() => {
      document.querySelector('button')!.remove();
      document.querySelector('aside')!.hidden = false;
    }, 500);
  });
  await openSide(page, 'plans');
  await expect(page.getByText('all')).toBeVisible();
});
