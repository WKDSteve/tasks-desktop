import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from './fixtures';
import { expectAccessible } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// A file attached to a calendar entry (capability time_assets) stays with the entry when the entry moves: the engine
// binds it to a stable key (`aid`), not to its place `#n`. Attach to the later entry (#2), then remove the earlier one
// so the attached entry becomes #1, the file is still there, and its block in the plan is marked. Against the real hub and engine; names are invented.

test.use({ locale: 'en-US', viewport: { width: 1400, height: 900 } });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const dayFile = (): string => join(state().vault, 'lib.nvim', 'TIME', `${today()}.md`);

// A 1x1 transparent PNG, so the hub's first-bytes check takes it as an image.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test.afterEach(() => {
  if (existsSync(dayFile())) removeFile(dayFile());
});

test('a file attached to a calendar entry stays when the entry moves', async ({ page }) => {
  test.slow(); // several writes: an upload, a remove, and the reads between them
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(
    dayFile(),
    ['---', `date: ${today()}`, '---', '', '- 09:00-10:00 work: Morning #one', '- 11:00-12:00 work: Noon #two', ''].join('\n'),
  );
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=worktime');
  await expect(page.getByRole('menubar')).toBeVisible();
  const tile = page.locator(`td[data-day="${today()}"]`);
  await expect(tile.locator('.hours')).toHaveText('2:00', { timeout: 15_000 });

  // open the later entry (#2) and attach a screenshot to it
  await tile.click();
  const second = page.locator(`[data-worktime-plan="${today()}"] .entry[data-time-entry="lib.nvim/${today()}#2"]`);
  await expect(second).toBeVisible();
  await second.click();
  const form = page.locator('[data-time-dialog]');
  await expect(form).toBeVisible();
  await form.locator('[data-time-attach-input]').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: PNG });
  await expect(form.locator('[data-time-attach-list]')).toContainText('shot.png', { timeout: 15_000 });
  await expectAccessible(page, 'calendar entry with an attachment');
  await form.locator('[data-time-cancel]').click();
  await expect(form).toBeHidden();

  // remove the earlier entry (#1): the attached entry moves from #2 to #1
  await tile.click();
  const first = page.locator(`[data-worktime-plan="${today()}"] .entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(first).toBeVisible();
  await first.click();
  await expect(form).toBeVisible();
  await form.locator('[data-time-remove]').click();
  await expect(form).toBeHidden();

  // the moved entry is now #1, and its attachment is still listed (bound to its stable key, not to #n)
  await tile.click();
  const moved = page.locator(`[data-worktime-plan="${today()}"] .entry[data-time-entry="lib.nvim/${today()}#1"]`);
  await expect(moved).toBeVisible();
  // the block says that it carries a file, to the eye and to a screen reader
  await expect(moved).toHaveAccessibleName(/Noon · 1 attachment/);
  await expect(moved).toContainText('📎');
  await expectAccessible(page, 'the plan of a day with an attachment, light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'the plan of a day with an attachment, dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await moved.click();
  await expect(form).toBeVisible();
  await expect(form.locator('[data-time-attach-list]')).toContainText('shot.png', { timeout: 15_000 });
});
