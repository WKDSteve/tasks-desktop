import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import { expectAccessible } from './a11y';
import { openTask, WRITE_BUDGET } from './camera';
import { expect, test } from './fixtures';

// The question of the browser itself, answered with yes: Chrome's stand-in for a camera and a microphone (a moving test
// picture and a beep), and its question accepted. Nothing of the page is replaced, so the policy of the hub
// (`camera=(self), microphone=(self)` for its page), `getUserMedia` and the recorder are the real ones. A real camera
// and a real microphone stay a check by hand.
test.use({ locale: 'en-US', launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

/**
 * Wait until the preview of a recording has shown `n` more pictures than now. The recorder gets a picture only when the
 * camera gives one; a fixed wait stopped a recording before any came on a busy runner (CI run 46159098587: the file held
 * only the head of a WebM, 110 bytes).
 */
async function picturesFlowed(taking: Locator, n = 20): Promise<void> {
  const shown = () => taking.locator('video').evaluate((v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames);
  const at = await shown();
  await expect.poll(shown, { timeout: 15_000 }).toBeGreaterThanOrEqual(at + n);
}

test('a video is recorded with the camera of the browser and attached, and a photo is taken and attached', async ({ page }) => {
  test.slow();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const { float, dir, attached } = await openTask(page, 'Attach browser camera');
  const bar = float.getByRole('group', { name: 'Attach to this task' });
  await bar.locator('details[data-choice="video"] summary').click();
  await page.getByRole('group', { name: 'Video' }).getByRole('button', { name: 'Record a video' }).click();
  const taking = float.getByRole('group', { name: 'Record a video' });
  await expect(taking.getByRole('status').first()).toContainText('Recording', { timeout: 15_000 });
  await picturesFlowed(taking);
  // a video shows its state too
  await expect(taking.getByRole('timer')).toHaveText(/^\d+:\d\d$/);
  await taking.getByRole('button', { name: 'Stop and attach' }).click();
  await expect(attached).toHaveValue(/^\[video-\d{8}-\d{6}\.webm\]\(assets\/videos\/video-\d{8}-\d{6}\.webm\)$/, { timeout: WRITE_BUDGET });
  const clips = readdirSync(join(dir, 'assets', 'videos'));
  expect(clips).toHaveLength(1);
  const clip = readFileSync(join(dir, 'assets', 'videos', clips[0] ?? ''));
  // A WebM file (EBML) with something in it.
  expect(clip.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))).toBe(true);
  expect(clip.length).toBeGreaterThan(200);

  await bar.locator('details[data-choice="image"] summary').click();
  await page.getByRole('group', { name: 'Image' }).getByRole('button', { name: 'Take a photo' }).click();
  const photo = float.getByRole('group', { name: 'Take a photo' });
  await expect(photo.getByRole('status')).toContainText('The camera is on', { timeout: 15_000 });
  await photo.getByRole('button', { name: 'Take the photo' }).click();
  await expect(attached).toHaveValue(/^!\[photo-\d{8}-\d{6}\.png\]\(assets\/images\/photo-\d{8}-\d{6}\.png\)$/, { timeout: WRITE_BUDGET });
  const photos = readdirSync(join(dir, 'assets', 'images'));
  expect(photos).toHaveLength(1);
  const taken = readFileSync(join(dir, 'assets', 'images', photos[0] ?? ''));
  expect(taken.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
  expect(taken.readUInt32BE(16)).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});

test('a recording with the microphone shows its time, its level and its size, and is attached', async ({ page }) => {
  test.slow();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const { float, dir, attached } = await openTask(page, 'Attach browser microphone');
  await float.getByRole('group', { name: 'Attach to this task' }).locator('details[data-choice="audio"] summary').click();
  await page.getByRole('group', { name: 'Audio' }).getByRole('button', { name: 'Record with the microphone' }).click();
  const taking = float.getByRole('group', { name: 'Record with the microphone' });
  await expect(taking.getByRole('status').first()).toContainText('Recording', { timeout: 15_000 });
  await expect(taking.getByRole('timer', { name: 'Recorded so far' })).toHaveText(/^0:0[2-9]$/, { timeout: 15_000 });
  // the stand-in beeps about once a second: the level is measured from the real stream
  const level = taking.getByRole('meter', { name: 'Sound level' });
  await expect.poll(() => level.evaluate((m: HTMLMeterElement) => m.value), { timeout: 15_000, intervals: [50] }).toBeGreaterThan(0.3);
  // the recorder hands out its pieces while it runs, and none of the warnings is due
  await expect(taking.locator('[data-recording-size]')).toHaveText(/^\d+\.\d MB$/);
  await expect(taking.locator('[data-recording-warning]')).toHaveCount(0);
  const shots = process.env['W16_SHOTS'];
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectAccessible(page, `a recording that runs, ${scheme}`);
    if (shots) await taking.screenshot({ path: `${shots}/recording-${scheme}.png` });
  }
  const wide = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await taking.evaluate((e) => e.scrollWidth <= e.clientWidth), 'nothing is cut off on a narrow page').toBe(true);
  if (shots) await taking.screenshot({ path: `${shots}/recording-narrow.png` });
  if (wide) await page.setViewportSize(wide);
  await taking.getByRole('button', { name: 'Stop and attach' }).click();
  await expect(taking).toHaveCount(0);
  await expect(attached).toHaveValue(/^\[audio-\d{8}-\d{6}\.webm\]\(assets\/audio\/audio-\d{8}-\d{6}\.webm\)$/, { timeout: WRITE_BUDGET });
  const sounds = readdirSync(join(dir, 'assets', 'audio'));
  expect(sounds).toHaveLength(1);
  const sound = readFileSync(join(dir, 'assets', 'audio', sounds[0] ?? ''));
  // the pieces put together are one WebM file, with more in it than its head
  expect(sound.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))).toBe(true);
  expect(sound.length).toBeGreaterThan(2_000);
  expect(problems).toEqual([]);
});

test('a recording says when no sound arrives, and when its file gets too large for GitHub', async ({ page }) => {
  test.slow();
  // A microphone that is muted: a real stream of silence. And pieces that say they are large: 95 MB are not recorded here.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const to = context.createMediaStreamDestination();
      // a source that sends silence: without any source the recorder hands out nothing at all
      const source = context.createOscillator();
      const mute = context.createGain();
      mute.gain.value = 0;
      source.connect(mute).connect(to);
      source.start();
      return to.stream;
    };
    const data = Object.getOwnPropertyDescriptor(BlobEvent.prototype, 'data')!;
    Object.defineProperty(BlobEvent.prototype, 'data', {
      get(this: BlobEvent) {
        const blob = data.get!.call(this) as Blob;
        const w = window as unknown as { pieceSize?: number };
        // the next piece says it once, the ones after it are what they are
        if (w.pieceSize !== undefined) Object.defineProperty(blob, 'size', { value: w.pieceSize });
        delete w.pieceSize;
        return blob;
      },
    });
  });
  const { float, dir } = await openTask(page, 'Attach browser muted');
  await float.getByRole('group', { name: 'Attach to this task' }).locator('details[data-choice="audio"] summary').click();
  await page.getByRole('group', { name: 'Audio' }).getByRole('button', { name: 'Record with the microphone' }).click();
  const taking = float.getByRole('group', { name: 'Record with the microphone' });
  await expect(taking.locator('[data-recording-warning="rec.silent"]')).toContainText('is the microphone muted?', { timeout: 20_000 });
  const shots = process.env['W16_SHOTS'];
  if (shots) await taking.screenshot({ path: `${shots}/recording-silent.png` });
  await page.evaluate(() => {
    (window as unknown as { pieceSize?: number }).pieceSize = 95 * 1024 * 1024;
  });
  await expect(taking.locator('[data-recording-warning="rec.nearly_large"]')).toContainText('nearly 100 MB', { timeout: 20_000 });
  await expectAccessible(page, 'a recording with a warning');
  if (shots) await taking.screenshot({ path: `${shots}/recording-nearly-large.png` });
  // Discarded: nothing is attached.
  await taking.getByRole('button', { name: 'Discard' }).click();
  await expect(taking).toHaveCount(0);
  expect(existsSync(join(dir, 'assets'))).toBe(false);
});

test('the buttons that attach stay where they are once the task is open, also when the meetings come late', async ({ page }) => {
  // The chunk of the meetings as on a busy machine: when the section stood above the buttons, it came after them,
  // pushed them down, and a click on Video that was checked before it came landed beside the button (the popup never
  // opened, the test waited 90 s for it).
  let held = 0;
  await page.route('**/assets/TaskMeetings-*.js', async (route) => {
    held += 1;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue().catch(() => undefined);
  });
  const { float } = await openTask(page, 'Attach browser late meetings');
  const summary = float.locator('details[data-choice="video"] summary');
  await summary.scrollIntoViewIfNeeded();
  const opened = await summary.boundingBox();
  await expect(float.locator('section.meetings')).toBeVisible();
  expect(await summary.boundingBox()).toEqual(opened);
  // The chunk was held: a renamed chunk would make this case prove nothing.
  expect(held).toBe(1);
});

test('the buttons that attach stay where they are when "Open in DocMap" comes late', async ({ page }) => {
  // A task that names a place in code: its chunk and the answer of the hub about the place come late, as on a busy
  // machine. The button stands in the row above the buttons that attach; when it came after them, it could push them.
  let held = 0;
  await page.route('**/assets/DocmapButtons-*.js', async (route) => {
    held += 1;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue().catch(() => undefined);
  });
  await page.route(/\/api\/tasks\/docmap\?/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route
      .fulfill({ json: { found: true, places: [{ label: 'lua/a.lua:3-9', repo: 'lib.nvim', ok: true, way: 'page' }] } })
      .catch(() => undefined);
  });
  const { float } = await openTask(page, 'Attach browser late docmap', '```code-ref\n{ "schema": "code-ref/1", "repo": "lib.nvim", "file": "lua/a.lua", "lines": [3, 9] }\n```');
  const summary = float.locator('details[data-choice="video"] summary');
  await summary.scrollIntoViewIfNeeded();
  const opened = await summary.boundingBox();
  await expect(float.getByTestId('open-docmap')).toBeVisible({ timeout: 15_000 });
  expect(await summary.boundingBox()).toEqual(opened);
  // The chunk was held: a renamed chunk would make this case prove nothing.
  expect(held).toBe(1);
});

test('a camera that gives no picture for a while: the recording is stopped only after pictures came', async ({ page }) => {
  test.slow();
  // A camera as on a busy machine: one picture, then three seconds without one, then pictures again. A canvas stream
  // sends a picture only when the canvas is drawn.
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    devices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 120;
      const g = canvas.getContext('2d')!;
      let n = 0;
      const draw = () => {
        n += 1;
        g.fillStyle = `hsl(${(n * 37) % 360} 70% 50%)`;
        g.fillRect(0, 0, canvas.width, canvas.height);
      };
      const stream = canvas.captureStream(30);
      draw();
      setTimeout(() => {
        (window as unknown as { resumedAt?: number }).resumedAt = Date.now();
        setInterval(draw, 33);
      }, 3000);
      return stream;
    };
  });
  const { float, dir, attached } = await openTask(page, 'Attach browser slow camera');
  const bar = float.getByRole('group', { name: 'Attach to this task' });
  await bar.locator('details[data-choice="video"] summary').click();
  await page.getByRole('group', { name: 'Video' }).getByRole('button', { name: 'Record a video' }).click();
  const taking = float.getByRole('group', { name: 'Record a video' });
  await expect(taking.getByRole('status').first()).toContainText('Recording', { timeout: 15_000 });
  await picturesFlowed(taking);
  // The stop waits for the pictures that came after the pause, not for a fixed time: a recording stopped before them
  // would hold no picture of the recording at all when the encoder is late (the 110 bytes of CI run 46159098587).
  // Measured from the moment the camera gave pictures again (not from "Recording", which a busy start can move past
  // most of the pause): they came, and the stop waited for some of them.
  const sinceResumed = await page.evaluate(() => {
    const at = (window as unknown as { resumedAt?: number }).resumedAt;
    return at === undefined ? null : Date.now() - at;
  });
  expect(sinceResumed).not.toBeNull();
  expect(sinceResumed ?? 0).toBeGreaterThan(300);
  await taking.getByRole('button', { name: 'Stop and attach' }).click();
  await expect(attached).toHaveValue(/^\[video-\d{8}-\d{6}\.webm\]/, { timeout: WRITE_BUDGET });
  const clips = readdirSync(join(dir, 'assets', 'videos'));
  expect(clips).toHaveLength(1);
  // More than the head of a WebM: pictures were recorded.
  expect(readFileSync(join(dir, 'assets', 'videos', clips[0] ?? '')).length).toBeGreaterThan(200);
});

/** How many pictures the task folder holds (none while it has no folder of pictures yet). */
const images = (dir: string): number => (existsSync(join(dir, 'assets', 'images')) ? readdirSync(join(dir, 'assets', 'images')).length : 0);

test('a recording whose upload fails is kept, and is attached when it is sent again', async ({ page }) => {
  test.slow();
  const { float, dir } = await openTask(page, 'Attach browser kept');
  // The first upload is refused as with a full disk; the next ones go through.
  let refused = 0;
  await page.route('**/api/tasks/upload**', async (route) => {
    if (refused > 0) return route.continue().catch(() => undefined);
    refused += 1;
    return route.fulfill({ status: 507, contentType: 'application/json', body: '{"error":{"code":"disk_full","message":"full"}}' });
  });
  const bar = float.getByRole('group', { name: 'Attach to this task' });
  await bar.locator('details[data-choice="image"] summary').click();
  await page.getByRole('group', { name: 'Image' }).getByRole('button', { name: 'Take a photo' }).click();
  const photo = float.getByRole('group', { name: 'Take a photo' });
  await expect(photo.getByRole('status')).toContainText('The camera is on', { timeout: 15_000 });
  await photo.getByRole('button', { name: 'Take the photo' }).click();
  const kept = float.locator('[data-kept="photo"]');
  await expect(kept).toContainText(/photo-\d{8}-\d{6}\.png/, { timeout: WRITE_BUDGET });
  expect(refused).toBe(1);
  // The detail closed and opened again: the recording is still kept.
  await page.keyboard.press('Escape');
  await expect(float).toBeHidden();
  await page.locator('button.row', { hasText: 'Attach browser kept' }).click();
  await expect(kept).toContainText(/photo-\d{8}-\d{6}\.png/);
  // A second photo that is attached leaves the kept one where it is.
  await bar.locator('details[data-choice="image"] summary').click();
  await page.getByRole('group', { name: 'Image' }).getByRole('button', { name: 'Take a photo' }).click();
  await expect(photo.getByRole('status')).toContainText('The camera is on', { timeout: 15_000 });
  await photo.getByRole('button', { name: 'Take the photo' }).click();
  await expect.poll(() => images(dir), { timeout: WRITE_BUDGET }).toBe(1);
  await expect(kept).toHaveCount(1);
  await kept.getByRole('button', { name: 'Send again' }).click();
  await expect.poll(() => images(dir), { timeout: WRITE_BUDGET }).toBe(2);
  await expect(kept).toHaveCount(0);
});
