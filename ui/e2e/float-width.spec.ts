import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

// The calendar-entry float (Worktime) never shows a horizontal scrollbar: its fields wrap to any width, so there is
// nothing to scroll to sideways, and anything wider than the float is clipped, not scrolled to. A scrollbar there (seen
// on a display that scales, or after the float was dragged narrow) is the bug this guards. Against the real hub and
// engine; the case number is invented.

test.use({ locale: 'en-US', viewport: { width: 1400, height: 900 } });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const dayFile = (): string => join(state().vault, 'lib.nvim', 'TIME', `${today()}.md`);

test.afterEach(() => {
  if (existsSync(dayFile())) removeFile(dayFile());
});

test('the calendar-entry float clips sideways overflow: no horizontal scrollbar, narrow or wide', async ({ page }) => {
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(dayFile(), ['---', `date: ${today()}`, '---', '', '- 09:00-10:15 work: SAP 300003 #sap-300003', ''].join('\n'));
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=worktime');
  await expect(page.getByRole('menubar')).toBeVisible();
  const tile = page.locator(`td[data-day="${today()}"]`);
  await expect(tile.locator('.hours')).toHaveText('1:15', { timeout: 15_000 });
  await tile.click();
  const entry = page.locator(`[data-worktime-plan="${today()}"] .entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(entry).toBeVisible();
  await entry.click();
  const form = page.locator('[data-time-dialog]');
  await expect(form).toBeVisible();

  // dragged narrow, the fields wrap rather than scroll sideways
  const narrow = await form.evaluate((el) => {
    const d = el as HTMLElement;
    d.style.width = '280px';
    const over = d.scrollWidth - d.clientWidth;
    d.style.removeProperty('width');
    return over;
  });

  // even a child far wider than the float cannot be scrolled to sideways: it is clipped, so there is no horizontal
  // scrollbar (with `overflow-x: auto` the float would scroll, and `scrollLeft` would move off zero)
  const scrolledX = await form.evaluate((el) => {
    const d = el as HTMLElement;
    const wide = document.createElement('div');
    wide.style.cssText = 'inline-size: 3000px; block-size: 1px; flex: none;';
    d.appendChild(wide);
    d.scrollLeft = 500;
    const left = d.scrollLeft;
    wide.remove();
    return left;
  });
  expect(narrow).toBeLessThanOrEqual(1);
  expect(scrolledX).toBe(0);
});
