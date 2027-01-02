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

// A tenth of a second of silence, 8 kHz, 8 bit, one channel.
const WAV = ((): Buffer => {
  const data = Buffer.alloc(800, 128);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24);
  head.writeUInt32LE(8000, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
})();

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

test('a file attached to a calendar entry opens from its form: a picture large, a sound in the player', async ({ page }) => {
  test.slow(); // two uploads and the reads after them
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(dayFile(), ['---', `date: ${today()}`, '---', '', '- 09:00-10:00 work: Opened from here', ''].join('\n'));
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=worktime');
  const tile = page.locator(`td[data-day="${today()}"]`);
  await expect(tile.locator('.hours')).toHaveText('1:00', { timeout: 15_000 });
  await tile.click();
  await page.locator(`[data-worktime-plan="${today()}"] .entry[data-time-entry="lib.nvim/${today()}#1"]`).click();
  const form = page.locator('[data-time-dialog]');
  await expect(form).toBeVisible();
  const input = form.locator('[data-time-attach-input]');
  await input.setInputFiles({ name: 'open-me.png', mimeType: 'image/png', buffer: PNG });
  const shot = form.getByRole('button', { name: 'Open open-me.png' });
  await expect(shot).toBeVisible({ timeout: 15_000 });
  await input.setInputFiles({ name: 'hum.wav', mimeType: 'audio/wav', buffer: WAV });
  const sound = form.getByRole('button', { name: 'Open hum.wav' });
  await expect(sound).toBeVisible({ timeout: 15_000 });

  // by the keyboard: the picture over the form, Escape closes it alone and the focus is back on its name
  await shot.focus();
  await page.keyboard.press('Enter');
  const viewer = page.locator('dialog.viewer[open]');
  await expect(viewer.getByRole('img', { name: 'open-me.png' })).toBeVisible();
  await expect.poll(() => viewer.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await expectAccessible(page, 'a picture of a calendar entry');
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await expect(form).toBeVisible();
  await expect(shot).toBeFocused();

  // the player lies in the form, so it can be used while the form is open
  await sound.click();
  const player = form.locator('[data-video-float][open]');
  await expect(player.locator('video')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.duration)).toBeCloseTo(0.1, 1);
  await expectAccessible(page, 'a sound of a calendar entry');
  await player.locator('.close').click();
  await expect(player).toBeHidden();
  await expect(form).toBeVisible();
  await expect(sound).toBeFocused();
  await expect(form.locator('[data-time-attach-remove]')).toHaveCount(2);
});
