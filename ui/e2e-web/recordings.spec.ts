// A recording of a task in the single-file page, opened from disk: read from the chosen folder, played from bytes the page
// holds, its chapters read and written by the engine in the page. In Chrome, Firefox and WebKit, because the keys are
// theirs too: each browser handles the keys of a focused video by itself (Chrome seeks by a part of the length), and a
// key of the player must act exactly once in every one of them.

import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './load-guard';
import { disk, editOnDisk, openVault, vaultFiles, violations, watchPage } from './page';
import { expectAccessible } from '../e2e/a11y';

const RATE = 8000;
/** Not quite two minutes: a length whose bytes in the header are all below 0x80, because the fake folder holds text. */
const SOUND_BYTES = 0x0e7f40;

/** A sound every browser plays (8 bit PCM), as text: every byte of it is one character. */
function wav(): string {
  const le = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => String.fromCharCode((n >> (8 * i)) & 0xff)).join('');
  return `RIFF${le(36 + SOUND_BYTES, 4)}WAVEfmt ${le(16, 4)}${le(1, 2)}${le(1, 2)}${le(RATE, 4)}${le(RATE, 4)}${le(1, 2)}${le(8, 2)}data${le(SOUND_BYTES, 4)}${'@'.repeat(SOUND_BYTES)}`;
}

const slug = 'recplay-web-t01';
const dir = `lib.nvim/ROADMAP/tasks/${slug}`;
const chaptersFile = `${dir}/assets/audio/memo-recplay.chapters.vtt`;

const at = (page: Page) => page.evaluate(() => document.querySelector<HTMLVideoElement>('[data-video]')?.currentTime ?? -1);
const seek = (page: Page, seconds: number) =>
  page.evaluate((s) => {
    const v = document.querySelector<HTMLVideoElement>('[data-video]');
    v?.pause();
    if (v) v.currentTime = s;
  }, seconds);

test('a recording plays in the web variant, each key acts once, and its chapters are written into the folder', async ({ page, browserName }, testInfo) => {
  const seen = await watchPage(page);
  // The hosted Windows runner has no sound card, and Firefox then stops every playing that has sound with a media error
  // (code 3, OnMediaSinkAudioError; a plain WAV without this page too). A muted element opens no sound output. Nothing
  // here asks for a sound, so the playing and the keys are tested as before.
  if (browserName === 'firefox') {
    await page.addInitScript(() =>
      document.addEventListener('loadstart', (e) => e.target instanceof HTMLMediaElement && (e.target.muted = true), true),
    );
  }
  await openVault(page, {
    ...vaultFiles(),
    [`${dir}/${slug}.md`]: `---
title: Recplay web t01
status: open
created: 2026-11-20
updated: 2026-11-20
---

The point is made at [01:10](assets/audio/memo-recplay.wav#t=70).
`,
    [`${dir}/assets/audio/memo-recplay.wav`]: wav(),
    [chaptersFile]: 'WEBVTT\n\n00:00:00.000 --> 00:01:00.000\nWelcome recplay\n',
  });
  await page.getByText('Recplay web t01').first().click();
  const place = page.locator('.prose button[data-recording]').first();
  await expect(place).toHaveText('01:10', { timeout: 30_000 });
  await place.click();
  const player = page.locator('[data-video-float]');
  await expect(player.getByRole('heading', { name: 'memo-recplay.wav' })).toBeVisible();
  const video = player.locator('[data-video]');
  await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
  // Playwright's WebKit for Windows opens no sound at all (seen 2026-12-25: a plain WAV without this page gives error 4).
  // Where a browser cannot play, the rest is tested without the playing, and the report says so; no other browser may.
  const state = () => video.evaluate((v) => ((v as HTMLVideoElement).error ? 'refused' : (v as HTMLVideoElement).readyState >= 1 ? 'plays' : 'waits'));
  await expect.poll(state, { timeout: 20_000 }).not.toBe('waits');
  const plays = (await state()) === 'plays';
  if (!plays) {
    // What the browser says about it: a refusal elsewhere (Firefox on the Windows runner, seen 2026-12-26) has no other trace.
    const why = await video.evaluate((v) => {
      const m = v as HTMLVideoElement;
      return `media error ${m.error?.code} "${m.error?.message}", network state ${m.networkState}`;
    });
    expect(browserName, `${why}; page: ${seen.errors.join(' | ')}`).toBe('webkit');
    testInfo.annotations.push({ type: 'n/a', description: 'this build of WebKit plays no sound: the place and the keys were not tested' });
  } else {
    await expect.poll(() => at(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(70);
    expect(await at(page)).toBeLessThan(90);
  }
  const list = player.locator('[data-video-chapters] li');
  await expect(list).toHaveText([/Welcome recplay/], { timeout: 20_000 });
  if (browserName === 'chromium') await expectAccessible(page, 'a recording playing in the web variant');

  // The keys, on the video itself, where the browser has its own for them.
  if (plays) {
    await seek(page, 40);
    await video.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => at(page)).toBeCloseTo(45, 1);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => at(page)).toBeCloseTo(40, 1);
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(() => at(page)).toBeCloseTo(70, 1);
    await page.keyboard.press('PageUp');
    await expect.poll(() => at(page)).toBeCloseTo(0, 1);
    const paused = () => video.evaluate((v) => (v as HTMLVideoElement).paused);
    await page.keyboard.press('Space');
    await expect.poll(paused).toBe(false);
    await page.keyboard.press('Space');
    await expect.poll(paused).toBe(true);
  }

  // A chapter at the running second, written into the folder; a file changed meanwhile is not written over.
  if (plays) await seek(page, 80);
  await player.locator('[data-video-chapter-here]').click();
  const rows = player.locator('[data-chapter-row]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).locator('[data-field="title"]')).toBeFocused();
  await page.keyboard.type('Second part');
  if (plays) expect(await at(page)).toBeCloseTo(80, 1);
  else await rows.nth(1).locator('[data-field="at"]').fill('01:20');
  await player.locator('[data-chapters-save]').click();
  await expect(player.locator('[data-chapter-form]')).toHaveCount(0, { timeout: 15_000 });
  await expect(list).toHaveText([/Welcome recplay/, /01:20\s*Second part/]);
  expect((await disk(page))[chaptersFile]).toContain('00:01:20.000 --> ');
  await expect.poll(async () => (await disk(page))[chaptersFile]).toContain('Second part');

  await player.locator('[data-chapters-edit]').click();
  await rows.nth(0).locator('[data-field="title"]').fill('Mine recplay');
  const theirs = 'WEBVTT\n\n00:00:00.000 --> 00:01:00.000\nTheirs recplay\n';
  await editOnDisk(page, chaptersFile, theirs);
  await player.locator('[data-chapters-save]').click();
  await expect(player.locator('[data-chapter-form] [role="status"]')).toContainText(/Not saved|Nicht gespeichert/, { timeout: 15_000 });
  await expect(rows.nth(0).locator('[data-field="title"]')).toHaveValue('Mine recplay');
  expect((await disk(page))[chaptersFile]).toBe(theirs);
  if (browserName === 'chromium') await expectAccessible(page, 'chapters changed elsewhere in the web variant');

  // Escape closes the player alone.
  await page.keyboard.press('Escape');
  await expect(player).toBeHidden();
  await expect(place).toBeVisible();

  expect(seen.requests, 'no request outside the page').toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
